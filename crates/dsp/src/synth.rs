//! Sintetizador sustractivo: tres osciladores con unísono, filtro, dos envolventes y LFO.

use crate::fx::distortion::Shaper;
use crate::fx::filters::HalfBand;
use crate::instrument::{Instrument, SynthNote};
use crate::slide::{Slide, Slides};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::simd::{F4, U4};
use crate::wavetable::{phase, sine, Table, Wave, Wavetables};
use crate::math::{damping, exp2, from_db, hertz};
use std::f64::consts::{PI, SQRT_2};
use std::sync::Arc;

const OSCILLATORS: usize = 3;
// Parámetros de cada oscilador. El orden de todos tiene que coincidir con `core/synth.ts`.
const SHAPE: usize = 0;
const LEVEL: usize = 1;
const COARSE: usize = 2;
const FINE: usize = 3;
const PAN: usize = 4;
const WIDTH: usize = 5;
const PER_OSCILLATOR: usize = 6;
// Y detrás, los comunes.
const VOICES: usize = 18;
const DETUNE: usize = 19;
const SPREAD: usize = 20;
const RANDOM: usize = 21;
const MONO: usize = 22;
const GLIDE: usize = 23;
const FILTER: usize = 24;
const CUTOFF: usize = 25;
const RESONANCE: usize = 26;
const FILTER_AMOUNT: usize = 27;
const TRACKING: usize = 28;
/// Ataque, caída, sostén y soltar, como en `ENVELOPE`.
const FILTER_ENVELOPE: usize = 29;
const ENVELOPE: usize = 33;
const LFO_SHAPE: usize = 37;
const LFO_RATE: usize = 38;
const LFO_FADE: usize = 39;
const LFO_PITCH: usize = 40;
const LFO_CUTOFF: usize = 41;
const LFO_LEVEL: usize = 42;
/// Semitonos desde los que cae el tono al empezar, y lo que tarda en llegar a la nota.
const PITCH_AMOUNT: usize = 43;
const PITCH_TIME: usize = 44;
// Lo del final, para todas las voces juntas.
const DRIVE: usize = 45;
const DRIVE_SHAPE: usize = 46;
const LOW_CUT: usize = 47;
const OUTPUT: usize = 48;
pub const PARAMS: usize = 49;

/// Los que sonarían a clic si cambiaran de golpe.
const fn is_smooth(param: usize) -> bool {
    if param < VOICES {
        return matches!(param % PER_OSCILLATOR, LEVEL | FINE | PAN | WIDTH);
    }
    param == ENVELOPE + 2 || param == FILTER_ENVELOPE + 2 || matches!(param,
        DETUNE | SPREAD | CUTOFF | RESONANCE | FILTER_AMOUNT | TRACKING | LFO_PITCH | LFO_CUTOFF | LFO_LEVEL | DRIVE | LOW_CUT | OUTPUT)
}

const MAX_UNISON: usize = 8;
const POLYPHONY: usize = 64;
/// Voces extra donde terminan de apagarse las robadas.
const FADING_VOICES: usize = 16;
/// Muestras entre una puesta al día de tono, filtro y envolventes y la siguiente.
const CHUNK: usize = 16;
/// Lo que suena un oscilador a tope. Deja sitio para acordes.
const HEADROOM: f32 = 0.4;
/// Segundos del fundido al cortar, y de la caída más corta al soltar.
pub(crate) const DECLICK: f64 = 0.01;
/// El ataque más corto, en segundos.
const ATTACK: f64 = 0.001;

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Stage {
    Attack,
    Decay,
    Sustain,
    Release,
    Done,
}

/// Ataque recto y caídas curvas, como suenan en un circuito. Se guarda cuánto lleva de cada tramo
/// y no su velocidad: así los tiempos se pueden cambiar a mitad sin que salte.
#[derive(Clone, Copy)]
pub(crate) struct Envelope {
    pub(crate) stage: Stage,
    done: f64,
    from: f64,
    pub(crate) level: f64,
}

impl Envelope {
    pub(crate) fn new() -> Self {
        Envelope { stage: Stage::Attack, done: 0.0, from: 0.0, level: 0.0 }
    }

    pub(crate) fn release(&mut self) {
        if self.stage != Stage::Done {
            *self = Envelope { stage: Stage::Release, done: 0.0, from: self.level, level: self.level };
        }
    }

