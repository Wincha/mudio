//! Instrumento de muchos samples: cada nota toca las zonas que le tocan por su tecla y su fuerza, cada una con su trozo, su
//! bucle, su envolvente y su filtro. Las zonas salen de un SoundFont o de un SFZ (`core/bank.ts`).

use crate::instrument::{Instrument, SynthNote};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::resample::{cubic, Pcm, Reader};
use crate::slide::{Slide, Slides};
use crate::synth::{Output, Svf};
use crate::math::{exp2, from_db};
use std::f64::consts::{PI, SQRT_2, TAU};

// El orden tiene que coincidir con `core/multi.ts`.
const VELOCITY: usize = 0;
const ATTACK: usize = 1;
const RELEASE: usize = 2;
const CUTOFF: usize = 3;
const RESONANCE: usize = 4;
const LFO_RATE: usize = 5;
const LFO_FADE: usize = 6;
const LFO_PITCH: usize = 7;
const MONO: usize = 8;
const GLIDE: usize = 9;
const WIDTH: usize = 10;
const OUTPUT: usize = 11;
pub const PARAMS: usize = 12;

/// Zonas que suenan a la vez, y huecos: los de más son para las que se están callando.
const LIMIT: usize = 64;
const VOICES: usize = 96;
/// Muestras entre una puesta al día de tono, envolvente y filtro y la siguiente.
const CHUNK: usize = 16;
/// Segundos del fundido al callar algo de golpe, y lo menos que tarda en apagarse una nota al soltarla.
const DECLICK: f64 = 0.005;
const SHORTEST: f64 = 0.01;
/// Lo que baja la envolvente en lo que dicen su caída y su relajación: 100 dB.
const FALL: f64 = -11.512_925_464_970_229;
/// Por debajo de esto ya no se oye.
const QUIET: f64 = 2e-5;
/// Por encima, el filtro no se nota.
const OPEN: f64 = 20000.0;

/// Números de una zona, en el orden de `packZones`.
pub const ZONE: usize = 27;

#[derive(Clone, Copy, Default)]
struct Zone {
    keys: [f64; 2],
    forces: [f64; 2],
    root: f64,
    /// En semitonos.
    tune: f64,
    /// Semitonos que sube cada tecla.
    tracking: f64,
    gain: f64,
    pan: f64,
    start: usize,
    end: usize,
    /// 0, sin bucle; 1, siempre; 2, mientras dure la tecla.
    looping: u8,
    loop_start: usize,
    loop_end: usize,
    delay: f64,
    attack: f64,
    hold: f64,
    decay: f64,
    sustain: f64,
    release: f64,
    /// En Hz. Cero, abierto.
    cutoff: f64,
    /// En dB.
    resonance: f64,
    group: f64,
    turns: u32,
    turn: u32,
    one_shot: bool,
    rate: f64,
    /// Las veces que le ha tocado.
    count: u32,
}

impl Zone {
    /// Nada si no hay nada que tocar. Lo que se salga del audio se recorta: después no se vuelve a mirar.
    fn read(x: &[f64], frames: usize) -> Option<Zone> {
        let at = |x: f64| (x.max(0.0) as usize).min(frames);
        let (start, end) = (at(x[9]), at(x[10]));
        let (loop_start, loop_end) = (at(x[12]).max(start), at(x[13]).min(end));
        let turns = x[23].max(1.0) as u32;
        (end > start && x[26] > 0.0).then(|| Zone {
            keys: [x[0], x[1]], forces: [x[2], x[3]], root: x[4], tune: x[5] / 100.0, tracking: x[6] / 100.0, gain: from_db(x[7]), pan: x[8],
            start, end, looping: if loop_end >= loop_start + 2 && x[25] == 0.0 { x[11] as u8 } else { 0 }, loop_start, loop_end,
            delay: x[14], attack: x[15], hold: x[16], decay: x[17], sustain: x[18], release: x[19], cutoff: x[20], resonance: x[21],
            group: x[22], turns, turn: x[24] as u32 % turns, one_shot: x[25] != 0.0, rate: x[26], count: 0,
        })
    }
}

