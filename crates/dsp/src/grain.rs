//! Sintetizador granular: el sample del canal, a trocitos que se pisan. Lo que avanza por él y el tono al que suena van cada
//! uno por su lado, así que se puede congelar, estirar o desordenar sin que cambie la nota.

use crate::instrument::{Instrument, SynthNote};
use crate::multi::ZONE;
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::resample::{cubic, Reader};
use crate::slide::{Slide, Slides};
use crate::synth::{next, Envelope, Output, Stage, Svf, DECLICK};
use crate::math::{exp2, from_db};
use std::f64::consts::{PI, SQRT_2};

// El orden tiene que coincidir con `core/grain.ts`.
const POSITION: usize = 0;
const SPEED: usize = 1;
const SIZE: usize = 2;
const DENSITY: usize = 3;
const SPRAY: usize = 4;
const JITTER: usize = 5;
const SCATTER: usize = 6;
const SPREAD: usize = 7;
const SOFT: usize = 8;
const DIRECTION: usize = 9;
const OCTAVES: usize = 10;
const CUTOFF: usize = 11;
/// Ataque, caída, sostén y soltar, como en `Envelope`.
const ENVELOPE: usize = 12;
const MONO: usize = 16;
const GLIDE: usize = 17;
const OUTPUT: usize = 18;
pub const PARAMS: usize = 19;

const fn is_smooth(param: usize) -> bool {
    !matches!(param, DIRECTION | MONO)
}

const POLYPHONY: usize = 16;
/// Voces extra donde terminan de apagarse las robadas.
const FADING_VOICES: usize = 6;
/// Trocitos a la vez en cada voz.
const GRAINS: usize = 32;
/// Muestras entre una puesta al día y la siguiente.
const CHUNK: usize = 16;
/// Con el corte a tope, el filtro no se pone.
const OPEN: f64 = 19999.0;

#[derive(Clone, Copy, Default)]
struct Grain {
    /// Lo que le queda por delante hasta empezar, lo que lleva y lo que dura, en muestras.
    wait: usize,
    age: u32,
    length: u32,
    pos: f64,
    step: f64,
    gain: [f32; 2],
}

#[derive(Clone)]
struct Voice {
    active: bool,
    started: bool,
    id: f64,
    order: u64,
    start_frame: f64,
    key_left: f64,
    cut_left: f64,
    released: bool,
    fade: Option<f64>,
    note: f64,
    gain: [f32; 2],
    envelope: Envelope,
    level: f32,
    glide: f64,
    glided: f64,
    /// Lo que ha avanzado por el sample, en muestras suyas, y lo que falta para el próximo trocito.
    head: f64,
    due: f64,
    grains: [Grain; GRAINS],
    seed: u32,
    filter: Svf,
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY, released: false, fade: None,
            note: 60.0, gain: [1.0; 2], envelope: Envelope::new(), level: 0.0, glide: 0.0, glided: 1.0, head: 0.0, due: 0.0, grains: [Grain::default(); GRAINS],
            seed: 1, filter: Svf::default(),
        }
    }

    /// Cuenta en la polifonía. Las que se están cortando, no.
    fn counts(&self) -> bool {
        self.active && self.fade.is_none()
    }

    fn kill(&mut self) {
        if self.started {
            self.fade.get_or_insert(1.0);
        } else {
            self.active = false;
        }
    }
}

/// De -1 a 1.
fn either(seed: &mut u32) -> f64 {
    next(seed) as i32 as f64 / 2_147_483_648.0
}

/// El sample, un lado detrás de otro.
#[derive(Default)]
struct Sound {
    pcm: Vec<i16>,
    frames: usize,
    stereo: bool,
    rate: f64,
}

impl Sound {
    #[inline(always)]
    fn read(&self, side: usize, pos: f64, reader: Reader) -> f32 {
        let k = pos.floor();
        if k < 1.0 || k as usize + 2 >= self.frames {
            return 0.0;
        }
        if !reader.cubic() {
            return reader.of(&self.pcm[side * self.frames..(side + 1) * self.frames], pos);
        }
        let (at, t) = (k as usize + side * self.frames, (pos - k) as f32);
        let s = &self.pcm[at - 1..at + 3];
        let [a, b, c, d] = [s[0], s[1], s[2], s[3]].map(|x| x as f32 * (1.0 / 32768.0));
        cubic(a, b, c, d, t)
    }
}