    /// `adsr`: tiempos en segundos y sostén. `seconds`: lo que avanza.
    pub(crate) fn advance(&mut self, adsr: &[f64], seconds: f64) -> f64 {
        let length = match self.stage {
            Stage::Attack => adsr[0].max(ATTACK),
            Stage::Decay => adsr[1],
            Stage::Release => adsr[3].max(DECLICK),
            Stage::Sustain | Stage::Done => 0.0,
        };
        self.done = if length > seconds { (self.done + seconds / length).min(1.0) } else { 1.0 };
        let ended = self.done > 1.0 - 1e-9;
        let fall = (1.0 - self.done).powi(3);
        let sustain = adsr[2];
        (self.level, self.stage) = match self.stage {
            Stage::Attack if ended => {
                self.done = 0.0;
                (1.0, Stage::Decay)
            }
            Stage::Attack => (self.done, Stage::Attack),
            Stage::Decay if !ended => (sustain + (1.0 - sustain) * fall, Stage::Decay),
            Stage::Decay | Stage::Sustain => (sustain, Stage::Sustain),
            Stage::Release if !ended => (self.from * fall, Stage::Release),
            Stage::Release | Stage::Done => (0.0, Stage::Done),
        };
        self.level
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Output {
    Low,
    Band,
    High,
    Notch,
}

/// Filtro de variables de estado de A. Simper, estéreo: no se descontrola aunque el corte salte.
#[derive(Clone, Copy, Default)]
pub(crate) struct Svf {
    /// Los dos valores que recuerda, cada uno con sus dos lados.
    z: [(f32, f32); 2],
}

/// Los números de un filtro, para los dos lados a la vez. `k`: lo contrario de la resonancia.
struct Svf4 {
    a: [F4; 3],
    /// Cuánto hay de la entrada, de la banda y de los graves en lo que sale.
    out: [F4; 3],
}

impl Svf4 {
    fn new(g: f32, k: f32, output: Output) -> Self {
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        let out = match output {
            Output::Low => [0.0, 0.0, 1.0],
            Output::Band => [0.0, k, 0.0],
            Output::High => [1.0, -k, -1.0],
            Output::Notch => [1.0, -k, 0.0],
        };
        Svf4 { a: [a1, a2, g * a2].map(F4::splat), out: out.map(F4::splat) }
    }

    #[inline(always)]
    fn step(&self, z: &mut [F4; 2], x: F4) -> F4 {
        let ([a1, a2, a3], [input, band, low], [z1, z2]) = (self.a, self.out, *z);
        let two = F4::splat(2.0);
        let v3 = x - z2;
        let v1 = a1 * z1 + a2 * v3;
        let v2 = z2 + a2 * z1 + a3 * v3;
        *z = [two * v1 - z1, two * v2 - z2];
        input * x + band * v1 + low * v2
    }
}

/// Pasa por `f` cada muestra, con sus dos lados juntos. Con el segundo vacío, solo el primero.
#[inline(always)]
fn both([l, r]: [&mut [f32]; 2], mut f: impl FnMut(F4) -> F4) {
    if r.is_empty() {
        return l.iter_mut().for_each(|l| *l = f(F4::pair(*l, 0.0)).sides().0);
    }
    for (l, r) in l.iter_mut().zip(r) {
        (*l, *r) = f(F4::pair(*l, *r)).sides();
    }
}

impl Svf {
    /// `k`: lo contrario de la resonancia. Con el segundo lado vacío, solo el primero.
    pub(crate) fn process(&mut self, sides: [&mut [f32]; 2], g: f32, k: f32, output: Output) {
        let (f, mut z) = (Svf4::new(g, k, output), self.start());
        both(sides, |x| f.step(&mut z, x));
        self.end(z);
    }

    /// Dos seguidos, uno detrás de otro: mientras acaba uno ya va el otro, y tardan lo que uno solo. `k`, el de cada uno.
    pub(crate) fn process_twice([first, second]: &mut [Svf; 2], sides: [&mut [f32]; 2], g: f32, k: [f32; 2], output: Output) {
        let [f0, f1] = k.map(|k| Svf4::new(g, k, output));
        let (mut z0, mut z1) = (first.start(), second.start());
        both(sides, |x| f1.step(&mut z1, f0.step(&mut z0, x)));
        first.end(z0);
        second.end(z1);
    }

    fn start(&self) -> [F4; 2] {
        self.z.map(|(l, r)| F4::pair(l, r))
    }

    fn end(&mut self, z: [F4; 2]) {
        // Los números diminutos hacen que el procesador vaya cien veces más lento.
        let clean = |z: f32| if z.abs() < 1e-15 { 0.0 } else { z };
        self.z = z.map(|z| z.sides()).map(|(l, r)| (clean(l), clean(r)));
    }
}

#[derive(Clone)]
struct Voice {
    active: bool,
    started: bool,
    id: f64,
    order: u64,
    start_frame: f64,
    /// Frames hasta soltarla y hasta cortarla.
    key_left: f64,
    cut_left: f64,
    released: bool,
    /// Lo que queda del fundido, de 1 a 0, si la están cortando.
    fade: Option<f64>,
    note: f64,
    gain: [f32; 2],
    envelope: Envelope,
    filter_envelope: Envelope,
    /// Semitonos desde los que se desliza, y cuánto lleva, de 0 a 1.
    glide: f64,
    glided: f64,
    age: f64,
    lfo: f64,
    phases: [[u32; MAX_UNISON]; OSCILLATORS],
    noise: u32,
    filters: [Svf; 2],
    /// Lo último que se calculó para la nota de cada oscilador y para el corte del filtro: casi nunca cambian.
    pitches: [(f64, f64); OSCILLATORS],
    corner: (f64, f32),
    /// Nivel al final del trozo anterior.
    level: f32,
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY,
            released: false, fade: None, note: 60.0, gain: [1.0; 2], envelope: Envelope::new(), filter_envelope: Envelope::new(),
            glide: 0.0, glided: 1.0, age: 0.0, lfo: 0.0, phases: [[0; MAX_UNISON]; OSCILLATORS], noise: 1,
            filters: Default::default(), pitches: [(f64::NAN, 0.0); OSCILLATORS], corner: (f64::NAN, 0.0), level: 0.0,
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

/// Por debajo de esto, quitar graves no quita nada.
const LOWEST: f64 = 10.5;

/// Lo que hay detrás de las voces, para todas juntas: saturación al doble de frecuencia, corte de graves y volumen.
#[derive(Clone, Default)]
struct Ending {
    halves: [[HalfBand; 2]; 2],
    shapers: [Shaper; 2],
    /// Lo continuo que añaden las formas asimétricas.
    offset: [f32; 2],
    cut: Svf,
    /// Lo que se aplicó al final del trozo anterior: empuje, cuánto se mezcla y volumen.
    now: Option<[f32; 3]>,
}

impl Ending {
    fn used(p: &[f64; PARAMS]) -> bool {
        p[DRIVE] > 0.0 || p[LOW_CUT] > LOWEST || p[OUTPUT] != 0.0
    }

    fn process(&mut self, p: &[f64; PARAMS], rate: f64, l: &mut [f32], r: &mut [f32]) {
        // Entra poco a poco: con el empuje a cero no toca nada.
        let to = [from_db(p[DRIVE]) as f32 / HEADROOM, (p[DRIVE] / 3.0).min(1.0) as f32, from_db(p[OUTPUT]) as f32];
        let from = self.now.replace(to).unwrap_or(to);
        let each = 1.0 / l.len() as f32;
        let kind = p[DRIVE_SHAPE] as usize;
        let slow = (10.0 * std::f64::consts::TAU / rate) as f32;
        for (side, x) in [&mut *l, &mut *r].into_iter().enumerate() {
            let [up, down] = &mut self.halves[side];
            for (i, x) in x.iter_mut().enumerate() {
                let [drive, mix, output] = std::array::from_fn(|k| from[k] + (to[k] - from[k]) * (i + 1) as f32 * each);
                if mix > 0.0 {
                    let wet = up.up(*x * drive).map(|x| self.shapers[side].shape(kind, x));
                    let wet = down.down(wet) * HEADROOM;
                    self.offset[side] += (wet - self.offset[side]) * slow;
                    *x += (wet - self.offset[side] - *x) * mix;
                }
                *x *= output;
            }
        }
        if p[LOW_CUT] > LOWEST {
            self.cut.process([l, r], (PI * p[LOW_CUT] / rate).tan() as f32, SQRT_2 as f32, Output::High);
        }
    }
}

/// Lo que es igual para todas las voces durante un trozo.
struct Shared<'a> {
    p: &'a [f64; PARAMS],
    tables: &'a Wavetables,
    rate: f64,
    tune: f64,
    unison: usize,
    /// Desafinado y sitio de cada voz del unísono.
    ratios: [f64; MAX_UNISON],
    places: [f64; MAX_UNISON],
}

/// Números al azar que se repiten igual en cada exportación.
pub(crate) fn next(seed: &mut u32) -> u32 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 17;
    *seed ^= *seed << 5;
    *seed
}

pub struct Synth {
    rate: f64,
    tables: Arc<Wavetables>,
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
    /// La última nota que empezó, para deslizarse desde ella.
    last: Option<f64>,
    seed: u32,
    ending: Ending,
    /// Primer frame del próximo bloque.
    now: f64,
}

impl Synth {
    pub fn new(rate: f64) -> Self {
        Synth {
            rate,
            tables: Wavetables::shared(rate),
            voices: vec![Voice::idle(); POLYPHONY + FADING_VOICES],
            params: [0.0; PARAMS],
            targets: [0.0; PARAMS],
            smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(),
            tune: 0.0,
            gains: [1.0; 2],
            target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32,
            polyphony: POLYPHONY,
            counter: 0,
            last: None,
            seed: 0x9e37_79b9,
            ending: Ending::default(),
            now: 0.0,
        }
    }