#[derive(Clone)]
struct Voice {
    active: bool,
    started: bool,
    id: f64,
    /// La pulsación: es la misma en todas las zonas que toca una nota.
    order: u64,
    zone: Zone,
    start_frame: f64,
    key_left: f64,
    cut_left: f64,
    /// Lo que queda del fundido, de 1 a 0, si la están callando.
    fade: Option<f64>,
    note: f64,
    velocity: f64,
    pan: f64,
    age: f64,
    /// Lo que llevaba al soltar la tecla, y el nivel que tenía.
    released: Option<(f64, f64)>,
    level: f64,
    pos: f64,
    /// Semitonos desde los que viene.
    from: f64,
    lfo: f64,
    filter: Svf,
    /// Lo que sale por cada lado al final del trozo anterior.
    gains: [f32; 2],
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, zone: Zone::default(), start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY, fade: None,
            note: 60.0, velocity: 1.0, pan: 0.0, age: 0.0, released: None, level: 0.0, pos: 0.0, from: 0.0, lfo: 0.0, filter: Svf::default(), gains: [0.0; 2],
        }
    }

    fn kill(&mut self) {
        if self.started {
            self.fade.get_or_insert(1.0);
        } else {
            self.active = false;
        }
    }

    fn sounding(&self) -> bool {
        self.active && self.started && self.fade.is_none()
    }

    /// Los semitonos que le faltan para llegar a su nota.
    fn coming(&self, glide: f64) -> f64 {
        if self.from == 0.0 { 0.0 } else { self.from * (1.0 - self.age / glide.max(1e-3)).max(0.0) }
    }
}

/// El nivel de la envolvente a esa edad, sin soltar la tecla.
fn envelope(z: &Zone, attack: f64, age: f64) -> f64 {
    if age < attack {
        return age / attack;
    }
    let falling = age - attack - z.hold;
    if falling <= 0.0 {
        return 1.0;
    }
    if z.decay <= 0.0 { z.sustain } else { (FALL * falling / z.decay).exp().max(z.sustain) }
}

/// Unas zonas y su audio, a medio llegar.
struct Incoming {
    zones: Vec<f64>,
    pcm: Vec<i16>,
    frames: usize,
}

pub struct Multi {
    rate: f64,
    zones: Vec<Zone>,
    pcm: Vec<i16>,
    incoming: Option<Incoming>,
    voices: Vec<Voice>,
    /// Valor actual y de destino.
    params: [f64; PARAMS],
    targets: [f64; PARAMS],
    smooth: f64,
    tune: f64,
    polyphony: usize,
    gains: [f32; 2],
    target_gains: [f32; 2],
    gain_step: f32,
    counter: u64,
    /// Primer frame del próximo bloque.
    now: f64,
}

/// Lee entre dos muestras, por el camino corto si las cuatro que hacen falta están seguidas.
#[inline(always)]
fn read(pcm: &[i16], pos: f64, first: usize, last: usize, wrap: usize, reader: Reader) -> f32 {
    let k = pos as usize;
    if !reader.cubic() {
        let (back, ahead) = reader.reach();
        if k >= first + back && k + ahead < last {
            return reader.of(pcm, pos);
        }
        return reader.read(pos, |i| {
            let i = i.max(first as isize) as usize;
            if i < last {
                pcm[i].value()
            } else if wrap > 0 {
                pcm[i - ((i - last) / wrap + 1) * wrap].value()
            } else {
                0.0
            }
        });
    }
    let t = (pos - k as f64) as f32;
    let [a, b, c, d] = if k > first && k + 2 < last {
        let s = &pcm[k - 1..k + 3];
        [s[0], s[1], s[2], s[3]]
    } else {
        // Pasado el final, el bucle vuelve a su principio; sin él, silencio.
        let at = |i: usize| {
            if i < last {
                pcm[i]
            } else if wrap > 0 {
                pcm[i - ((i - last) / wrap + 1) * wrap]
            } else {
                0
            }
        };
        [at(k.saturating_sub(1).max(first)), at(k), at(k + 1), at(k + 2)]
    }
    .map(|x| x as f32 * (1.0 / 32768.0));
    cubic(a, b, c, d, t)
}

impl Multi {
    pub fn new(rate: f64) -> Self {
        Multi {
            rate, zones: Vec::new(), pcm: Vec::new(), incoming: None, voices: vec![Voice::idle(); VOICES], params: [0.0; PARAMS], targets: [0.0; PARAMS],
            smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(), tune: 0.0, polyphony: 0, gains: [1.0; 2], target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32, counter: 0, now: 0.0,
        }
    }

    fn silent(&self) -> bool {
        self.voices.iter().all(|v| !v.active)
    }