struct Incoming {
    zones: Vec<f64>,
    pcm: Vec<i16>,
    frames: usize,
}

pub struct Granular {
    rate: f64,
    sound: Sound,
    incoming: Option<Incoming>,
    voices: Vec<Voice>,
    /// Valor actual y de destino.
    params: [f64; PARAMS],
    targets: [f64; PARAMS],
    smooth: f64,
    tune: f64,
    gains: [f32; 2],
    target_gains: [f32; 2],
    gain_step: f32,
    polyphony: usize,
    counter: u64,
    last: Option<f64>,
    seed: u32,
    /// Primer frame del próximo bloque.
    now: f64,
}

impl Granular {
    pub fn new(rate: f64) -> Self {
        Granular {
            rate, sound: Sound::default(), incoming: None, voices: vec![Voice::idle(); POLYPHONY + FADING_VOICES], params: [0.0; PARAMS], targets: [0.0; PARAMS],
            smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(), tune: 0.0, gains: [1.0; 2], target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32, polyphony: POLYPHONY, counter: 0, last: None, seed: 0x9e37_79b9, now: 0.0,
        }
    }

    fn silent(&self) -> bool {
        self.voices.iter().all(|v| !v.active)
    }

    fn limit(&mut self, voices: usize) {
        for _ in voices..self.voices.iter().filter(|v| v.counts()).count() {
            if let Some(oldest) = self.voices.iter_mut().filter(|v| v.counts()).min_by_key(|v| v.order) {
                oldest.kill();
            }
        }
    }

    fn start(&mut self, index: usize) {
        if self.params[MONO] >= 0.5 {
            self.voices.iter_mut().filter(|v| v.active && v.started).for_each(Voice::kill);
        }
        let v = &mut self.voices[index];
        v.started = true;
        if let Some(last) = self.last && self.params[GLIDE] > 0.0 {
            (v.glide, v.glided) = (last - v.note, 0.0);
        }
        self.last = Some(v.note);
    }
}