    pub fn active_voices(&self) -> usize {
        self.voices.iter().filter(|v| v.counts()).count()
    }

    /// Apaga las más antiguas hasta que queden esas voces.
    fn limit(&mut self, voices: usize) {
        for _ in voices..self.active_voices() {
            if let Some(oldest) = self.voices.iter_mut().filter(|v| v.counts()).min_by_key(|v| v.order) {
                oldest.kill();
            }
        }
    }

    fn silent(&self) -> bool {
        self.voices.iter().all(|v| !v.active)
    }

    fn smooth_params(&mut self) {
        for (i, (now, to)) in self.params.iter_mut().zip(self.targets).enumerate() {
            if is_smooth(i) && *now != to {
                *now += (to - *now) * self.smooth;
                if (to - *now).abs() <= to.abs() * 1e-5 + 1e-7 {
                    *now = to;
                }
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

impl Slides for Voice {
    fn held(&self) -> Option<(u64, f64, f64)> {
        (self.active && !self.released && self.fade.is_none()).then_some((self.order, self.start_frame, self.note))
    }
    fn shift(&mut self, semitones: f64) {
        self.note += semitones;
    }
}

impl Instrument for Synth {
    fn slide(&mut self, slide: &mut Slide, now: f64) {
        slide.advance(&mut self.voices, now);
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
        self.limit(self.polyphony - 1);
        // Hueco libre o, con la reserva llena, la voz que lleva más tiempo apagándose.
        let slot = self.voices.iter_mut().filter(|v| !v.counts()).min_by_key(|v| if v.active { v.order + 1 } else { 0 });
        let Some(v) = slot else { return };
        let seed = &mut self.seed;
        let spread = self.params[RANDOM];
        *v = Voice {
            active: true,
            id: n.id,
            order: self.counter,
            start_frame: (n.when * self.rate).round(),
            key_left: (n.key * self.rate).round(),
            note: n.note,
            gain: [1.0 - n.pan, 1.0 + n.pan].map(|g| (n.velocity * g.min(1.0)) as f32 * HEADROOM),
            phases: std::array::from_fn(|_| std::array::from_fn(|_| (next(seed) as f64 * spread) as u32)),
            noise: next(seed) | 1,
            ..Voice::idle()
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
            self.ending = Ending::default();
            return;
        }
        let mut at = frame;
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let end = at + l.len() as f64;
            self.smooth_params();
            for i in 0..self.voices.len() {
                let v = &self.voices[i];
                if v.active && !v.started && v.start_frame < end {
                    self.start(i);
                }
            }
            let p = &self.params;
            let unison = (p[VOICES] as usize).clamp(1, MAX_UNISON);
            // De -1 a 1 a lo largo del unísono.
            let side = |u: usize| if unison > 1 { 2.0 * u as f64 / (unison - 1) as f64 - 1.0 } else { 0.0 };
            let shared = Shared {
                p, tables: &self.tables, rate: self.rate, tune: self.tune, unison,
                ratios: std::array::from_fn(|u| exp2(side(u) * p[DETUNE] / 1200.0)),
                places: std::array::from_fn(|u| side(u) * p[SPREAD]),
            };
            for v in self.voices.iter_mut().filter(|v| v.active && v.started) {
                let from = (v.start_frame - at).max(0.0) as usize;
                render(v, &shared, &mut l[from..], &mut r[from..]);
            }
            if Ending::used(&self.params) {
                self.ending.process(&self.params, self.rate, l, r);
            }
            at = end;
        }
        for (out, (gain, target)) in [l, r].into_iter().zip(self.gains.iter_mut().zip(self.target_gains)) {
            apply_gain(out, gain, target, self.gain_step);
        }
    }
}

/// De -1 a 1, a lo largo de una vuelta.
pub(crate) fn lfo(shape: usize, turns: f64) -> f64 {
    match shape {
        0 => sine(turns),
        1 => 1.0 - 4.0 * ((turns + 0.25).fract() - 0.5).abs(),
        2 => 1.0 - 2.0 * turns,
        _ => if turns < 0.5 { 1.0 } else { -1.0 },
    }
}

/// Un trozo de una voz: de 1 a `CHUNK` muestras.
fn render(v: &mut Voice, s: &Shared, l: &mut [f32], r: &mut [f32]) {
    let n = l.len();
    let p = s.p;
    let frames = n as f64;
    let seconds = frames / s.rate;

    if v.cut_left <= 0.0 {
        v.kill();
    }
    if v.key_left <= 0.0 && !v.released {
        v.released = true;
        v.envelope.release();
        v.filter_envelope.release();
    }
    v.cut_left -= frames;
    v.key_left -= frames;
    let mut level = v.envelope.advance(&p[ENVELOPE..ENVELOPE + 4], seconds);
    let filter = v.filter_envelope.advance(&p[FILTER_ENVELOPE..FILTER_ENVELOPE + 4], seconds);
    if let Some(left) = &mut v.fade {
        *left = (*left - seconds / DECLICK).max(0.0);
        level *= *left * *left * (3.0 - 2.0 * *left);
    }

    let wave = match p[LFO_SHAPE] as usize {
        _ if p[LFO_PITCH] == 0.0 && p[LFO_CUTOFF] == 0.0 && p[LFO_LEVEL] == 0.0 => 0.0,
        shape => lfo(shape, v.lfo),
    };
    let entered = if p[LFO_FADE] > 0.0 { (v.age / p[LFO_FADE]).min(1.0) } else { 1.0 };
    let wobble = wave * entered;
    v.lfo = (v.lfo + p[LFO_RATE] * seconds).fract();
    let bend = if p[PITCH_AMOUNT] != 0.0 { p[PITCH_AMOUNT] * (1.0 - v.age / p[PITCH_TIME]).max(0.0).powi(3) } else { 0.0 };
    v.age += seconds;
    // Baja desde el nivel puesto, en vez de pasar por encima.
    level *= 1.0 - p[LFO_LEVEL] * 0.5 * (entered - wobble);

    if v.glided < 1.0 {
        v.glided = if p[GLIDE] > 0.0 { (v.glided + seconds / p[GLIDE]).min(1.0) } else { 1.0 };
    }
    let note = v.note + s.tune + v.glide * (1.0 - v.glided) + wobble * p[LFO_PITCH] + bend;

    let (mut wet_l, mut wet_r) = ([0.0; CHUNK], [0.0; CHUNK]);
    let (wet_l, wet_r) = (&mut wet_l[..n], &mut wet_r[..n]);
    let norm = 1.0 / (s.unison as f64).sqrt();
    for (o, phases) in v.phases.iter_mut().enumerate() {
        let p = &p[o * PER_OSCILLATOR..][..PER_OSCILLATOR];
        if p[LEVEL] < 1e-4 {
            continue;
        }
        let gains = |place: f64, level: f64| [1.0 - place, 1.0 + place].map(|g| (g.clamp(0.0, 1.0) * level) as f32);
        let shape = p[SHAPE] as usize;
        if shape > 3 {
            let [gl, gr] = gains(p[PAN], p[LEVEL]);
            for (l, r) in wet_l.iter_mut().zip(&mut *wet_r) {
                let x = next(&mut v.noise) as i32 as f32 * (1.0 / 2147483648.0);
                *l += x * gl;
                *r += x * gr;
            }
            continue;
        }
        let wave = match shape {
            0 => Wave::Sine,
            1 => Wave::Triangle,
            _ => Wave::Saw,
        };
        let key = note + p[COARSE] + p[FINE] / 100.0;
        let known = &mut v.pitches[o];
        if known.0 != key {
            *known = (key, hertz(key));
        }
        let pitch = known.1;
        for (u, at) in phases.iter_mut().enumerate().take(s.unison) {
            let freq = pitch * s.ratios[u];
            if freq >= s.rate * 0.5 {
                continue;
            }
            let step = (freq / s.rate * 4294967296.0) as u32;
            // Un pulso son dos sierras restadas, separadas lo que dura.
            let other = (shape == 3).then(|| phase(1.0 - p[WIDTH]));
            let gains = gains(p[PAN] + s.places[u], p[LEVEL] * norm);
            *at = oscillate(s.tables.get(wave, freq), *at, step, other, gains, wet_l, wet_r);
        }
    }

    let kind = p[FILTER] as usize;
    if kind > 0 {
        let octaves = filter * p[FILTER_AMOUNT] + wobble * p[LFO_CUTOFF] + (note - 60.0) / 12.0 * p[TRACKING];
        let freq = if octaves == 0.0 { p[CUTOFF] } else { p[CUTOFF] * exp2(octaves) }.clamp(16.0, s.rate * 0.45);
        if v.corner.0 != freq {
            v.corner = (freq, (PI * freq / s.rate).tan() as f32);
        }
        let g = v.corner.1;
        let output = match kind {
            1 | 2 => Output::Low,
            3 => Output::Band,
            _ => Output::High,
        };
        // De no realzar nada a un pico de unos 25 dB. Con dos filtros, solo realza el primero.
        let flat = if kind == 2 { 0.7654 } else { SQRT_2 };
        let k = flat * damping(p[RESONANCE]);
        if kind == 2 {
            Svf::process_twice(&mut v.filters, [wet_l, wet_r], g, [k as f32, 1.8478], output);
        } else {
            v.filters[0].process([wet_l, wet_r], g, k as f32, output);
        }
    }

    let level = level as f32;
    let step = (level - v.level) / n as f32;
    for ((out, wet), gain) in [l, r].into_iter().zip([wet_l, wet_r]).zip(v.gain) {
        for (i, (out, wet)) in out.iter_mut().zip(wet).enumerate() {
            *out += *wet * (v.level + step * (i + 1) as f32) * gain;
        }
    }
    v.level = level;
    if level == 0.0 && (v.envelope.stage == Stage::Done || v.fade == Some(0.0)) {
        v.active = false;
    }
}

/// Bucle caliente. Devuelve la fase en la que se queda.
#[inline(never)]
fn oscillate(
    table: Table, mut at: u32, step: u32, other: Option<u32>, [gl, gr]: [f32; 2], l: &mut [f32], r: &mut [f32],
) -> u32 {
    if l.len() == CHUNK && r.len() == CHUNK {
        let (four, gl, gr) = (U4::splat(step.wrapping_mul(4)), F4::splat(gl), F4::splat(gr));
        let mut phases = U4::from(at, step);
        for (l, r) in l.as_chunks_mut::<4>().0.iter_mut().zip(r.as_chunks_mut::<4>().0) {
            let mut x = table.read4(phases);
            if let Some(offset) = other {
                x = x - table.read4(phases.add(U4::splat(offset)));
            }
            (F4::load(l) + x * gl).store(l);
            (F4::load(r) + x * gr).store(r);
            phases = phases.add(four);
        }
        return at.wrapping_add(step.wrapping_mul(CHUNK as u32));
    }
    if let Some(offset) = other {
        for (l, r) in l.iter_mut().zip(r) {
            let x = table.read(at) - table.read(at.wrapping_add(offset));
            *l += x * gl;
            *r += x * gr;
            at = at.wrapping_add(step);
        }
    } else {
        for (l, r) in l.iter_mut().zip(r) {
            let x = table.read(at);
            *l += x * gl;
            *r += x * gr;
            at = at.wrapping_add(step);
        }
    }
    at
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const SR: f64 = 48000.0;

    /// Un seno a tope, sin filtro y con la envolvente abierta.
    fn synth(changes: &[(usize, f64)]) -> Synth {
        let mut s = Synth::new(SR);
        let base = [(LEVEL, 1.0), (VOICES, 1.0), (CUTOFF, 1000.0), (ENVELOPE + 2, 1.0), (FILTER_ENVELOPE + 2, 1.0),
            (LFO_RATE, 5.0), (WIDTH, 0.5)];
        for &(i, x) in base.iter().chain(changes) {
            s.set_param(i, x);
        }
        s
    }

    fn note(note: f64) -> SynthNote {
        SynthNote { id: note, when: 0.0, key: f64::INFINITY, note, velocity: 1.0, pan: 0.0, say: 0.0 }
    }

    fn run_blocks(s: &mut Synth, from: usize, frames: usize, block: usize) -> [Vec<f32>; 2] {
        let mut out = [vec![0.0; frames], vec![0.0; frames]];
        let [l, r] = &mut out;
        for (b, (l, r)) in l.chunks_mut(block).zip(r.chunks_mut(block)).enumerate() {
            s.process(l, r, (from + b * block) as f64);
        }
        out
    }

    fn run(s: &mut Synth, from: usize, frames: usize) -> Vec<f32> {
        let [l, _] = run_blocks(s, from, frames, 128);
        l
    }

    /// Amplitud de una frecuencia.
    fn tone(x: &[f32], freq: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        let n = x.len() as f64;
        for (i, &x) in x.iter().enumerate() {
            // Ventana de Blackman: lo que hay al lado no ensucia la medida.
            let w = TAU * i as f64 / n;
            let window = 0.42 - 0.5 * w.cos() + 0.08 * (2.0 * w).cos();
            let (sin, cos) = (TAU * freq * i as f64 / SR).sin_cos();
            re += x as f64 * cos * window;
            im += x as f64 * sin * window;
        }
        2.0 / 0.42 * re.hypot(im) / n
    }

    fn peak(x: &[f32]) -> f32 {
        x.iter().fold(0.0, |m, x| m.max(x.abs()))
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|x| x * x).sum::<f32>() / x.len() as f32).sqrt()
    }

    fn max_step(x: &[f32]) -> f32 {
        x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
    }

    #[test]
    fn plays_in_tune() {
        let full = HEADROOM as f64;
        let mut s = synth(&[]);
        s.note_on(&note(69.0));
        assert!((tone(&run(&mut s, 0, 24000)[4800..], 440.0) - full).abs() < 2e-3);
        s.set_tune(12.0);
        assert!((tone(&run(&mut s, 24000, 24000)[4800..], 880.0) - full).abs() < 2e-3);
        let mut s = synth(&[(COARSE, -12.0), (FINE, 50.0)]);
        s.note_on(&note(69.0));
        let want = 220.0 * 2f64.powf(0.5 / 12.0);
        assert!((tone(&run(&mut s, 0, 48000)[4800..], want) - full).abs() < 2e-3);
    }

    #[test]
    fn the_pitch_falls_to_the_note() {
        let mut s = synth(&[(PITCH_AMOUNT, 24.0), (PITCH_TIME, 0.2)]);
        s.note_on(&note(57.0));
        let x = run(&mut s, 0, 24000);
        let turns = |x: &[f32]| x.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count() as f64 / (x.len() as f64 / SR);
        assert!(turns(&x[..1200]) > 650.0, "{}", turns(&x[..1200]));
        assert!((turns(&x[10000..]) - 220.0).abs() < 4.0, "{}", turns(&x[10000..]));
    }

    #[test]
    fn drive_adds_harmonics_at_the_same_level_and_without_aliasing() {
        let play = |changes: &[(usize, f64)], key: f64| {
            let mut s = synth(changes);
            s.note_on(&note(key));
            run(&mut s, 0, 48000)
        };
        let clean = play(&[], 57.0);
        for shape in 0..4 {
            let x = play(&[(DRIVE, 24.0), (DRIVE_SHAPE, shape as f64)], 57.0);
            assert!(tone(&x[4800..], 660.0) > 20.0 * tone(&clean[4800..], 660.0).max(1e-3), "forma {shape}");
            assert!((0.7..1.6).contains(&(rms(&x[4800..]) / rms(&clean[4800..]))), "forma {shape}: {}", rms(&x[4800..]) / rms(&clean[4800..]));
        }
        // Una nota de 5 kHz: su armónico 9 se doblaría en 3 kHz.
        let high = 69.0 + 12.0 * (5000f64 / 440.0).log2();
        let x = play(&[(DRIVE, 18.0)], high);
        assert!(20.0 * (tone(&x[4800..], 3000.0) / tone(&x[4800..], 5000.0)).log10() < -50.0);
        // Moverlo no da saltos.
        let mut s = synth(&[]);
        s.note_on(&note(57.0));
        run(&mut s, 0, 4096);
        s.set_param(DRIVE, 12.0);
        assert!(max_step(&run(&mut s, 4096, 9600)) < 4.0 * max_step(&clean));
    }

    #[test]
    fn the_low_cut_and_the_output_do_what_they_say() {
        let level = |changes: &[(usize, f64)]| {
            let mut s = synth(changes);
            s.note_on(&note(45.0));
            tone(&run(&mut s, 0, 24000)[4800..], 110.0)
        };
        let clean = level(&[]);
        assert!((level(&[(OUTPUT, -6.0)]) / clean - 0.501).abs() < 0.01);
        assert!((level(&[(LOW_CUT, 440.0)]) / clean - 1.0 / 16.0).abs() < 0.01);
    }

    #[test]
    fn starts_on_its_frame_and_ends_with_its_key() {
        let mut s = synth(&[(SHAPE, 2.0)]);
        s.note_on(&SynthNote { when: 1000.0 / SR, key: 0.1, ..note(60.0) });
        let x = run(&mut s, 0, 9600);
        assert!(x[..1000].iter().all(|&x| x == 0.0) && x[1001] != 0.0);
        assert!(peak(&x[5000..5800]) > 0.3);
        assert!(x[5800 + 32 + 480..].iter().all(|&x| x == 0.0));
        assert_eq!(s.active_voices(), 0);
    }

    #[test]
    fn high_saws_and_pulses_do_not_alias() {
        for shape in [2.0, 3.0] {
            let mut s = synth(&[(SHAPE, shape), (WIDTH, 0.3)]);
            s.note_on(&note(100.3));
            let f = 440.0 * 2f64.powf(31.3 / 12.0);
            let x = run(&mut s, 0, 48000);
            let main = tone(&x[4800..], f);
            for k in 10..80 {
                // Donde caerían los armónicos que se doblan.
                let folded = (k as f64 * f).rem_euclid(SR);
                let folded = folded.min(SR - folded);
                let near = (folded / f - (folded / f).round()).abs() * f;
                if folded < 17000.0 && near > 20.0 {
                    let db = 20.0 * (tone(&x[4800..], folded) / main).log10();
                    assert!(db < -60.0, "forma {shape}, armónico {k}: {db:.0} dB");
                }
            }
        }
    }

    #[test]
    fn releases_steals_and_cuts_without_clicks() {
        let start = |frames| {
            let mut s = synth(&[]);
            s.note_on(&note(48.0));
            let x = run(&mut s, 0, frames);
            (s, max_step(&x))
        };
        let (_, quiet) = start(9600);
        let cases: [fn(&mut Synth); 3] = [|s| s.note_off(48.0, 0.0), |s| s.cut(0.0), |s| s.stop_all()];
        for act in cases {
            let (mut s, _) = start(4096);
            act(&mut s);
            let x = run(&mut s, 4096, 4096);
            assert!(max_step(&x) < quiet * 1.6, "{} > {quiet}", max_step(&x));
            assert!(x[1000..].iter().all(|&x| x == 0.0));
        }
        let mut s = synth(&[]);
        for i in 0..100 {
            s.note_on(&SynthNote { id: i as f64, ..note(48.0) });
        }
        run(&mut s, 0, 1024);
        assert_eq!(s.active_voices(), POLYPHONY);
    }

    #[test]
    fn envelope_follows_its_times_and_can_change_midway() {
        let mut e = Envelope::new();
        let adsr = [0.1, 0.2, 0.5, 0.1];
        let mut levels: Vec<f64> = (0..100).map(|_| e.advance(&adsr, 0.005)).collect();
        assert!((levels[9] - 0.5).abs() < 0.01 && (levels[19] - 1.0).abs() < 0.01 && (levels[70] - 0.5).abs() < 1e-9);
        assert!(levels[30] < 0.75, "cae deprisa al principio: {}", levels[30]);
        e.release();
        levels = (0..30).map(|_| e.advance(&adsr, 0.005)).collect();
        assert!(levels[9] < 0.1 && levels[21] == 0.0 && e.stage == Stage::Done);

        let mut e = Envelope::new();
        let before = e.advance(&adsr, 0.05);
        // Con un ataque diez veces más largo, sigue desde donde iba.
        assert!((e.advance(&[1.0, 0.2, 0.5, 0.1], 0.001) - before).abs() < 0.01);
    }

    #[test]
    fn filters_take_away_what_they_say() {
        let level = |kind: f64, freq: f64, changes: &[(usize, f64)]| {
            let mut s = synth(&[(FILTER, kind)]);
            changes.iter().for_each(|&(i, x)| s.set_param(i, x));
            s.note_on(&note(69.0 + 12.0 * (freq / 440.0).log2()));
            20.0 * (rms(&run(&mut s, 0, 24000)[12000..]) * 2f32.sqrt() / HEADROOM).log10()
        };
        let near = |got: f32, want: f32, margin: f32| assert!((got - want).abs() < margin, "{got} en vez de {want}");
        near(level(1.0, 100.0, &[]), 0.0, 0.2);
        near(level(1.0, 4000.0, &[]), -24.0, 2.0);
        near(level(2.0, 4000.0, &[]), -48.0, 3.0);
        near(level(4.0, 8000.0, &[]), 0.0, 0.2);
        near(level(4.0, 250.0, &[]), -24.0, 2.0);
        near(level(3.0, 1000.0, &[]), 0.0, 0.2);
        near(level(3.0, 100.0, &[]), -17.0, 2.0);
        near(level(1.0, 1000.0, &[(RESONANCE, 1.0)]), 25.0, 2.0);
        // La envolvente y el teclado mueven el corte.
        near(level(1.0, 1000.0, &[(FILTER_AMOUNT, 4.0)]), 0.0, 0.2);
        near(level(1.0, 261.63 * 4.0, &[(TRACKING, 1.0)]), 0.0, 0.5);
    }

    #[test]
    fn mono_cuts_the_last_note_and_glides_from_it() {
        let mut s = synth(&[(MONO, 1.0), (GLIDE, 0.5)]);
        s.note_on(&note(57.0));
        run(&mut s, 0, 12800);
        s.note_on(&SynthNote { when: 12800.0 / SR, ..note(69.0) });
        let x = run(&mut s, 12800, 48000);
        assert_eq!(s.active_voices(), 1);
        assert!(tone(&x[480..2880], 440.0) < 0.1 && tone(&x[30000..], 440.0) > 0.39);
        // A mitad de camino, a media octava.
        assert!(tone(&x[11520..12480], 311.1) > 0.35);
    }

    #[test]
    fn unison_opens_in_stereo_and_keeps_its_level() {
        let play = |changes: &[(usize, f64)]| {
            let mut s = synth(&[(SHAPE, 2.0), (RANDOM, 1.0)]);
            changes.iter().for_each(|&(i, x)| s.set_param(i, x));
            s.note_on(&note(57.0));
            run_blocks(&mut s, 0, 96000, 128)
        };
        let [one, right] = play(&[]);
        assert_eq!(one, right);
        let wide = play(&[(VOICES, 7.0), (DETUNE, 20.0), (SPREAD, 1.0)]);
        assert_ne!(wide[0], wide[1]);
        let ratio = rms(&wide[0]) / rms(&one);
        assert!((0.6..1.2).contains(&ratio), "{ratio}");
    }

    #[test]
    fn the_lfo_moves_pitch_and_level() {
        let mut s = synth(&[(LFO_LEVEL, 1.0), (LFO_RATE, 2.0), (LFO_SHAPE, 3.0)]);
        s.note_on(&note(69.0));
        let x = run(&mut s, 0, 24000);
        assert!(peak(&x[2000..11000]) > 0.39 && peak(&x[13000..23000]) < 1e-3);
        let mut s = synth(&[(LFO_PITCH, 1.0), (LFO_RATE, 2.0), (LFO_SHAPE, 3.0)]);
        s.note_on(&note(69.0));
        let x = run(&mut s, 0, 24000);
        assert!(tone(&x[..12000], 466.16) > 0.35 && tone(&x[12000..], 415.3) > 0.35);
    }

    #[test]
    fn block_size_does_not_matter() {
        let play = |block| {
            let mut s = synth(&[(SHAPE, 3.0), (FILTER, 2.0), (FILTER_AMOUNT, 3.0), (FILTER_ENVELOPE + 1, 0.2)]);
            s.note_on(&SynthNote { when: 0.01, key: 0.1, ..note(50.0) });
            run_blocks(&mut s, 0, 12288, block)
        };
        assert_eq!(play(128), play(1024));
    }

    #[test]
    fn turning_a_knob_does_not_click() {
        let mut s = synth(&[(FILTER, 1.0), (CUTOFF, 18000.0)]);
        s.note_on(&note(48.0));
        let quiet = max_step(&run(&mut s, 0, 9600));
        s.set_param(LEVEL, 0.3);
        s.set_param(PAN, 0.5);
        s.set_param(CUTOFF, 2000.0);
        let step = max_step(&run(&mut s, 9600, 9600));
        assert!(step < quiet * 1.3, "{step} > {quiet}");
    }

    /// Cualquier combinación, por rara que sea, da un sonido acotado y acaba callando.
    #[test]
    fn extremes_stay_finite() {
        let most: [f64; PARAMS] = std::array::from_fn(|i| match i {
            i if i < VOICES => [4.0, 1.0, 36.0, 100.0, 1.0, 0.95][i % PER_OSCILLATOR],
            VOICES => 8.0,
            DETUNE => 100.0,
            FILTER => 4.0,
            CUTOFF => 20000.0,
            FILTER_AMOUNT => 8.0,
            LFO_SHAPE => 3.0,
            LFO_RATE => 30.0,
            LFO_PITCH => 24.0,
            LFO_CUTOFF => 4.0,
            _ => 1.0,
        });
        let mut seed = 7;
        for round in 0..60 {
            let mut s = Synth::new(SR);
            for (i, most) in most.iter().enumerate() {
                let x = next(&mut seed) as f64 / u32::MAX as f64 * most;
                let listed = i < VOICES && i % PER_OSCILLATOR == SHAPE || [FILTER, VOICES, MONO, LFO_SHAPE].contains(&i);
                s.set_param(i, if listed { x.round() } else if i == CUTOFF { x.max(20.0) } else { x });
            }
            for n in [0.0, 30.0, 60.0, 90.0, 127.0] {
                s.note_on(&SynthNote { key: 0.1, ..note(n) });
            }
            let x = run(&mut s, 0, 12000);
            assert!(x.iter().all(|x| x.is_finite() && x.abs() < 100.0), "vuelta {round}: {}", peak(&x));
            run(&mut s, 12000, 60000);
            assert_eq!(s.active_voices(), 0);
        }
    }

    /// El bloque más lento manda: si uno no llega a tiempo, se oye. `-- --ignored synth_worst --nocapture`
    #[test]
    #[ignore]
    fn synth_worst() {
        let mut best = vec![f64::INFINITY; 750];
        for _ in 0..20 {
            let mut s = synth(&[(SHAPE, 2.0), (LEVEL, 0.7), (PER_OSCILLATOR + SHAPE, 2.0), (PER_OSCILLATOR + LEVEL, 0.4),
                (PER_OSCILLATOR + COARSE, 12.0), (VOICES, 7.0), (DETUNE, 22.0), (SPREAD, 0.9), (RANDOM, 1.0), (FILTER, 1.0),
                (CUTOFF, 12000.0), (ENVELOPE + 3, 0.35)]);
            for (at, key) in [(0.0, 0.21), (0.21, 0.1), (0.42, 0.1), (0.63, 0.1), (0.84, 0.1), (0.95, 0.21), (1.07, 0.1), (1.28, 0.1), (1.5, 0.1)] {
                s.note_on(&SynthNote { when: at, key, ..note(60.0) });
            }
            let (mut l, mut r) = ([0.0; 128], [0.0; 128]);
            for (b, best) in best.iter_mut().enumerate() {
                let start = std::time::Instant::now();
                s.process(&mut l, &mut r, (b * 128) as f64);
                *best = best.min(start.elapsed().as_secs_f64() * 1e6);
            }
        }
        let mean = best.iter().sum::<f64>() / best.len() as f64;
        println!("media {mean:.1} µs, peor {:.1} µs", best.iter().copied().fold(0.0, f64::max));
    }

    /// `cargo test --release -p dsp -- --ignored synth_speed --nocapture`
    #[test]
    #[ignore]
    fn synth_speed() {
        for (name, unison, oscillators) in [("1 oscilador", 1.0, 1), ("3 osciladores", 1.0, 3), ("3 osciladores x 7", 7.0, 3)] {
            let mut s = synth(&[(VOICES, unison), (DETUNE, 20.0), (FILTER, 2.0)]);
            for o in 0..oscillators {
                s.set_param(o * PER_OSCILLATOR + SHAPE, 2.0);
                s.set_param(o * PER_OSCILLATOR + LEVEL, 0.5);
            }
            for i in 0..16 {
                s.note_on(&note(40.0 + i as f64 * 2.0));
            }
            let start = std::time::Instant::now();
            run(&mut s, 0, 48000 * 5);
            println!("{name}, 16 notas: {:.2} % de CPU", start.elapsed().as_secs_f64() / 5.0 * 100.0);
        }
        let start = std::time::Instant::now();
        Wavetables::shared(SR);
        println!("tablas: {:.2} ms", start.elapsed().as_secs_f64() * 1000.0);
    }

    #[test]
    fn the_polyphony_can_be_limited_and_freed() {
        let mut s = synth(&[]);
        s.set_polyphony(2);
        (0..4).for_each(|_| s.note_on(&note(48.0)));
        run(&mut s, 0, 4096);
        assert_eq!(s.active_voices(), 2);
        s.set_polyphony(1);
        run(&mut s, 4096, 4096);
        assert_eq!(s.active_voices(), 1);
        s.set_polyphony(0);
        (0..4).for_each(|_| s.note_on(&note(48.0)));
        assert_eq!(s.active_voices(), 5);
    }
}