    /// Calla lo que ya no cabe, o lo que no puede sonar con una nota que empieza.
    fn make_room(&mut self, index: usize) {
        let (order, group, pressed) = (self.voices[index].order, self.voices[index].zone.group, self.voices[index].note);
        let mono = self.params[MONO] >= 0.5;
        let glide = self.params[GLIDE];
        // Las zonas de una misma nota deslizan igual, y a partir de la segunda la nota de antes ya se está callando.
        let mut from = self.voices.iter().find(|v| v.sounding() && v.order == order).map_or(0.0, |v| v.from);
        let mut last = 0;
        for v in self.voices.iter_mut().filter(|v| v.sounding() && v.order != order) {
            if mono && glide > 0.0 && v.key_left > 0.0 && v.order >= last {
                last = v.order;
                from = v.note + v.coming(glide) - pressed;
            }
            if mono || (group != 0.0 && v.zone.group == group) {
                v.kill();
            }
        }
        self.voices[index].from = from;
        let limit = if self.polyphony == 0 { usize::MAX } else { self.polyphony };
        loop {
            // Pulsaciones, no zonas: cada una se cuenta en la primera que tenga.
            let (mut zones, mut notes, mut oldest) = (1, 1, u64::MAX);
            for (i, v) in self.voices.iter().enumerate().filter(|(_, v)| v.sounding()) {
                zones += 1;
                if v.order != order {
                    oldest = oldest.min(v.order);
                    notes += usize::from(!self.voices[..i].iter().any(|w| w.sounding() && w.order == v.order));
                }
            }
            if oldest == u64::MAX || (notes <= limit && zones <= LIMIT) {
                break;
            }
            self.voices.iter_mut().filter(|v| v.active && v.order == oldest).for_each(Voice::kill);
        }
    }

    /// Un trozo de una zona: de 1 a `CHUNK` muestras.
    fn render(&mut self, index: usize, l: &mut [f32], r: &mut [f32]) {
        let (p, v) = (&self.params, &mut self.voices[index]);
        let z = v.zone;
        let n = l.len();
        let seconds = n as f64 / self.rate;

        if v.cut_left <= 0.0 {
            v.kill();
        }
        let attack = z.attack + p[ATTACK];
        let first = v.age == 0.0;
        if first {
            v.level = envelope(&z, attack, 0.0);
        }
        if v.key_left <= 0.0 && !z.one_shot && v.released.is_none() {
            v.released = Some((v.age, v.level));
        }
        let coming = v.coming(p[GLIDE]);
        v.cut_left -= n as f64;
        v.key_left -= n as f64;
        v.age += seconds;
        let level = match v.released {
            Some((at, from)) => from * (FALL * (v.age - at) / (z.release + p[RELEASE]).max(SHORTEST)).exp(),
            None => envelope(&z, attack, v.age),
        };
        let mut faded = 1.0;
        if let Some(left) = &mut v.fade {
            *left = (*left - seconds / DECLICK).max(0.0);
            faded = *left * *left * (3.0 - 2.0 * *left);
        }

        let depth = p[LFO_PITCH] * if p[LFO_FADE] > 0.0 { (v.age / p[LFO_FADE]).min(1.0) } else { 1.0 };
        let vibrato = if depth > 0.0 { depth * (v.lfo * TAU).sin() } else { 0.0 };
        v.lfo = (v.lfo + p[LFO_RATE] * seconds).fract();
        let semitones = (v.note + coming - z.root) * z.tracking + z.tune + self.tune + vibrato;
        let step = exp2(semitones / 12.0) * z.rate / self.rate;

        let looped = z.looping == 1 || (z.looping == 2 && v.released.is_none());
        let (last, wrap) = if looped { (z.loop_end, z.loop_end - z.loop_start) } else { (z.end, 0) };
        let mut wave = [0.0f32; CHUNK];
        let wave = &mut wave[..n];
        let mut over = false;
        let reader = Reader::new(step);
        for x in wave.iter_mut() {
            if v.pos >= last as f64 {
                if wrap == 0 {
                    over = true;
                    break;
                }
                v.pos = z.loop_start as f64 + (v.pos - last as f64) % wrap as f64;
            }
            *x = read(&self.pcm, v.pos, z.start, last, wrap, reader);
            v.pos += step;
        }

        if z.cutoff > 0.0 || p[CUTOFF] != 0.0 || p[RESONANCE] > 0.0 {
            let base = if z.cutoff > 0.0 { z.cutoff } else { OPEN };
            let cutoff = (base * exp2(p[CUTOFF])).clamp(20.0, OPEN.min(self.rate * 0.45));
            let k = SQRT_2 * from_db(-(z.resonance + p[RESONANCE] * 24.0));
            v.filter.process([wave, &mut []], (PI * cutoff / self.rate).tan() as f32, k as f32, Output::Low);
        }

        let force = 1.0 - p[VELOCITY] + p[VELOCITY] * v.velocity * v.velocity;
        let pan = (z.pan * p[WIDTH] + v.pan).clamp(-1.0, 1.0);
        let gain = z.gain * force * from_db(p[OUTPUT]);
        let to = [1.0 - pan, 1.0 + pan].map(|side| (gain * side.min(1.0) * level * faded) as f32);
        if first && attack <= 0.0 {
            // Lo que entra de golpe, entra de golpe: su ataque es el que se grabó.
            v.gains = to;
        }
        for (side, (now, to)) in [l, r].into_iter().zip(v.gains.iter_mut().zip(to)) {
            let each = (to - *now) / n as f32;
            for (i, (y, x)) in side.iter_mut().zip(&*wave).enumerate() {
                *y += x * (*now + each * (i + 1) as f32);
            }
            *now = to;
        }
        v.level = level;
        if over || faded == 0.0 || (level < QUIET && (v.released.is_some() || v.age > attack)) {
            v.active = false;
        }
    }
}