/// Un trozo de una voz: de 1 a `CHUNK` muestras.
fn render(v: &mut Voice, s: &Sound, p: &[f64; PARAMS], rate: f64, tune: f64, l: &mut [f32], r: &mut [f32]) {
    let n = l.len();
    let seconds = n as f64 / rate;

    if v.cut_left <= 0.0 {
        v.kill();
    }
    if v.key_left <= 0.0 && !v.released {
        v.released = true;
        v.envelope.release();
    }
    v.cut_left -= n as f64;
    v.key_left -= n as f64;
    let mut level = v.envelope.advance(&p[ENVELOPE..ENVELOPE + 4], seconds);
    if let Some(left) = &mut v.fade {
        *left = (*left - seconds / DECLICK).max(0.0);
        level *= *left * *left * (3.0 - 2.0 * *left);
    }
    if v.glided < 1.0 {
        v.glided = if p[GLIDE] > 0.0 { (v.glided + seconds / p[GLIDE]).min(1.0) } else { 1.0 };
    }

    let natural = s.rate / rate;
    let frames = s.frames as f64;
    let length = (p[SIZE] * rate).max(32.0);
    let every = rate / p[DENSITY].max(0.1);
    // Cuantos más se pisan, más bajo cada uno: no suman en fase, así que con la raíz basta.
    let loud = (every / length).min(1.0).sqrt();
    while v.due < n as f64 {
        let wait = v.due.max(0.0) as usize;
        let [where_, when, pitch, place, back, octave] = [0; 6].map(|_| either(&mut v.seed));
        v.due += every * (1.0 + p[JITTER] * when * 0.95);
        let Some(g) = v.grains.iter_mut().find(|g| g.length == 0) else { continue };
        let semitones = v.note + tune + v.glide * (1.0 - v.glided) + pitch * p[SCATTER] + if octave.abs() < p[OCTAVES] { 12.0 * octave.signum() } else { 0.0 };
        let step = exp2((semitones - 60.0) / 12.0) * natural;
        let reverse = match p[DIRECTION] as usize {
            0 => false,
            1 => true,
            _ => back < 0.0,
        };
        let at = (p[POSITION] * frames + v.head + where_ * p[SPRAY] * s.rate).rem_euclid(frames);
        let span = step * length;
        // Que quepa entero: en las puntas, se arrima hacia dentro.
        let at = if reverse { at.max(span.min(frames - 3.0)) } else { at.min((frames - 3.0 - span).max(1.0)) };
        let place = place * p[SPREAD];
        *g = Grain {
            wait, age: 0, length: length as u32, pos: at, step: if reverse { -step } else { step },
            gain: [1.0 - place, 1.0 + place].map(|side| (side.min(1.0) * loud) as f32),
        };
    }
    v.due -= n as f64;
    v.head = (v.head + p[SPEED] * natural * n as f64) % frames;

    let mut wet = [[0.0f32; CHUNK]; 2];
    let [wet_l, wet_r] = &mut wet;
    // Lo que tarda cada uno en entrar y en irse: todo él, si es suave.
    let soft = (0.02 + 0.98 * p[SOFT]) as f32;
    for g in v.grains.iter_mut().filter(|g| g.length > 0) {
        let from = std::mem::take(&mut g.wait);
        let each = 1.0 / g.length as f32;
        let reader = Reader::new(g.step);
        for (y, z) in wet_l[from..n].iter_mut().zip(&mut wet_r[from..n]) {
            if g.age >= g.length {
                g.length = 0;
                break;
            }
            let done = (g.age as f32 + 0.5) * each;
            let edge = (done.min(1.0 - done) * 2.0 / soft).min(1.0);
            // Media campana en cada punta.
            let window = edge * edge * (3.0 - 2.0 * edge);
            let a = s.read(0, g.pos, reader);
            let b = if s.stereo { s.read(1, g.pos, reader) } else { a };
            *y += a * window * g.gain[0];
            *z += b * window * g.gain[1];
            g.pos += g.step;
            g.age += 1;
        }
    }
    if p[CUTOFF] < OPEN {
        let g = (PI * p[CUTOFF].min(rate * 0.45) / rate).tan() as f32;
        v.filter.process([&mut wet_l[..n], &mut wet_r[..n]], g, SQRT_2 as f32, Output::Low);
    }

    let level = (level * from_db(p[OUTPUT])) as f32;
    let grow = (level - v.level) / n as f32;
    for ((out, wet), gain) in [l, r].into_iter().zip(&wet).zip(v.gain) {
        for (i, (y, x)) in out.iter_mut().zip(wet).enumerate() {
            *y += x * (v.level + grow * (i + 1) as f32) * gain;
        }
    }
    v.level = level;
    if v.envelope.stage == Stage::Done || v.fade == Some(0.0) || (v.envelope.stage == Stage::Sustain && p[ENVELOPE + 2] <= 0.0) {
        v.active = false;
    }
}

impl Slides for Voice {
    fn held(&self) -> Option<(u64, f64, f64)> {
        (self.active && !self.released && self.fade.is_none()).then_some((self.order, self.start_frame, self.note))
    }
    fn shift(&mut self, semitones: f64) {
        self.note += semitones;
    }
}

impl Instrument for Granular {
    fn slide(&mut self, slide: &mut Slide, now: f64) {
        slide.advance(&mut self.voices, now);
    }

    fn bank(&mut self, zones: usize, frames: usize) -> *mut i16 {
        self.voices.iter_mut().for_each(|v| v.active = false);
        self.sound = Sound::default();
        self.incoming = None;
        let mut pcm = Vec::new();
        if pcm.try_reserve_exact(frames.max(1)).is_err() {
            return std::ptr::null_mut();
        }
        self.incoming.insert(Incoming { zones: vec![0.0; zones * ZONE], pcm, frames }).pcm.as_mut_ptr()
    }

    fn bank_zones(&mut self) -> *mut f64 {
        self.incoming.as_mut().map_or(std::ptr::null_mut(), |i| i.zones.as_mut_ptr())
    }

    /// Una zona por lado.
    fn bank_ready(&mut self) {
        let Some(Incoming { zones, mut pcm, frames }) = self.incoming.take() else { return };
        // SAFETY: hay sitio para `frames`, y quien llama ya los ha escrito todos.
        unsafe { pcm.set_len(frames) };
        let sides = (zones.len() / ZONE).clamp(1, 2);
        let rate = zones.get(ZONE - 1).copied().unwrap_or(0.0);
        self.sound = Sound { frames: if rate > 0.0 { frames / sides } else { 0 }, pcm, stereo: sides == 2, rate };
    }

    fn set_param(&mut self, param: usize, value: f64) {
        self.targets[param] = value;
        if !is_smooth(param) || self.silent() {
            self.params[param] = value;
        }
    }

    fn set_tune(&mut self, semitones: f64) {
        self.tune = semitones;
    }

    fn set_polyphony(&mut self, voices: usize) {
        self.polyphony = if voices == 0 { POLYPHONY } else { voices.min(POLYPHONY) };
        self.limit(self.polyphony);
    }

    fn set_gains(&mut self, left: f32, right: f32) {
        self.target_gains = [left, right];
        if self.silent() {
            self.gains = self.target_gains;
        }
    }

    fn note_on(&mut self, n: &SynthNote) {
        // Con menos no hay ni para leer entre muestras.
        if self.sound.frames < 8 {
            return;
        }
        self.limit(self.polyphony - 1);
        let slot = self.voices.iter_mut().filter(|v| !v.counts()).min_by_key(|v| if v.active { v.order + 1 } else { 0 });
        let Some(v) = slot else { return };
        *v = Voice {
            active: true, id: n.id, order: self.counter, start_frame: (n.when * self.rate).round(), key_left: (n.key * self.rate).round(), note: n.note,
            gain: [1.0 - n.pan, 1.0 + n.pan].map(|g| (n.velocity * g.min(1.0)) as f32), seed: next(&mut self.seed) | 1, ..Voice::idle()
        };
        self.counter += 1;
    }

    fn note_off(&mut self, id: f64, when: f64) {
        let now = self.now;
        let off = (when * self.rate).round().max(now);
        for v in self.voices.iter_mut().filter(|v| v.counts() && v.id == id) {
            if v.start_frame <= off {
                v.key_left = v.key_left.min(off - v.start_frame.max(now));
            } else {
                v.active = false;
            }
        }
    }

    fn cut(&mut self, when: f64) {
        let now = self.now;
        let at = (when * self.rate).round().max(now);
        for v in self.voices.iter_mut().filter(|v| v.counts() && v.start_frame < at) {
            v.cut_left = v.cut_left.min(at - v.start_frame.max(now));
        }
    }