impl Slides for Voice {
    fn held(&self) -> Option<(u64, f64, f64)> {
        (self.active && self.key_left > 0.0 && self.fade.is_none()).then_some((self.order, self.start_frame, self.note))
    }
    fn shift(&mut self, semitones: f64) {
        self.note += semitones;
    }
}

impl Instrument for Multi {
    fn slide(&mut self, slide: &mut Slide, now: f64) {
        slide.advance(&mut self.voices, now);
    }

    fn bank(&mut self, zones: usize, frames: usize) -> *mut i16 {
        // Lo de antes se va primero: los dos a la vez podrían no caber.
        self.voices.iter_mut().for_each(|v| v.active = false);
        self.zones = Vec::new();
        self.pcm = Vec::new();
        self.incoming = None;
        // Sin limpiar el sitio: con muchos megas, se notaría en lo que suena.
        let mut pcm = Vec::new();
        if pcm.try_reserve_exact(frames.max(1)).is_err() {
            return std::ptr::null_mut();
        }
        self.incoming.insert(Incoming { zones: vec![0.0; zones * ZONE], pcm, frames }).pcm.as_mut_ptr()
    }

    fn bank_zones(&mut self) -> *mut f64 {
        self.incoming.as_mut().map_or(std::ptr::null_mut(), |i| i.zones.as_mut_ptr())
    }

    fn bank_ready(&mut self) {
        let Some(Incoming { zones, mut pcm, frames }) = self.incoming.take() else { return };
        // SAFETY: hay sitio para `frames`, y quien llama ya los ha escrito todos.
        unsafe { pcm.set_len(frames) };
        self.zones = zones.chunks_exact(ZONE).filter_map(|x| Zone::read(x, frames)).collect();
        self.pcm = pcm;
    }

    fn set_param(&mut self, param: usize, value: f64) {
        self.targets[param] = value;
        if param == MONO || self.silent() {
            self.params[param] = value;
        }
    }

    fn set_tune(&mut self, semitones: f64) {
        self.tune = semitones;
    }

    fn set_polyphony(&mut self, voices: usize) {
        self.polyphony = voices;
    }

    fn set_gains(&mut self, left: f32, right: f32) {
        self.target_gains = [left, right];
        if self.silent() {
            self.gains = self.target_gains;
        }
    }

    fn note_on(&mut self, n: &SynthNote) {
        let key = n.note.round().clamp(0.0, 127.0);
        let force = (n.velocity * 127.0).round().clamp(1.0, 127.0);
        for z in &mut self.zones {
            if key < z.keys[0] || key > z.keys[1] || force < z.forces[0] || force > z.forces[1] {
                continue;
            }
            let turn = z.count;
            z.count = (turn + 1) % z.turns;
            if turn != z.turn {
                continue;
            }
            // Hueco libre o, si no hay, la que lleve más tiempo.
            let Some(v) = self.voices.iter_mut().min_by_key(|v| if v.active { v.order + 1 } else { 0 }) else { return };
            // La tecla se cuenta desde que se pulsa, no desde que empieza a sonar.
            let delay = (z.delay * self.rate).round();
            *v = Voice {
                active: true, id: n.id, order: self.counter, zone: *z, start_frame: (n.when * self.rate).round() + delay,
                key_left: ((n.key * self.rate).round() - delay).max(0.0), note: n.note, velocity: n.velocity, pan: n.pan, pos: z.start as f64, ..Voice::idle()
            };
        }
        self.counter += 1;
    }