    fn stop_all(&mut self) {
        self.voices.iter_mut().filter(|v| v.active).for_each(Voice::kill);
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) {
        let len = l.len() as f64;
        self.now = frame + len;
        if self.voices.iter().all(|v| !v.active || v.start_frame >= frame + len) {
            return;
        }
        let mut at = frame;
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let end = at + l.len() as f64;
            for (i, (now, to)) in self.params.iter_mut().zip(self.targets).enumerate() {
                if is_smooth(i) && *now != to {
                    *now += (to - *now) * self.smooth;
                    if (to - *now).abs() <= to.abs() * 1e-5 + 1e-7 {
                        *now = to;
                    }
                }
            }
            for i in 0..self.voices.len() {
                let v = &self.voices[i];
                if v.active && !v.started && v.start_frame < end {
                    self.start(i);
                }
            }
            for v in self.voices.iter_mut().filter(|v| v.active && v.started) {
                let from = (v.start_frame - at).max(0.0) as usize;
                render(v, &self.sound, &self.params, self.rate, self.tune, &mut l[from..], &mut r[from..]);
            }
            at = end;
        }
        for (out, (gain, target)) in [l, r].into_iter().zip(self.gains.iter_mut().zip(self.target_gains)) {
            apply_gain(out, gain, target, self.gain_step);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const SR: f64 = 48000.0;

    fn granular(sides: &[Vec<i16>], changes: &[(usize, f64)]) -> Granular {
        let mut g = Granular::new(SR);
        let base = [(SIZE, 0.05), (DENSITY, 40.0), (SOFT, 1.0), (CUTOFF, 20000.0), (ENVELOPE, 0.001), (ENVELOPE + 1, 0.1), (ENVELOPE + 2, 1.0), (ENVELOPE + 3, 0.05)];
        for &(i, x) in base.iter().chain(changes) {
            g.set_param(i, x);
        }
        let pcm = sides.concat();
        let to = g.bank(sides.len(), pcm.len());
        // SAFETY: lo mismo que hace el hilo de audio: escribe lo que ha pedido, donde se lo dicen.
        unsafe {
            std::ptr::copy_nonoverlapping(pcm.as_ptr(), to, pcm.len());
            *g.bank_zones().add(ZONE - 1) = SR;
        }
        g.bank_ready();
        g
    }
    fn note(note: f64) -> SynthNote {
        SynthNote { id: note, when: 0.0, key: f64::INFINITY, note, velocity: 1.0, pan: 0.0, say: 0.0 }
    }
    fn run_blocks(g: &mut Granular, from: usize, frames: usize, block: usize) -> [Vec<f32>; 2] {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(block).zip(r.chunks_mut(block)).enumerate() {
            g.process(l, r, (from + b * block) as f64);
        }
        [l, r]
    }
    fn sine(freq: f64, frames: usize) -> Vec<i16> {
        (0..frames).map(|i| (16384.0 * (TAU * freq * i as f64 / SR).sin()) as i16).collect()
    }
    fn at(x: &[f32], freq: f64) -> f64 {
        let (re, im) = x.iter().enumerate().fold((0.0, 0.0), |(re, im), (i, x)| {
            let (s, c) = (TAU * freq * i as f64 / SR).sin_cos();
            (re + *x as f64 * c, im + *x as f64 * s)
        });
        2.0 * (re * re + im * im).sqrt() / x.len() as f64
    }
    /// Cuánta energía hay entre esas frecuencias, comparada con la de un poco más allá.
    fn around(x: &[f32], freq: f64) -> f64 {
        (-10..=10).map(|k| at(x, freq + 2.0 * k as f64).powi(2)).sum::<f64>().sqrt()
    }

    #[test]
    fn frozen_it_holds_the_pitch_of_the_key() {
        // Un segundo de La: congelado, dura lo que se quiera; y cada tecla, a su tono.
        for (key, freq) in [(60.0, 440.0), (72.0, 880.0), (48.0, 220.0)] {
            let mut g = granular(&[sine(440.0, 48000)], &[(POSITION, 0.3), (SPRAY, 0.05), (SIZE, 0.1)]);
            g.note_on(&note(key));
            run_blocks(&mut g, 0, 96000, 128);
            let [x, _] = run_blocks(&mut g, 96000, 48000, 128);
            assert!(around(&x, freq) > 6.0 * around(&x, freq * 1.5), "{key}");
            assert!(x.chunks(4800).all(|c| c.iter().any(|x| x.abs() > 0.05)));
        }
    }

    #[test]
    fn it_travels_at_its_own_speed_and_starts_where_it_says() {
        // La primera mitad, un La; la segunda, el doble.
        let two = [sine(440.0, 48000), sine(880.0, 48000)].concat();
        let hear = |changes: &[(usize, f64)], from: usize| {
            let mut g = granular(&[two.clone()], changes);
            g.note_on(&note(60.0));
            run_blocks(&mut g, 0, from, 128);
            let [x, _] = run_blocks(&mut g, from, 19200, 128);
            around(&x, 880.0) > around(&x, 440.0)
        };
        assert!(!hear(&[], 4800) && hear(&[(POSITION, 0.6)], 4800));
        // Con velocidad 1 llega a la mitad en un segundo; con 2, en medio; parado, nunca.
        assert!(hear(&[(SPEED, 1.0)], 57600) && !hear(&[(SPEED, 1.0)], 24000));
        assert!(hear(&[(SPEED, 2.0)], 28800) && !hear(&[], 57600));
        // Hacia atrás da la vuelta por el final.
        assert!(hear(&[(SPEED, -1.0)], 9600));
    }

    #[test]
    fn backwards_grains_read_backwards() {
        let ramp: Vec<i16> = (0..48000).map(|i| (i % 480 * 60) as i16).collect();
        let slope = |direction: f64| {
            let mut g = granular(&[ramp.clone()], &[(POSITION, 0.5), (DIRECTION, direction), (DENSITY, 2.0), (SIZE, 0.2), (SOFT, 0.0)]);
            g.note_on(&note(60.0));
            let [x, _] = run_blocks(&mut g, 0, 4800, 128);
            x[1000..4000].windows(2).filter(|w| w[1] > w[0]).count()
        };
        assert!(slope(0.0) > 2700 && slope(1.0) < 300);
    }

    #[test]
    fn density_does_not_change_the_loudness_much_and_nothing_clicks() {
        let rms = |x: &[f32]| (x.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt();
        let hear = |density: f64| {
            let mut g = granular(&[sine(220.0, 96000)], &[(DENSITY, density), (SPRAY, 0.4), (POSITION, 0.5), (SIZE, 0.08)]);
            g.note_on(&note(60.0));
            let [x, _] = run_blocks(&mut g, 0, 48000, 128);
            assert!(x.windows(2).all(|w| (w[1] - w[0]).abs() < 0.08), "{density}");
            rms(&x[9600..])
        };
        let (few, many) = (hear(20.0), hear(200.0));
        assert!((0.5..2.0).contains(&(many / few)), "{few} {many}");
    }

    #[test]
    fn stereo_stays_stereo_and_the_spread_opens_a_mono_one() {
        let mut g = granular(&[sine(440.0, 48000), vec![0; 48000]], &[(POSITION, 0.2)]);
        g.note_on(&note(60.0));
        let [l, r] = run_blocks(&mut g, 0, 9600, 128);
        assert!(l.iter().any(|x| x.abs() > 0.1) && r.iter().all(|x| *x == 0.0));
        for (spread, same) in [(0.0, true), (1.0, false)] {
            let mut g = granular(&[sine(440.0, 48000)], &[(POSITION, 0.2), (SPREAD, spread)]);
            g.note_on(&note(60.0));
            let [l, r] = run_blocks(&mut g, 0, 9600, 128);
            assert_eq!(l == r, same);
        }
    }

    #[test]
    fn it_ends_after_the_release_and_with_nothing_loaded_it_is_silent() {
        let mut g = granular(&[sine(440.0, 48000)], &[]);
        g.note_on(&SynthNote { key: 0.1, ..note(60.0) });
        run_blocks(&mut g, 0, 9600, 128);
        assert!(g.silent());
        for pcm in [vec![], vec![5; 3], vec![5; 20]] {
            let mut g = granular(&[pcm], &[(SPRAY, 1.0), (JITTER, 1.0), (SPEED, 4.0), (SIZE, 0.5), (DIRECTION, 2.0)]);
            g.note_on(&note(96.0));
            assert!(run_blocks(&mut g, 0, 9600, 128).iter().flatten().all(|x| x.is_finite()));
        }
    }

    #[test]
    fn the_block_size_does_not_matter() {
        let run = |block: usize| {
            let mut g = granular(&[sine(440.0, 48000)], &[(SPRAY, 0.3), (JITTER, 0.8), (SCATTER, 0.4), (SPREAD, 0.7), (DIRECTION, 2.0), (SPEED, 0.5), (OCTAVES, 0.3), (CUTOFF, 5000.0)]);
            for key in [55.0, 60.0, 64.0] {
                g.note_on(&SynthNote { key: 0.3, ..note(key) });
            }
            run_blocks(&mut g, 0, 24000, block)
        };
        assert!(run(16) == run(480));
    }

    #[test]
    #[ignore]
    fn cost() {
        let mut g = granular(&[sine(440.0, 480_000), sine(441.0, 480_000)], &[(DENSITY, 100.0), (SIZE, 0.2), (SPRAY, 1.0), (CUTOFF, 5000.0)]);
        for i in 0..4 {
            g.note_on(&note(50.0 + i as f64));
        }
        let start = std::time::Instant::now();
        run_blocks(&mut g, 0, 480_000, 128);
        eprintln!("4 voces de 20 trocitos, estéreo: {:.2} % de un núcleo", start.elapsed().as_secs_f64() * 10.0);
    }
}