    fn note_off(&mut self, id: f64, when: f64) {
        let now = self.now;
        let off = (when * self.rate).round().max(now);
        for v in self.voices.iter_mut().filter(|v| v.active && v.id == id) {
            v.key_left = v.key_left.min((off - v.start_frame.max(now)).max(0.0));
        }
    }

    fn cut(&mut self, when: f64) {
        let now = self.now;
        let at = (when * self.rate).round().max(now);
        for v in self.voices.iter_mut().filter(|v| v.active && v.start_frame < at) {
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
            for (now, to) in self.params.iter_mut().zip(self.targets) {
                if *now != to {
                    *now += (to - *now) * self.smooth;
                    if (to - *now).abs() <= to.abs() * 1e-5 + 1e-7 {
                        *now = to;
                    }
                }
            }
            for i in 0..VOICES {
                let v = &self.voices[i];
                if v.active && !v.started && v.start_frame < end {
                    self.make_room(i);
                    self.voices[i].started = true;
                }
                if self.voices[i].active && self.voices[i].started {
                    let from = (self.voices[i].start_frame - at).max(0.0) as usize;
                    self.render(i, &mut l[from..], &mut r[from..]);
                }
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

    const SR: f64 = 48000.0;

    /// Una zona con lo de fábrica, como `ZONE` en `core/zones.ts`, de un audio a la frecuencia de salida.
    fn zone(end: usize, changes: &[(usize, f64)]) -> Vec<f64> {
        let mut z = vec![0.0; ZONE];
        let base = [(1, 127.0), (2, 1.0), (3, 127.0), (4, 60.0), (6, 100.0), (10, end as f64), (18, 1.0), (19, 0.01), (23, 1.0), (26, SR)];
        for &(i, x) in base.iter().chain(changes) {
            z[i] = x;
        }
        z
    }

    fn multi(pcm: &[i16], zones: &[Vec<f64>]) -> Multi {
        let mut m = Multi::new(SR);
        m.set_param(WIDTH, 1.0);
        load(&mut m, pcm, zones);
        m
    }

    fn load(m: &mut Multi, pcm: &[i16], zones: &[Vec<f64>]) {
        let to = m.bank(zones.len(), pcm.len());
        // SAFETY: lo mismo que hace el hilo de audio: escribe lo que ha pedido, donde se lo dicen.
        unsafe {
            std::ptr::copy_nonoverlapping(pcm.as_ptr(), to, pcm.len());
            std::ptr::copy_nonoverlapping(zones.concat().as_ptr(), m.bank_zones(), zones.len() * ZONE);
        }
        m.bank_ready();
    }

    fn note(id: f64, when: f64, note: f64, velocity: f64) -> SynthNote {
        SynthNote { id, when, key: f64::INFINITY, note, velocity, pan: 0.0, say: 0.0 }
    }

    fn run_blocks(m: &mut Multi, from: usize, frames: usize, block: usize) -> [Vec<f32>; 2] {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(block).zip(r.chunks_mut(block)).enumerate() {
            m.process(l, r, (from + b * block) as f64);
        }
        [l, r]
    }
    fn run(m: &mut Multi, from: usize, frames: usize) -> Vec<f32> {
        let [l, _] = run_blocks(m, from, frames, 128);
        l
    }

    fn flat(value: i16) -> Vec<i16> {
        vec![value; 48000]
    }
    fn sine(period: f64, frames: usize) -> Vec<i16> {
        (0..frames).map(|i| (16384.0 * (i as f64 * TAU / period).sin()).round() as i16).collect()
    }
    fn crossings(x: &[f32]) -> i32 {
        x.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count() as i32
    }

    #[test]
    fn a_note_plays_its_sample_from_its_exact_frame_to_its_end() {
        let pcm: Vec<i16> = (1..=300).map(|i| i * 100).collect();
        let mut m = multi(&pcm, &[zone(300, &[])]);
        m.note_on(&note(60.0, 100.0 / SR, 60.0, 1.0));
        let out = run(&mut m, 0, 600);
        assert!(out[..100].iter().all(|x| *x == 0.0));
        for i in 0..300 {
            assert!((out[100 + i] - pcm[i] as f32 / 32768.0).abs() < 1e-5, "{i}");
        }
        assert!(out[400..].iter().all(|x| *x == 0.0) && m.silent());
    }

    #[test]
    fn keys_and_force_choose_the_zones() {
        let pcm = [flat(3277), flat(6554), flat(16384)].concat();
        let part = |i: f64, more: &[(usize, f64)]| zone(0, &[&[(9, i * 48000.0), (10, (i + 1.0) * 48000.0)], more].concat());
        // Bajo C5, uno; desde ahí, otro flojo y otro fuerte.
        let mut m = multi(&pcm, &[part(0.0, &[(1, 59.0)]), part(1.0, &[(0, 60.0), (3, 63.0)]), part(2.0, &[(0, 60.0), (2, 64.0)])]);
        for (i, (key, force, level)) in [(59.0, 1.0, 0.1), (60.0, 0.4, 0.2), (60.0, 0.9, 0.5)].into_iter().enumerate() {
            m.note_on(&note(1.0, i as f64 * 0.1, key, force));
            let out = run(&mut m, i * 4800, 480);
            assert!((out[400] - level).abs() < 1e-3, "{key} {force}: {}", out[400]);
            m.stop_all();
            run(&mut m, i * 4800 + 480, 4320);
        }
    }

    #[test]
    fn the_pitch_follows_key_tuning_and_the_rate_of_the_sample() {
        // 100 vueltas por segundo si suena como se grabó.
        let pcm = sine(480.0, 480 * 400);
        let count = |changes: &[(usize, f64)], key: f64, tune: f64| {
            let mut m = multi(&pcm, &[zone(pcm.len(), changes)]);
            m.set_tune(tune);
            m.note_on(&note(1.0, 0.0, key, 1.0));
            crossings(&run(&mut m, 0, 48000))
        };
        for (changes, key, tune, want) in [
            (vec![], 60.0, 0.0, 100), (vec![], 72.0, 0.0, 200), (vec![], 60.0, -12.0, 50), (vec![(4, 48.0)], 60.0, 0.0, 200), (vec![(5, 1200.0)], 60.0, 0.0, 200),
            (vec![(26, SR / 2.0)], 60.0, 0.0, 50), (vec![(6, 0.0)], 72.0, 0.0, 100), (vec![(6, 0.0)], 72.0, 12.0, 200),
        ] {
            assert!((count(&changes, key, tune) - want).abs() <= 1, "{changes:?} {key} {tune}");
        }
    }

    #[test]
    fn a_loop_has_no_seam_and_ends_with_the_key_if_it_says_so() {
        let pcm = sine(100.0, 1000);
        for mode in [1.0, 2.0] {
            let mut m = multi(&pcm, &[zone(1000, &[(11, mode), (12, 200.0), (13, 900.0), (19, 1.0)])]);
            // A otro tono, para que caiga siempre entre dos muestras.
            m.note_on(&note(7.0, 0.0, 61.0, 1.0));
            let out = run(&mut m, 0, 9600);
            let step = out.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
            assert!(step < 0.5 * 1.06 * (TAU / 100.0) as f32 * 1.01, "{step}");
            assert!(out[9000..].iter().any(|x| x.abs() > 0.45));
            m.note_off(7.0, 0.0);
            let after = run(&mut m, 9600, 2400);
            assert_eq!(after[1200..].iter().any(|x| x.abs() > 0.01), mode == 1.0);
        }
    }

    #[test]
    fn the_envelope_opens_holds_falls_and_lets_go() {
        let stages = [(11, 1.0), (13, 48000.0), (14, 0.1), (15, 0.1), (16, 0.1), (17, 1.0), (18, 0.1), (19, 0.5)];
        let mut m = multi(&flat(16384), &[zone(48000, &stages)]);
        m.note_on(&note(1.0, 0.0, 60.0, 1.0));
        let out = run(&mut m, 0, 48000);
        let at = |s: f64| out[(s * SR) as usize];
        assert_eq!(at(0.09), 0.0);
        assert!((at(0.15) - 0.25).abs() < 0.01 && (at(0.25) - 0.5).abs() < 1e-3);
        // 100 dB por segundo: a los 100 ms, 10 dB menos; y se queda en el sostenido.
        assert!((at(0.4) - 0.5 * 0.3162).abs() < 0.005, "{}", at(0.4));
        assert!((at(0.9) - 0.05).abs() < 1e-3);
        m.note_off(1.0, 0.0);
        let out = run(&mut m, 48000, 48000);
        // Al soltar, 20 dB cada 100 ms.
        assert!((out[4800] - 0.005).abs() < 5e-4, "{}", out[4800]);
        assert!(m.silent());
    }

    #[test]
    fn a_one_shot_ignores_the_key_and_a_group_cuts_its_own() {
        let mut m = multi(&flat(16384), &[zone(48000, &[(1, 59.0), (25, 1.0), (22, 1.0)]), zone(48000, &[(0, 60.0), (22, 1.0), (7, -20.0)])]);
        m.note_on(&SynthNote { key: 0.01, ..note(1.0, 0.0, 50.0, 1.0) });
        assert!((run(&mut m, 0, 9600)[9599] - 0.5).abs() < 1e-3);
        m.note_on(&note(2.0, 0.2, 60.0, 1.0));
        let out = run(&mut m, 9600, 4800);
        assert!((out[4000] - 0.05).abs() < 1e-3, "{}", out[4000]);
        assert!(out.windows(2).all(|w| (w[1] - w[0]).abs() < 0.06));
    }

    #[test]
    fn repeated_notes_take_turns() {
        let pcm = [flat(3277), flat(16384)].concat();
        let turn = |i: f64| zone(0, &[(9, i * 48000.0), (10, (i + 1.0) * 48000.0), (23, 2.0), (24, i)]);
        let mut m = multi(&pcm, &[turn(0.0), turn(1.0)]);
        let heard = [0, 1, 2, 3].map(|i| {
            m.note_on(&SynthNote { key: 0.02, ..note(1.0, i as f64 * 0.1, 60.0, 1.0) });
            run(&mut m, i * 4800, 4800)[480] > 0.3
        });
        assert_eq!(heard, [false, true, false, true]);
    }

    #[test]
    fn zones_go_to_their_side_and_the_width_joins_them() {
        for (width, want) in [(1.0, [0.5, 0.0]), (0.0, [0.5, 0.5])] {
            let mut m = multi(&flat(16384), &[zone(48000, &[(8, -1.0)])]);
            m.set_param(WIDTH, width);
            m.note_on(&note(1.0, 0.0, 60.0, 1.0));
            let [l, r] = run_blocks(&mut m, 0, 512, 128);
            assert!((l[500] - want[0]).abs() < 1e-3 && (r[500] - want[1]).abs() < 1e-3);
        }
    }

    #[test]
    fn the_filter_of_a_zone_and_the_knob_add_up() {
        let pcm = sine(10.0, 48000);
        let level = |changes: &[(usize, f64)], knob: f64| {
            let mut m = multi(&pcm, &[zone(48000, changes)]);
            m.set_param(CUTOFF, knob);
            m.note_on(&note(1.0, 0.0, 60.0, 1.0));
            run(&mut m, 0, 9600)[4800..].iter().fold(0.0f32, |a, x| a.max(x.abs()))
        };
        // 4800 Hz: con el corte en 1200, dos octavas por debajo, 24 dB menos.
        assert!(level(&[], 0.0) > 0.47);
        let closed = level(&[(20, 1200.0)], 0.0);
        assert!((0.02..0.04).contains(&closed), "{closed}");
        assert!(level(&[(20, 1200.0)], 4.0) > 0.45);
        assert!(level(&[], -4.0) < 0.05);
    }

    #[test]
    fn velocity_counts_as_much_as_the_knob_says() {
        for (knob, want) in [(1.0, 0.125), (0.0, 0.5)] {
            let mut m = multi(&flat(16384), &[zone(48000, &[])]);
            m.set_param(VELOCITY, knob);
            m.note_on(&note(1.0, 0.0, 60.0, 0.5));
            assert!((run(&mut m, 0, 480)[400] - want).abs() < 1e-3);
        }
    }

    #[test]
    fn mono_leaves_one_note_and_glides_to_it() {
        let pcm = sine(480.0, 480 * 600);
        // Dos zonas a la vez: tienen que deslizar las dos.
        let mut m = multi(&pcm, &[zone(pcm.len(), &[]), zone(pcm.len(), &[])]);
        m.set_param(MONO, 1.0);
        m.set_param(GLIDE, 1.0);
        m.note_on(&note(1.0, 0.0, 60.0, 1.0));
        run(&mut m, 0, 4800);
        m.note_on(&note(2.0, 0.1, 72.0, 1.0));
        let first = crossings(&run(&mut m, 4800, 9600)) * 5;
        assert_eq!(m.voices.iter().filter(|v| v.active).count(), 2);
        assert!((95..130).contains(&first), "{first}");
        run(&mut m, 14400, 48000);
        assert!((crossings(&run(&mut m, 62400, 48000)) - 200).abs() <= 1);
    }

    #[test]
    fn the_polyphony_counts_notes_not_zones() {
        let mut m = multi(&flat(1000), &[zone(48000, &[]), zone(48000, &[])]);
        m.set_polyphony(2);
        for i in 0..4 {
            m.note_on(&note(i as f64, i as f64 * 0.01, 60.0 + i as f64, 1.0));
        }
        run(&mut m, 0, 4800);
        let mut left: Vec<f64> = m.voices.iter().filter(|v| v.active).map(|v| v.id).collect();
        left.sort_by(f64::total_cmp);
        assert_eq!(left, [2.0, 2.0, 3.0, 3.0]);
        // Sin límite tampoco se pasa de lo que cabe.
        m.set_polyphony(0);
        for i in 0..200 {
            m.note_on(&note(i as f64, 0.1 + i as f64 * 0.002, 60.0, 1.0));
            run(&mut m, 4800 + i * 96, 96);
        }
        assert!(m.voices.iter().filter(|v| v.sounding()).count() <= LIMIT);
    }

    #[test]
    fn the_block_size_does_not_matter() {
        let pcm = sine(97.0, 48000);
        let play = |block: usize| {
            let zone = zone(48000, &[(11, 1.0), (12, 970.0), (13, 9700.0), (15, 0.02), (17, 2.0), (18, 0.3), (20, 3000.0)]);
            let mut m = multi(&pcm, &[zone]);
            m.set_param(LFO_RATE, 5.0);
            m.set_param(LFO_PITCH, 0.5);
            m.note_on(&SynthNote { key: 0.3, ..note(1.0, 0.01, 64.0, 0.8) });
            run_blocks(&mut m, 0, 24000, block)
        };
        assert!(play(16) == play(480));
    }

    #[test]
    #[ignore]
    fn cost() {
        let pcm = sine(97.0, 480_000);
        let zone = |i: usize| zone(480_000, &[(8, [-1.0, 1.0][i]), (11, 1.0), (12, 970.0), (13, 470_000.0), (17, 9.0), (18, 0.3), (20, 3000.0)]);
        let mut m = multi(&pcm, &[zone(0), zone(1)]);
        for i in 0..32 {
            m.note_on(&note(i as f64, 0.0, 40.0 + i as f64, 0.8));
        }
        let start = std::time::Instant::now();
        run(&mut m, 0, 480_000);
        eprintln!("64 zonas con filtro: {:.2} % de un núcleo", start.elapsed().as_secs_f64() * 10.0);
    }

    #[test]
    fn another_bank_replaces_it_and_a_broken_one_never_panics() {
        let mut m = multi(&flat(16384), &[zone(48000, &[])]);
        m.note_on(&note(1.0, 0.0, 60.0, 1.0));
        run(&mut m, 0, 480);
        load(&mut m, &flat(3277), &[zone(48000, &[])]);
        m.note_on(&note(1.0, 0.01, 60.0, 1.0));
        assert!((run(&mut m, 480, 480)[400] - 0.1).abs() < 1e-3);
        let odd = [
            zone(48000, &[(9, 50.0), (10, 10.0)]), zone(999_999, &[(11, 1.0), (12, 47_999.0), (13, 1e12)]), zone(3, &[(11, 1.0), (12, 0.0), (13, 2.0)]),
            zone(48000, &[(26, 0.0)]), zone(48000, &[(11, 7.0), (23, 0.0), (24, 9.0)]), zone(1, &[]), zone(0, &[(9, -5.0)]), zone(48000, &[(9, f64::NAN), (10, f64::NAN)]),
        ];
        load(&mut m, &flat(1000), &odd);
        for (i, key) in [0.0, 60.0, 127.0].into_iter().enumerate() {
            m.note_on(&note(1.0, 0.0, key, 1.0));
            assert!(run(&mut m, 960 + i * 9600, 9600).iter().all(|x| x.is_finite()));
        }
        // Y sin nada cargado, silencio.
        let mut m = Multi::new(SR);
        m.note_on(&note(1.0, 0.0, 60.0, 1.0));
        assert!(run(&mut m, 0, 256).iter().all(|x| *x == 0.0));
    }
}
