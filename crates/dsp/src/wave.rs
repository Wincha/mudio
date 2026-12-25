//! Sintetizador de tablas de ondas: dos osciladores con unísono y deformación, grave, ruido, dos filtros, tres
//! envolventes, cuatro LFO que se dibujan y una matriz que lleva cualquiera de ellos a cualquier mando.

use crate::instrument::{Instrument, SynthNote};
use crate::slide::{Slide, Slides};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::simd::{F4, U4};
use crate::synth::{next, Envelope, Output, Stage, Svf, DECLICK};
use crate::wavetable::{phase, Frames, Scratch, Table, Wave, Wavetables};
use crate::math::{damping, exp2, hertz};
use std::f64::consts::{LN_2, PI, SQRT_2};
use std::sync::Arc;

const OSCILLATORS: usize = 2;
// Parámetros de cada oscilador. El orden de todos tiene que coincidir con `core/wave.ts`. El 0, la tabla, es cosa suya:
// aquí llega ya hecha.
const LEVEL: usize = 1;
const POSITION: usize = 2;
const COARSE: usize = 3;
const FINE: usize = 4;
const PAN: usize = 5;
const WARP: usize = 6;
const WARP_AMOUNT: usize = 7;
const VOICES: usize = 8;
const DETUNE: usize = 9;
const SPREAD: usize = 10;
const BLEND: usize = 11;
const PHASE: usize = 12;
const RANDOM: usize = 13;
const ROUTE: usize = 14;
const PER_OSCILLATOR: usize = 15;
// Y detrás, los demás.
const SUB_LEVEL: usize = 30;
const SUB_SHAPE: usize = 31;
const SUB_COARSE: usize = 32;
const SUB_ROUTE: usize = 33;
const NOISE_LEVEL: usize = 34;
const NOISE_TONE: usize = 35;
const NOISE_PAN: usize = 36;
const NOISE_ROUTE: usize = 37;
/// Tipo, corte, resonancia, empuje, mezcla y seguir teclas, de cada filtro.
const FILTER: usize = 38;
const PER_FILTER: usize = 6;
const SERIES: usize = 50;
/// Ataque, caída, sostén y soltar, de cada envolvente. La primera es la del volumen.
const ENVELOPE: usize = 51;
const ENVELOPES: usize = 3;
/// Velocidad, compás, modo, entrada y puntos, de cada LFO.
const LFO: usize = 63;
const PER_LFO: usize = 5;
const LFOS: usize = 4;
const MACRO: usize = 83;
const MONO: usize = 87;
const GLIDE: usize = 88;
const OUTPUT: usize = 89;
const PITCH: usize = 90;
/// Fuente, destino, cantidad y si va a los dos lados, de cada fila.
const MATRIX: usize = 91;
const PER_ROW: usize = 4;
const ROWS: usize = 16;
/// Dónde está cada punto de un LFO, a qué altura, y la curva hasta el siguiente.
const SHAPES: usize = 155;
const PER_POINT: usize = 3;
const POINTS: usize = 12;
pub const PARAMS: usize = 299;

/// Lo que se puede mover desde la matriz, en el orden de `TARGETS` de `core/wave.ts`: parámetro, recorrido, y si va por
/// proporciones. El 0 es ninguno.
const TARGETS: [(usize, f64, f64, bool); 35] = [
    (1, 0.0, 1.0, false), (2, 0.0, 1.0, false), (3, -36.0, 36.0, false), (4, -100.0, 100.0, false), (5, -1.0, 1.0, false),
    (7, 0.0, 1.0, false), (9, 0.0, 100.0, false), (10, 0.0, 1.0, false), (11, 0.0, 1.0, false),
    (16, 0.0, 1.0, false), (17, 0.0, 1.0, false), (18, -36.0, 36.0, false), (19, -100.0, 100.0, false), (20, -1.0, 1.0, false),
    (22, 0.0, 1.0, false), (24, 0.0, 100.0, false), (25, 0.0, 1.0, false), (26, 0.0, 1.0, false),
    (30, 0.0, 1.0, false), (34, 0.0, 1.0, false), (35, 0.0, 1.0, false), (36, -1.0, 1.0, false),
    (39, 20.0, 20000.0, true), (40, 0.0, 1.0, false), (41, 0.0, 1.0, false), (42, 0.0, 1.0, false),
    (45, 20.0, 20000.0, true), (46, 0.0, 1.0, false), (47, 0.0, 1.0, false), (48, 0.0, 1.0, false),
    (63, 0.05, 30.0, true), (68, 0.05, 30.0, true), (73, 0.05, 30.0, true), (78, 0.05, 30.0, true),
    (90, -12.0, 12.0, false),
];
// De dónde sale cada fila, en el orden de `MOD_SOURCES`. El 0 es ninguno.
const FROM_LFO: usize = 1 + ENVELOPES;
const FROM_MACRO: usize = FROM_LFO + LFOS;
const FROM_VELOCITY: usize = FROM_MACRO + 4;
const FROM_NOTE: usize = FROM_VELOCITY + 1;
const FROM_RANDOM: usize = FROM_NOTE + 1;
const SOURCES: usize = FROM_RANDOM + 1;

/// Pasos que dura una vuelta, según el compás elegido. El 0 es la velocidad del mando.
const BEATS: [f64; 14] = [0.0, 64.0, 32.0, 16.0, 8.0, 4.0, 2.0, 1.0, 0.5, 6.0, 3.0, 8.0 / 3.0, 4.0 / 3.0, 2.0 / 3.0];

/// Los que no se suavizan: listas, cuentas, tiempos y lo que solo se mira al empezar una nota.
const fn is_smooth(param: usize) -> bool {
    if param < SUB_LEVEL {
        return !matches!(param % PER_OSCILLATOR, 0 | WARP | VOICES | PHASE | RANDOM | ROUTE);
    }
    if param >= FILTER && param < SERIES {
        return (param - FILTER) % PER_FILTER != 0;
    }
    if param >= ENVELOPE && param < LFO {
        return (param - ENVELOPE) % 4 == 2;
    }
    if param >= MATRIX && param < SHAPES {
        return (param - MATRIX) % PER_ROW == 2;
    }
    param >= MACRO && param < MONO || matches!(param, SUB_LEVEL | SUB_COARSE | NOISE_LEVEL | NOISE_TONE | NOISE_PAN | OUTPUT | PITCH)
}

const MAX_UNISON: usize = 16;
const POLYPHONY: usize = 32;
/// Voces extra donde terminan de apagarse las robadas.
const FADING_VOICES: usize = 8;
/// Muestras entre una puesta al día de todo lo que se mueve y la siguiente.
const CHUNK: usize = 16;
/// Con la onda deformada se va al doble, para que lo que se dobla quede fuera.
const OVER: usize = 2;
const WIDE: usize = CHUNK * OVER;
const HEADROOM: f32 = 0.4;
/// Por encima de aquí no se oye: ver `wavetable.rs`.
const AUDIBLE: f64 = 18000.0;

/// Filtro que quita la mitad de arriba antes de quedarse con una muestra de cada dos. La mitad de sus valores son cero.
const TAPS: usize = 31;

fn halfband() -> [f32; TAPS] {
    let mut taps = std::array::from_fn(|i| {
        let t = i as f64 - 15.0;
        let sinc = if t == 0.0 { 0.5 } else { (PI * t / 2.0).sin() / (PI * t) };
        let w = 2.0 * PI * (i as f64 + 1.0) / (TAPS as f64 + 1.0);
        sinc * (0.42 - 0.5 * w.cos() + 0.08 * (2.0 * w).cos())
    });
    let sum: f64 = taps.iter().sum();
    taps.iter_mut().for_each(|t| *t /= sum);
    taps.map(|t| t as f32)
}

/// De las `2 * n` muestras de `x` deja `n` al principio.
fn halve(x: &mut [f32; WIDE], n: usize, past: &mut [f32; TAPS - 1], taps: &[f32; TAPS]) {
    let mut line = [0.0; TAPS - 1 + WIDE];
    line[..TAPS - 1].copy_from_slice(past);
    line[TAPS - 1..][..n * OVER].copy_from_slice(&x[..n * OVER]);
    for (i, out) in x.iter_mut().enumerate().take(n) {
        let from: &[f32; TAPS] = line[i * OVER..][..TAPS].try_into().unwrap();
        *out = taps[15] * from[15];
        for k in (0..15).step_by(2) {
            *out += taps[k] * (from[k] + from[TAPS - 1 - k]);
        }
    }
    past.copy_from_slice(&line[n * OVER..][..TAPS - 1]);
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
    velocity: f64,
    /// Un número al azar, de 0 a 1, que no cambia en toda la nota.
    chance: f64,
    gain: [f32; 2],
    envelopes: [Envelope; ENVELOPES],
    /// Semitonos desde los que se desliza, y cuánto lleva, de 0 a 1.
    glide: f64,
    glided: f64,
    age: f64,
    lfos: [f64; LFOS],
    /// Lo que vale cada fuente de la matriz, y cuánto ha entrado cada LFO.
    sources: [f64; SOURCES],
    entered: [f64; LFOS],
    /// Lo que se mueve cada LFO por la matriz: se usa un trozo después.
    speeds: [f64; LFOS],
    phases: [[u32; MAX_UNISON]; OSCILLATORS],
    sub: u32,
    noise: u32,
    /// Lo último que dejó pasar el tono del ruido.
    hiss: f32,
    /// Por qué onda de la tabla iba cada oscilador.
    positions: [f64; OSCILLATORS],
    past: [[[f32; TAPS - 1]; 2]; OSCILLATORS],
    filters: [[Svf; 2]; 2],
    /// Lo último que se calculó para cada nota y cada corte: casi nunca cambian.
    pitches: [(f64, f64); OSCILLATORS + 1],
    corners: [(f64, f32); 2],
    /// Nivel al final del trozo anterior.
    level: f32,
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY,
            released: false, fade: None, note: 60.0, velocity: 1.0, chance: 0.0, gain: [1.0; 2],
            envelopes: [Envelope::new(); ENVELOPES], glide: 0.0, glided: 1.0, age: 0.0, lfos: [0.0; LFOS],
            sources: [0.0; SOURCES], entered: [0.0; LFOS], speeds: [f64::NAN; LFOS], phases: [[0; MAX_UNISON]; OSCILLATORS],
            sub: 0, noise: 1, hiss: 0.0, positions: [f64::NAN; OSCILLATORS], past: [[[0.0; TAPS - 1]; 2]; OSCILLATORS],
            filters: Default::default(), pitches: [(f64::NAN, 0.0); OSCILLATORS + 1], corners: [(f64::NAN, 0.0); 2], level: 0.0,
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

/// Una fila de la matriz que hace algo.
#[derive(Clone, Copy, Default)]
struct Row {
    source: usize,
    target: usize,
    amount: f64,
    both: bool,
}

/// Lo que es igual para todas las voces durante un trozo.
struct Shared<'a> {
    /// Sin la matriz ni los puntos.
    p: &'a [f64; MATRIX],
    points: &'a [f64],
    rows: &'a [Row],
    /// Los LFO que usa alguna fila.
    used: [bool; LFOS],
    tables: &'a [Frames; OSCILLATORS],
    waves: &'a Wavetables,
    taps: &'a [f32; TAPS],
    octaves: &'a [f64; TARGETS.len()],
    rate: f64,
    tune: f64,
    step_seconds: f64,
}

pub struct WaveSynth {
    rate: f64,
    waves: Arc<Wavetables>,
    /// Las que suenan, y las que se están preparando.
    tables: [Frames; OSCILLATORS],
    coming: [Frames; OSCILLATORS],
    scratch: Scratch,
    taps: [f32; TAPS],
    /// Lo que recorre cada sitio de la matriz, si va por proporciones.
    octaves: [f64; TARGETS.len()],
    voices: Vec<Voice>,
    /// Valor actual y de destino.
    params: [f64; PARAMS],
    targets: [f64; PARAMS],
    /// Alguno no ha llegado a su destino.
    moving: bool,
    smooth: f64,
    tune: f64,
    step_seconds: f64,
    gains: [f32; 2],
    target_gains: [f32; 2],
    gain_step: f32,
    polyphony: usize,
    counter: u64,
    /// La última nota que empezó, para deslizarse desde ella.
    last: Option<f64>,
    seed: u32,
    /// Primer frame del próximo bloque.
    now: f64,
}

impl WaveSynth {
    pub fn new(rate: f64) -> Self {
        WaveSynth {
            rate,
            waves: Wavetables::shared(rate),
            tables: Default::default(),
            coming: Default::default(),
            scratch: Scratch::default(),
            taps: halfband(),
            octaves: TARGETS.map(|(_, min, max, proportional)| if proportional { (max / min).log2() } else { 0.0 }),
            voices: vec![Voice::idle(); POLYPHONY + FADING_VOICES],
            params: [0.0; PARAMS],
            targets: [0.0; PARAMS],
            moving: false,
            smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(),
            tune: 0.0,
            step_seconds: 15.0 / 130.0,
            gains: [1.0; 2],
            target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32,
            polyphony: POLYPHONY,
            counter: 0,
            last: None,
            seed: 0x9e37_79b9,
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
        if !self.moving {
            return;
        }
        self.moving = false;
        for (i, (now, to)) in self.params.iter_mut().zip(self.targets).enumerate().take(SHAPES) {
            if is_smooth(i) && *now != to {
                *now += (to - *now) * self.smooth;
                if (to - *now).abs() <= to.abs() * 1e-5 + 1e-7 {
                    *now = to;
                } else {
                    self.moving = true;
                }
            }
        }
    }

    /// Prepara un poco más la tabla que esté llegando, o toda si ya hace falta. Solo una por bloque.
    fn prepare(&mut self, now: bool) {
        for (table, coming) in self.tables.iter_mut().zip(&mut self.coming) {
            if coming.is_empty() {
                continue;
            }
            coming.advance(&mut self.scratch);
            while now && !coming.is_ready() {
                coming.advance(&mut self.scratch);
            }
            if coming.is_ready() {
                std::mem::swap(table, coming);
                coming.clear();
            }
            if !now {
                return;
            }
        }
    }

    fn start(&mut self, index: usize, frame: f64) {
        if self.params[MONO] >= 0.5 {
            self.voices.iter_mut().filter(|v| v.active && v.started).for_each(Voice::kill);
        }
        let p = &self.params;
        let v = &mut self.voices[index];
        v.started = true;
        if let Some(last) = self.last && p[GLIDE] > 0.0 {
            (v.glide, v.glided) = (last - v.note, 0.0);
        }
        // Los que van libres siguen su propio reloj, igual para todas las notas.
        for (i, at) in v.lfos.iter_mut().enumerate() {
            let l = &p[LFO + i * PER_LFO..][..PER_LFO];
            *at = if l[2] == 2.0 { (frame / self.rate * speed(l[0], l[1], self.step_seconds)).fract() } else { 0.0 };
        }
        self.last = Some(v.note);
    }
}

/// Vueltas por segundo de un LFO.
pub(crate) fn speed(hertz: f64, beats: f64, step_seconds: f64) -> f64 {
    match BEATS.get(beats as usize) {
        Some(&steps) if steps > 0.0 => 1.0 / (steps * step_seconds),
        _ => hertz,
    }
}

/// La altura de un LFO, de 0 a 1. `points` los lleva en orden, seguidos.
fn shape(points: &[f64], count: usize, at: f64) -> f64 {
    let point = |i: usize| &points[i * PER_POINT..][..PER_POINT];
    let count = count.clamp(2, POINTS);
    let next = (1..count).find(|&i| at < point(i)[0]).unwrap_or(count - 1);
    let (a, b) = (point(next - 1), point(next));
    let width = b[0] - a[0];
    let t = if width > 1e-6 { ((at - a[0]) / width).clamp(0.0, 1.0) } else { 1.0 };
    let t = if a[2] == 0.0 { t } else { t.powf((a[2] * 3.0).exp2()) };
    a[1] + (b[1] - a[1]) * t
}

impl Slides for Voice {
    fn held(&self) -> Option<(u64, f64, f64)> {
        (self.active && !self.released && self.fade.is_none()).then_some((self.order, self.start_frame, self.note))
    }
    fn shift(&mut self, semitones: f64) {
        self.note += semitones;
    }
}

impl Instrument for WaveSynth {
    fn slide(&mut self, slide: &mut Slide, now: f64) {
        slide.advance(&mut self.voices, now);
    }

    fn set_param(&mut self, param: usize, value: f64) {
        if self.targets[param] == value {
            return;
        }
        self.targets[param] = value;
        if !is_smooth(param) || self.silent() {
            self.params[param] = value;
        } else {
            self.moving = true;
        }
    }

    fn set_tune(&mut self, semitones: f64) {
        self.tune = semitones;
    }

    fn set_tempo(&mut self, step_seconds: f64) {
        self.step_seconds = step_seconds.max(1e-3);
    }

    fn table(&mut self, oscillator: usize, frames: usize) -> Option<&mut [f32]> {
        Some(self.coming.get_mut(oscillator)?.begin(frames))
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
        let p = &self.params;
        *v = Voice {
            active: true,
            id: n.id,
            order: self.counter,
            start_frame: (n.when * self.rate).round(),
            key_left: (n.key * self.rate).round(),
            note: n.note,
            velocity: n.velocity,
            chance: next(seed) as f64 / u32::MAX as f64,
            gain: [1.0 - n.pan, 1.0 + n.pan].map(|g| (n.velocity * g.min(1.0)) as f32 * HEADROOM),
            phases: std::array::from_fn(|o| {
                let p = &p[o * PER_OSCILLATOR..][..PER_OSCILLATOR];
                std::array::from_fn(|_| phase(p[PHASE]).wrapping_add((next(seed) as f64 * p[RANDOM]) as u32))
            }),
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
        let end = frame + l.len() as f64;
        self.now = end;
        let sounding = self.voices.iter().any(|v| v.active && v.started);
        if self.voices.iter().all(|v| !v.active || v.start_frame >= end) {
            return self.prepare(false);
        }
        // La primera nota no puede sonar con la tabla anterior.
        self.prepare(!sounding);
        let mut at = frame;
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let end = at + l.len() as f64;
            self.smooth_params();
            for i in 0..self.voices.len() {
                let v = &self.voices[i];
                if v.active && !v.started && v.start_frame < end {
                    let from = v.start_frame.max(at);
                    self.start(i, from);
                }
            }
            let (p, rest) = self.params.split_first_chunk::<MATRIX>().unwrap();
            let (matrix, points) = rest.split_at(SHAPES - MATRIX);
            let (mut rows, mut count, mut used) = ([Row::default(); ROWS], 0, [false; LFOS]);
            for row in matrix.chunks_exact(PER_ROW) {
                let (source, target) = (row[0] as usize, row[1] as usize);
                if (1..SOURCES).contains(&source) && (1..=TARGETS.len()).contains(&target) && row[2] != 0.0 {
                    rows[count] = Row { source, target: target - 1, amount: row[2], both: row[3] >= 0.5 };
                    count += 1;
                    if let Some(used) = source.checked_sub(FROM_LFO).and_then(|i| used.get_mut(i)) {
                        *used = true;
                    }
                }
            }
            let shared = Shared {
                p, points, rows: &rows[..count], used, tables: &self.tables, waves: &self.waves, taps: &self.taps, octaves: &self.octaves,
                rate: self.rate, tune: self.tune, step_seconds: self.step_seconds,
            };
            for v in self.voices.iter_mut().filter(|v| v.active && v.started) {
                let from = (v.start_frame - at).max(0.0) as usize;
                render(v, &shared, &mut l[from..], &mut r[from..]);
            }
            at = end;
        }
        for (out, (gain, target)) in [l, r].into_iter().zip(self.gains.iter_mut().zip(self.target_gains)) {
            apply_gain(out, gain, target, self.gain_step);
        }
    }
}

type Stereo = [[f32; WIDE]; 2];

/// Suma `x` en los filtros a los que va, o fuera de ellos.
fn send(x: &Stereo, n: usize, route: f64, buses: &mut [Stereo; 3]) {
    let to: &[usize] = match route as usize {
        0 => &[0],
        1 => &[1],
        2 => &[0, 1],
        _ => &[2],
    };
    for &bus in to {
        add(x, n, &mut buses[bus]);
    }
}

/// Suma un bus en otro.
fn add(x: &Stereo, n: usize, to: &mut Stereo) {
    for (out, x) in to.iter_mut().zip(x) {
        out[..n].iter_mut().zip(&x[..n]).for_each(|(out, x)| *out += x);
    }
}

fn gains(place: f64, level: f64) -> [f32; 2] {
    [1.0 - place, 1.0 + place].map(|g| (g.clamp(0.0, 1.0) * level) as f32)
}

/// Un trozo de una voz: de 1 a `CHUNK` muestras.
fn render(v: &mut Voice, s: &Shared, l: &mut [f32], r: &mut [f32]) {
    let n = l.len();
    let frames = n as f64;
    let seconds = frames / s.rate;
    if v.cut_left <= 0.0 {
        v.kill();
    }
    if v.key_left <= 0.0 && !v.released {
        v.released = true;
        v.envelopes.iter_mut().for_each(Envelope::release);
    }
    v.cut_left -= frames;
    v.key_left -= frames;

    for (i, e) in v.envelopes.iter_mut().enumerate() {
        v.sources[1 + i] = e.advance(&s.p[ENVELOPE + i * 4..][..4], seconds);
    }
    let mut level = v.sources[1];
    if let Some(left) = &mut v.fade {
        *left = (*left - seconds / DECLICK).max(0.0);
        level *= *left * *left * (3.0 - 2.0 * *left);
    }
    for i in (0..LFOS).filter(|&i| s.used[i]) {
        let p = &s.p[LFO + i * PER_LFO..][..PER_LFO];
        v.sources[FROM_LFO + i] = shape(&s.points[i * POINTS * PER_POINT..], p[4] as usize, v.lfos[i]);
        v.entered[i] = if p[3] > 0.0 { (v.age / p[3]).min(1.0) } else { 1.0 };
        let hertz = if v.speeds[i].is_nan() { p[0] } else { v.speeds[i] };
        let at = v.lfos[i] + speed(hertz, p[1], s.step_seconds) * seconds;
        // Una sola vuelta se queda en el último punto.
        v.lfos[i] = if p[2] == 1.0 { at.min(1.0) } else { at.fract() };
    }
    v.sources[FROM_MACRO..FROM_VELOCITY].copy_from_slice(&s.p[MACRO..MONO]);
    v.sources[FROM_VELOCITY] = v.velocity;
    v.sources[FROM_NOTE] = v.note / 127.0;
    v.sources[FROM_RANDOM] = v.chance;
    v.age += seconds;

    // Cada fila suma en el recorrido de su mando, y al final se ve a qué valor corresponde.
    let mut moved;
    let p = if s.rows.is_empty() {
        s.p
    } else {
        let mut offsets = [0.0; TARGETS.len()];
        for row in s.rows {
            let x = v.sources[row.source];
            let x = if row.both { 2.0 * x - 1.0 } else { x };
            let entered = row.source.checked_sub(FROM_LFO).and_then(|i| v.entered.get(i)).copied().unwrap_or(1.0);
            offsets[row.target] += x * entered * row.amount;
        }
        moved = *s.p;
        for ((&(param, min, max, proportional), octaves), by) in TARGETS.iter().zip(s.octaves).zip(offsets) {
            if by != 0.0 {
                let x = &mut moved[param];
                *x = if proportional { *x * exp2(by * octaves) } else { *x + by * (max - min) }.clamp(min, max);
            }
        }
        v.speeds = std::array::from_fn(|i| moved[LFO + i * PER_LFO]);
        &moved
    };

    if v.glided < 1.0 {
        v.glided = if p[GLIDE] > 0.0 { (v.glided + seconds / p[GLIDE]).min(1.0) } else { 1.0 };
    }
    let note = v.note + s.tune + v.glide * (1.0 - v.glided) + p[PITCH];

    let mut buses = [[[0.0f32; WIDE]; 2]; 3];
    oscillators(v, s, p, note, n, &mut buses);
    if p[SUB_LEVEL] > 1e-4 {
        let freq = pitch(&mut v.pitches[OSCILLATORS], note + p[SUB_COARSE]);
        let shape = p[SUB_SHAPE] as usize;
        let table = s.waves.get([Wave::Sine, Wave::Triangle, Wave::Saw, Wave::Saw][shape.min(3)], freq);
        let step = (freq / s.rate * 4294967296.0) as u32;
        let mut x = [[0.0; WIDE]; 2];
        for i in 0..n {
            let square = if shape > 2 { table.read(v.sub.wrapping_add(1 << 31)) } else { 0.0 };
            x[0][i] = (table.read(v.sub) - square) * p[SUB_LEVEL] as f32;
            v.sub = v.sub.wrapping_add(step);
        }
        x[1] = x[0];
        send(&x, n, p[SUB_ROUTE], &mut buses);
    }
    if p[NOISE_LEVEL] > 1e-4 {
        // En el medio, entero. A un lado se queda sin agudos y al otro, sin graves.
        let tone = p[NOISE_TONE] * 2.0 - 1.0;
        let corner = if tone < 0.0 { 20000.0 * 200f64.powf(tone) } else { 20.0 * 500f64.powf(tone) };
        let keep = (-2.0 * PI * corner / s.rate).exp() as f32;
        let side = gains(p[NOISE_PAN], p[NOISE_LEVEL]);
        let mut x = [[0.0; WIDE]; 2];
        for i in 0..n {
            let white = next(&mut v.noise) as i32 as f32 * (1.0 / 2147483648.0);
            v.hiss = white + (v.hiss - white) * keep;
            let y = if tone < 0.0 { v.hiss } else if tone > 0.0 { white - v.hiss } else { white };
            (x[0][i], x[1][i]) = (y * side[0], y * side[1]);
        }
        send(&x, n, p[NOISE_ROUTE], &mut buses);
    }

    let [first, second, out] = &mut buses;
    let filters = |i: usize| &p[FILTER + i * PER_FILTER..][..PER_FILTER];
    filter(&mut v.filters[0], &mut v.corners[0], filters(0), note, s.rate, first, n);
    add(first, n, if p[SERIES] >= 0.5 { second } else { out });
    filter(&mut v.filters[1], &mut v.corners[1], filters(1), note, s.rate, second, n);
    add(second, n, out);

    let level = (level * p[OUTPUT]) as f32;
    let step = (level - v.level) / n as f32;
    for ((to, from), gain) in [l, r].into_iter().zip(out).zip(v.gain) {
        for (i, (to, from)) in to.iter_mut().zip(from).enumerate() {
            *to += *from * (v.level + step * (i + 1) as f32) * gain;
        }
    }
    v.level = level;
    if level == 0.0 && (v.envelopes[0].stage == Stage::Done || v.fade == Some(0.0)) {
        v.active = false;
    }
}

/// Hercios de una nota, sin volver a calcularlos si no ha cambiado.
fn pitch(known: &mut (f64, f64), note: f64) -> f64 {
    if known.0 != note {
        *known = (note, hertz(note));
    }
    known.1
}

const SYNC: usize = 1;
const BEND: usize = 2;
const SQUEEZE: usize = 3;
const LEAN: usize = 4;
const MIRROR: usize = 5;
const STEPS: usize = 6;
const FM: usize = 7;
const RING: usize = 8;

/// Cuánto se aceleran los armónicos, más o menos, con la onda deformada: hay que leer una versión con menos.
fn stretch(warp: usize, amount: f64) -> f64 {
    match warp {
        SYNC => 1.0 + 7.0 * amount,
        BEND => (1.0 + 8.0 * amount).sqrt(),
        SQUEEZE | LEAN => 1.0 / (1.0 - 0.95 * amount),
        MIRROR => 1.0 + amount,
        _ => 1.0,
    }
}

/// Cambia por dónde va la lectura de la onda. Con `amount` a cero, nada. `other`: lo que suena en el otro oscilador.
fn bend(warp: usize, amount: f32, phases: &mut [u32], other: &[f32]) {
    const TURN: f32 = 4294967296.0;
    let each = |phases: &mut [u32], f: &dyn Fn(f32) -> f32| {
        phases.iter_mut().for_each(|p| *p = (f(*p as f32 / TURN) * TURN) as u32);
    };
    match warp {
        _ if amount == 0.0 => {}
        SYNC => each(phases, &|x| (x * (1.0 + 7.0 * amount)).fract()),
        BEND => each(phases, &|x| {
            let y = 2.0 * x - 1.0;
            0.5 + 0.5 * y / (1.0 + 8.0 * amount * (1.0 - y.abs()))
        }),
        SQUEEZE => each(phases, &|x| {
            let y = x / (1.0 - 0.95 * amount);
            if y < 1.0 { y } else { 0.0 }
        }),
        LEAN => {
            let middle = 0.5 * (1.0 - 0.95 * amount);
            each(phases, &|x| if x < middle { 0.5 * x / middle } else { 0.5 + 0.5 * (x - middle) / (1.0 - middle) });
        }
        MIRROR => each(phases, &|x| x + (1.0 - (2.0 * x - 1.0).abs() - x) * amount),
        STEPS => {
            let count = (9.0 - 7.5 * amount).exp2();
            each(phases, &|x| (x * count).floor() / count);
        }
        FM => {
            let depth = amount * amount * 2.0 * TURN;
            phases.iter_mut().zip(other).for_each(|(p, x)| *p = p.wrapping_add((x * depth) as i64 as u32));
        }
        _ => {}
    }
}

/// Una onda, o una mezcla de dos que cambia `step` en cada muestra.
struct Blend<'a> {
    a: Table<'a>,
    b: Option<Table<'a>>,
    from: f32,
    step: f32,
}

impl Blend<'_> {
    /// La muestra `i` del trozo, con la onda en esa fase.
    #[inline(always)]
    fn one(&self, i: usize, phase: u32) -> f32 {
        let x = self.a.read(phase);
        self.b.map_or(x, |b| x + (b.read(phase) - x) * (self.from + self.step * (i + 1) as f32))
    }
    /// Cuatro seguidas.
    #[inline(always)]
    fn four(&self, i: usize, phases: U4) -> F4 {
        let x = self.a.read4(phases);
        let Some(b) = self.b else { return x };
        let place = F4::splat(i as f32) + F4::new([1.0, 2.0, 3.0, 4.0]);
        x + (b.read4(phases) - x) * (F4::splat(self.from) + F4::splat(self.step) * place)
    }

    fn read(&self, phases: &[u32], out: &mut [f32]) {
        if phases.len() % 4 == 0 {
            for (i, (p, out)) in phases.as_chunks::<4>().0.iter().zip(out.as_chunks_mut::<4>().0).enumerate() {
                self.four(4 * i, U4::load(p)).store(out);
            }
            return;
        }
        for (i, (&p, out)) in phases.iter().zip(out).enumerate() {
            *out = self.one(i, p);
        }
    }

    /// Sin deformar: la suma en cada lado con su ganancia, desde esa fase.
    fn add(&self, at: u32, step: u32, [gl, gr]: [f32; 2], l: &mut [f32], r: &mut [f32]) {
        if l.len() % 4 == 0 {
            let (mut phases, four) = (U4::from(at, step), U4::splat(step.wrapping_mul(4)));
            let (gl, gr) = (F4::splat(gl), F4::splat(gr));
            for (i, (l, r)) in l.as_chunks_mut::<4>().0.iter_mut().zip(r.as_chunks_mut::<4>().0).enumerate() {
                let x = self.four(4 * i, phases);
                (F4::load(l) + x * gl).store(l);
                (F4::load(r) + x * gr).store(r);
                phases = phases.add(four);
            }
            return;
        }
        for (i, (l, r)) in l.iter_mut().zip(r).enumerate() {
            let x = self.one(i, at.wrapping_add(step.wrapping_mul(i as u32)));
            *l += x * gl;
            *r += x * gr;
        }
    }
}

/// Los dos osciladores, cada uno con su unísono, en los filtros a los que van.
fn oscillators(v: &mut Voice, s: &Shared, p: &[f64; MATRIX], note: f64, n: usize, buses: &mut [Stereo; 3]) {
    let each = |o: usize| &p[o * PER_OSCILLATOR..][..PER_OSCILLATOR];
    let warp = |o: usize| each(o)[WARP] as usize;
    let listens = |o: usize| warp(o) >= FM && each(o)[LEVEL] > 1e-4;
    let over = if (0..OSCILLATORS).any(|o| warp(o) > 0 && each(o)[LEVEL] > 1e-4) { OVER } else { 1 };
    let (count, rate) = (n * over, s.rate * over as f64);
    // Va antes el que escucha el otro. Si se escuchan los dos, el segundo oye silencio.
    let order = if listens(0) { [1, 0] } else { [0, 1] };
    let mut other = [0.0f32; WIDE];
    for (turn, o) in order.into_iter().enumerate() {
        let p = each(o);
        let heard = turn == 0 && listens(order[1]);
        let table = &s.tables[o];
        if table.is_empty() || (p[LEVEL] <= 1e-4 && !heard) {
            continue;
        }
        let freq = pitch(&mut v.pitches[o], note + p[COARSE] + p[FINE] / 100.0);

        let position = p[POSITION] * (table.len() - 1) as f64;
        let frame = (position as usize).min(table.len().saturating_sub(2));
        let to = position - frame as f64;
        let before = v.positions[o];
        let from = if before.is_nan() { to } else { (before - frame as f64).clamp(0.0, 1.0) };
        v.positions[o] = position;
        let mix = (from as f32, to as f32);

        let unison = (p[VOICES] as usize).clamp(1, MAX_UNISON);
        // De -1 a 1 a lo largo del unísono.
        let side = |u: usize| if unison > 1 { 2.0 * u as f64 / (unison - 1) as f64 - 1.0 } else { 0.0 };
        let weight = |u: usize| if side(u).abs() * (unison - 1) as f64 <= 1.001 { 1.0 } else { p[BLEND] };
        let norm = 1.0 / (0..unison).map(|u| weight(u) * weight(u)).sum::<f64>().sqrt();
        let amount = p[WARP_AMOUNT].clamp(0.0, 1.0);
        let reach = stretch(warp(o), amount);
        let bent = (SYNC..=FM).contains(&warp(o)) && amount > 0.0;
        let heard_other = other;
        let mut x = [[0.0f32; WIDE]; 2];
        for u in 0..unison {
            // Por su serie: son desvíos muy pequeños y sale treinta veces antes que una potencia.
            let a = side(u) * p[DETUNE] * (LN_2 / 1200.0);
            let freq = freq * (1.0 + a * (1.0 + a * (0.5 + a / 6.0)));
            let step = (freq / rate * 4294967296.0) as u32;
            let at = v.phases[o][u];
            v.phases[o][u] = at.wrapping_add(step.wrapping_mul(count as u32));
            let level = weight(u) * norm;
            if freq * 2.0 >= s.rate || level < 1e-4 {
                continue;
            }
            let version = Frames::level(freq * reach, rate - AUDIBLE);
            let still = mix == (0.0, 0.0) || table.len() < 2;
            let blend = Blend {
                a: table.get(frame, version), b: (!still).then(|| table.get(frame + 1, version)), from: mix.0, step: (mix.1 - mix.0) / count as f32,
            };
            let gains = gains(p[PAN] + side(u) * p[SPREAD], p[LEVEL] * level);
            if !bent && !heard {
                let [l, r] = &mut x;
                blend.add(at, step, gains, &mut l[..count], &mut r[..count]);
                continue;
            }
            let mut phases: [u32; WIDE] = std::array::from_fn(|i| at.wrapping_add(step.wrapping_mul(i as u32)));
            bend(warp(o), amount as f32, &mut phases[..count], &heard_other);
            let mut wave = [0.0f32; WIDE];
            blend.read(&phases[..count], &mut wave[..count]);
            if heard {
                other[..count].iter_mut().zip(&wave).for_each(|(out, x)| *out += x * level as f32);
            }
            for (out, gain) in x.iter_mut().zip(gains) {
                out[..count].iter_mut().zip(&wave).for_each(|(out, x)| *out += x * gain);
            }
        }
        if p[LEVEL] <= 1e-4 {
            continue;
        }
        for (x, past) in x.iter_mut().zip(&mut v.past[o]) {
            if warp(o) == RING {
                let amount = amount as f32;
                x.iter_mut().zip(&heard_other).for_each(|(x, other)| *x *= 1.0 + (other - 1.0) * amount);
            }
            if over == OVER {
                halve(x, n, past, s.taps);
            }
        }
        send(&x, n, p[ROUTE], buses);
    }
}

fn filter(svf: &mut [Svf; 2], corner: &mut (f64, f32), p: &[f64], note: f64, rate: f64, x: &mut Stereo, n: usize) {
    let &[kind, cutoff, resonance, drive, mix, tracking] = p else { return };
    let kind = kind as usize;
    if kind == 0 || mix == 0.0 {
        return;
    }
    let dry = *x;
    if drive > 0.0 {
        let gain = 1.0 + 30.0 * drive * drive;
        let (gain, back) = (gain as f32, gain.powf(-0.3) as f32);
        for x in x.iter_mut().flat_map(|side| &mut side[..n]) {
            // Como una tangente hiperbólica, sin calcularla.
            let y = (*x * gain).clamp(-3.0, 3.0);
            *x = y * (27.0 + y * y) / (27.0 + 9.0 * y * y) * back;
        }
    }
    let freq = if tracking == 0.0 { cutoff } else { cutoff * exp2((note - 60.0) / 12.0 * tracking) }.clamp(16.0, rate * 0.45);
    if corner.0 != freq {
        *corner = (freq, (PI * freq / rate).tan() as f32);
    }
    let output = match kind {
        1 | 2 => Output::Low,
        3 => Output::Band,
        4 | 5 => Output::High,
        _ => Output::Notch,
    };
    let steep = kind == 2 || kind == 5;
    // Con dos seguidos, solo realza el primero.
    let k = if steep { 0.7654 } else { SQRT_2 } * damping(resonance);
    let [l, r] = x;
    let sides = [&mut l[..n], &mut r[..n]];
    if steep {
        Svf::process_twice(svf, sides, corner.1, [k as f32, 1.8478], output);
    } else {
        svf[0].process(sides, corner.1, k as f32, output);
    }
    if mix < 1.0 {
        let mix = mix as f32;
        for (x, dry) in x.iter_mut().flatten().zip(dry.iter().flatten()) {
            *x = dry + (*x - dry) * mix;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wavetable::{sine, FRAME};
    use std::f64::consts::TAU;

    const SR: f64 = 48000.0;
    const SECOND: usize = PER_OSCILLATOR;

    /// Un seno a tope en el primer oscilador, sin filtro ni matriz y con las envolventes abiertas.
    fn synth(changes: &[(usize, f64)]) -> WaveSynth {
        let mut s = WaveSynth::new(SR);
        for o in 0..OSCILLATORS {
            load(&mut s, o, &[|x| sine(x)]);
        }
        let base = [(LEVEL, 1.0), (VOICES, 1.0), (BLEND, 1.0), (SECOND + VOICES, 1.0), (SECOND + BLEND, 1.0), (ROUTE, 3.0),
            (SECOND + ROUTE, 3.0), (SUB_ROUTE, 3.0), (NOISE_ROUTE, 3.0), (NOISE_TONE, 0.5), (OUTPUT, 1.0),
            (ENVELOPE + 2, 1.0), (ENVELOPE + 6, 1.0), (ENVELOPE + 10, 1.0)];
        base.iter().chain(changes).for_each(|&(i, x)| s.set_param(i, x));
        for f in 0..2 {
            s.set_param(FILTER + f * PER_FILTER + 1, 1000.0);
            s.set_param(FILTER + f * PER_FILTER + 4, 1.0);
        }
        for i in 0..LFOS {
            s.set_param(LFO + i * PER_LFO, 2.0);
        }
        changes.iter().for_each(|&(i, x)| s.set_param(i, x));
        s
    }

    fn load(s: &mut WaveSynth, oscillator: usize, frames: &[fn(f64) -> f64]) {
        let out = s.table(oscillator, frames.len()).unwrap();
        for (out, f) in out.chunks_mut(FRAME).zip(frames) {
            out.iter_mut().enumerate().for_each(|(i, x)| *x = f(i as f64 / FRAME as f64) as f32);
        }
    }

    fn saw(x: f64) -> f64 {
        1.0 - 2.0 * x
    }

    /// Una fila de la matriz, y la forma del primer LFO: medio compás arriba y medio abajo.
    fn row(i: usize, source: usize, param: usize, amount: f64, both: bool) -> [(usize, f64); 4] {
        let target = 1 + TARGETS.iter().position(|t| t.0 == param).unwrap();
        let at = MATRIX + i * PER_ROW;
        [(at, source as f64), (at + 1, target as f64), (at + 2, amount), (at + 3, f64::from(both))]
    }
    const SQUARE: [(usize, f64); 11] = [
        (LFO + 4, 4.0), (SHAPES, 0.0), (SHAPES + 1, 1.0), (SHAPES + 3, 0.5), (SHAPES + 4, 1.0), (SHAPES + 6, 0.5), (SHAPES + 7, 0.0),
        (SHAPES + 9, 1.0), (SHAPES + 10, 0.0), (SHAPES + 2, 0.0), (SHAPES + 5, 0.0),
    ];

    fn note(note: f64) -> SynthNote {
        SynthNote { id: note, when: 0.0, key: f64::INFINITY, note, velocity: 1.0, pan: 0.0, say: 0.0 }
    }

    fn run_blocks(s: &mut WaveSynth, from: usize, frames: usize, block: usize) -> [Vec<f32>; 2] {
        let mut out = [vec![0.0; frames], vec![0.0; frames]];
        let [l, r] = &mut out;
        for (b, (l, r)) in l.chunks_mut(block).zip(r.chunks_mut(block)).enumerate() {
            s.process(l, r, (from + b * block) as f64);
        }
        out
    }

    fn run(s: &mut WaveSynth, from: usize, frames: usize) -> Vec<f32> {
        let [l, _] = run_blocks(s, from, frames, 128);
        l
    }

    fn play(changes: &[(usize, f64)], n: f64) -> Vec<f32> {
        let mut s = synth(changes);
        s.note_on(&note(n));
        run(&mut s, 0, 48000)
    }

    /// Amplitud de una frecuencia.
    fn tone(x: &[f32], freq: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        let n = x.len() as f64;
        for (i, &x) in x.iter().enumerate() {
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
    fn plays_in_tune_also_with_the_wave_bent() {
        let full = HEADROOM as f64;
        assert!((tone(&play(&[], 69.0)[4800..], 440.0) - full).abs() < 2e-3);
        assert!((tone(&play(&[(COARSE, -12.0), (FINE, 50.0)], 69.0)[4800..], 220.0 * 2f64.powf(0.5 / 12.0)) - full).abs() < 2e-3);
        // Elegir una deformación sin darle cantidad no cambia nada.
        for warp in 1..=RING {
            let x = play(&[(WARP, warp as f64)], 69.0);
            assert!((tone(&x[4800..], 440.0) - full).abs() < 4e-3, "{warp}");
        }
    }

    #[test]
    fn the_position_goes_through_the_table() {
        let at = |position: f64| {
            let mut s = synth(&[(POSITION, position)]);
            load(&mut s, 0, &[|x| sine(x), |x| sine(2.0 * x), |x| sine(3.0 * x)]);
            s.note_on(&note(69.0));
            let x = run(&mut s, 0, 24000);
            [440.0, 880.0, 1320.0].map(|f| (tone(&x[4800..], f) / HEADROOM as f64 * 100.0).round())
        };
        assert_eq!([0.0, 0.25, 0.5, 1.0].map(at), [[100.0, 0.0, 0.0], [50.0, 50.0, 0.0], [0.0, 100.0, 0.0], [0.0, 0.0, 100.0]]);
    }

    #[test]
    fn a_new_table_gets_ready_while_the_old_one_sounds() {
        let mut s = synth(&[]);
        s.note_on(&note(69.0));
        run(&mut s, 0, 1280);
        load(&mut s, 0, &[(|x| sine(2.0 * x)) as fn(f64) -> f64; 40]);
        let x = run(&mut s, 1280, 48000);
        assert!(tone(&x[..1920], 440.0) > 0.35 && tone(&x[4800..], 880.0) > 0.39);
    }

    #[test]
    fn high_notes_do_not_alias() {
        for (warp, amount, worst) in [(0, 0.0, -60.0), (LEAN, 0.5, -50.0), (BEND, 0.3, -45.0)] {
            let mut s = synth(&[(WARP, warp as f64), (WARP_AMOUNT, amount)]);
            load(&mut s, 0, &[saw]);
            s.note_on(&note(88.3));
            let f = 440.0 * 2f64.powf(19.3 / 12.0);
            let x = run(&mut s, 0, 48000);
            let main = tone(&x[4800..], f);
            for k in 10..120 {
                let folded = (k as f64 * f).rem_euclid(SR);
                let folded = folded.min(SR - folded);
                let near = (folded / f - (folded / f).round()).abs() * f;
                if folded < 15000.0 && near > 20.0 {
                    let db = 20.0 * (tone(&x[4800..], folded) / main).log10();
                    assert!(db < worst, "deformación {warp}, armónico {k}: {db:.0} dB");
                }
            }
        }
    }

    #[test]
    fn each_warp_changes_the_sound() {
        let plain = play(&[(SECOND + COARSE, 7.0)], 57.0);
        let mut seen: Vec<Vec<f32>> = vec![plain];
        for warp in 1..=RING {
            let x = play(&[(WARP, warp as f64), (WARP_AMOUNT, 0.6), (SECOND + COARSE, 7.0)], 57.0);
            assert!(peak(&x) < 1.0 && rms(&x[4800..]) > 0.05, "{warp}");
            for (i, y) in seen.iter().enumerate() {
                let different = rms(&x.iter().zip(y).map(|(a, b)| a - b).collect::<Vec<_>>());
                assert!(different > 0.05, "{warp} es como {i}");
            }
            seen.push(x);
        }
        // Una en anillo con otra, a tope: solo quedan la suma y la resta.
        let x = play(&[(WARP, RING as f64), (WARP_AMOUNT, 1.0), (SECOND + COARSE, 12.0)], 69.0);
        assert!(tone(&x[4800..], 440.0) > 0.19 && tone(&x[4800..], 1320.0) > 0.19 && tone(&x[4800..], 880.0) < 1e-2);
    }

    #[test]
    fn the_sub_and_the_noise_go_where_they_say() {
        let x = play(&[(LEVEL, 0.0), (SUB_LEVEL, 1.0), (SUB_COARSE, -12.0)], 69.0);
        assert!((tone(&x[4800..], 220.0) - HEADROOM as f64).abs() < 2e-3);
        let noise = |tone: f64| {
            let x = play(&[(LEVEL, 0.0), (NOISE_LEVEL, 1.0), (NOISE_TONE, tone)], 60.0);
            rms(&x.windows(2).map(|w| w[1] - w[0]).collect::<Vec<_>>()) / rms(&x)
        };
        let [dark, flat, bright] = [0.1, 0.5, 0.95].map(noise);
        assert!(dark < 0.4 && (1.3..1.5).contains(&flat) && bright > flat + 0.1, "{dark} {flat} {bright}");
    }

    #[test]
    fn the_filters_go_side_by_side_or_one_after_the_other() {
        let db = |changes: &[(usize, f64)], freq: f64| {
            let x = play(&[&[(ROUTE, 0.0)], changes].concat(), 69.0 + 12.0 * (freq / 440.0).log2());
            20.0 * (rms(&x[12000..]) * 2f32.sqrt() / HEADROOM).log10()
        };
        let near = |got: f32, want: f32, margin: f32| assert!((got - want).abs() < margin, "{got} en vez de {want}");
        near(db(&[], 4000.0), 0.0, 0.1);
        near(db(&[(FILTER, 1.0)], 4000.0), -24.0, 2.0);
        near(db(&[(FILTER, 2.0)], 4000.0), -48.0, 3.0);
        near(db(&[(FILTER, 5.0)], 250.0), -48.0, 3.0);
        near(db(&[(FILTER, 6.0)], 8000.0), 0.0, 0.3);
        assert!(db(&[(FILTER, 6.0)], 1000.0) < -30.0);
        near(db(&[(FILTER, 1.0), (FILTER + 4, 0.0)], 4000.0), 0.0, 0.1);
        near(db(&[(FILTER, 1.0), (FILTER + PER_FILTER, 1.0), (SERIES, 1.0)], 4000.0), -48.0, 4.0);
        near(db(&[(FILTER, 1.0), (FILTER + PER_FILTER, 1.0), (ROUTE, 1.0)], 4000.0), -24.0, 2.0);
        assert!(db(&[(FILTER, 1.0), (FILTER + 3, 0.6)], 100.0).abs() < 8.0);
    }

    #[test]
    fn the_matrix_moves_any_knob() {
        // Un macro sube el corte por proporciones: de 1 kHz a 10 kHz es un tercio del recorrido.
        let base = [(ROUTE, 0.0), (FILTER, 2.0), (MACRO, 1.0)];
        let up = play(&[&base[..], &row(0, FROM_MACRO, FILTER + 1, 1.0 / 3.0, false)].concat(), 93.0);
        assert!(rms(&up[12000..]) > 0.2 && rms(&play(&base, 93.0)[12000..]) < 0.05);
        // El LFO, a los dos lados: medio segundo un semitono arriba y medio abajo.
        let x = play(&[&SQUARE[..], &[(LFO, 1.0)], &row(3, FROM_LFO, PITCH, 1.0 / 24.0, true)].concat(), 69.0);
        assert!(tone(&x[1000..23000], 466.16) > 0.38 && tone(&x[25000..47000], 415.3) > 0.38);
        // Dos filas al mismo sitio se suman.
        let x = play(&[&[(LEVEL, 0.0), (MACRO, 0.5)], &row(0, FROM_MACRO, LEVEL, 0.5, false)[..], &row(1, FROM_VELOCITY, LEVEL, 0.25, false)].concat(), 69.0);
        assert!((tone(&x[4800..], 440.0) - 0.5 * HEADROOM as f64).abs() < 2e-3);
    }

    #[test]
    fn the_lfo_keeps_time_and_plays_once() {
        // Cuatro pasos por vuelta, a un octavo de segundo el paso.
        let base = [&SQUARE[..], &[(LEVEL, 0.0), (LFO + 1, 5.0)], &row(0, FROM_LFO, LEVEL, 1.0, false)].concat();
        let go = |extra: &[(usize, f64)]| {
            let mut s = synth(&[&base[..], extra].concat());
            s.set_tempo(0.125);
            s.note_on(&note(69.0));
            run(&mut s, 0, 48000)
        };
        let x = go(&[]);
        assert!(peak(&x[1000..11900]) > 0.39 && peak(&x[12200..23900]) < 1e-3 && peak(&x[24200..35000]) > 0.39);
        let x = go(&[(LFO + 2, 1.0)]);
        assert!(peak(&x[1000..11900]) > 0.39 && peak(&x[12200..]) < 1e-3);
        // Libre: la nota que empieza a mitad lo encuentra abajo.
        let mut s = synth(&[&base[..], &[(LFO + 2, 2.0)]].concat());
        s.set_tempo(0.125);
        s.note_on(&SynthNote { when: 0.25, ..note(69.0) });
        let x = run(&mut s, 0, 48000);
        assert!(peak(&x[..23900]) < 1e-3 && peak(&x[24200..35000]) > 0.39);
    }

    #[test]
    fn shapes_follow_their_points_and_curves() {
        let points = [0.0, 0.0, 0.0, 0.5, 1.0, 1.0, 1.0, 0.0, 0.0];
        let points: Vec<f64> = points.into_iter().chain([0.0; POINTS * PER_POINT - 9]).collect();
        assert_eq!([0.0, 0.25, 0.5, 1.0].map(|t| shape(&points, 3, t)), [0.0, 0.5, 1.0, 0.0]);
        // Con curva, al principio se mueve menos.
        assert!(shape(&points, 3, 0.75) > 0.99);
    }

    #[test]
    fn unison_opens_in_stereo_and_keeps_its_level() {
        let go = |changes: &[(usize, f64)]| {
            let mut s = synth(&[&[(RANDOM, 1.0)], changes].concat());
            load(&mut s, 0, &[saw]);
            s.note_on(&note(57.0));
            run_blocks(&mut s, 0, 96000, 128)
        };
        let [one, right] = go(&[]);
        assert_eq!(one, right);
        let wide = go(&[(VOICES, 16.0), (DETUNE, 20.0), (SPREAD, 1.0)]);
        assert_ne!(wide[0], wide[1]);
        let ratio = rms(&wide[0]) / rms(&one);
        assert!((0.5..1.2).contains(&ratio), "{ratio}");
        // Sin mezcla, solo las del centro.
        let [middle, _] = go(&[(VOICES, 7.0), (DETUNE, 20.0), (BLEND, 0.0)]);
        assert!((rms(&middle) / rms(&one) - 1.0).abs() < 0.01);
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
        let cases: [fn(&mut WaveSynth); 3] = [|s| s.note_off(48.0, 0.0), |s| s.cut(0.0), |s| s.stop_all()];
        for act in cases {
            let (mut s, _) = start(4096);
            act(&mut s);
            let x = run(&mut s, 4096, 4096);
            assert!(max_step(&x) < quiet * 1.6, "{} > {quiet}", max_step(&x));
            assert!(x[1000..].iter().all(|&x| x == 0.0));
        }
        let mut s = synth(&[]);
        (0..100).for_each(|i| s.note_on(&SynthNote { id: i as f64, ..note(48.0) }));
        run(&mut s, 0, 1024);
        assert_eq!(s.active_voices(), POLYPHONY);
    }

    #[test]
    fn turning_a_knob_does_not_click() {
        let mut s = synth(&[(ROUTE, 0.0), (FILTER, 1.0), (FILTER + 1, 18000.0)]);
        load(&mut s, 0, &[|x| sine(x), |x| sine(x + 0.2)]);
        s.note_on(&note(48.0));
        let quiet = max_step(&run(&mut s, 0, 9600));
        for (param, value) in [(LEVEL, 0.3), (PAN, 0.5), (FILTER + 1, 2000.0), (POSITION, 1.0), (OUTPUT, 0.5), (FILTER + 4, 0.5)] {
            s.set_param(param, value);
        }
        let step = max_step(&run(&mut s, 9600, 9600));
        assert!(step < quiet * 1.3, "{step} > {quiet}");
    }

    #[test]
    fn block_size_does_not_matter() {
        let go = |block| {
            let mut s = synth(&[&[(WARP, FM as f64), (WARP_AMOUNT, 0.4), (ROUTE, 0.0), (FILTER, 2.0)], &SQUARE[..],
                &row(0, FROM_LFO, FILTER + 1, 0.3, true), &row(1, 2, POSITION, 1.0, false)].concat());
            s.note_on(&SynthNote { when: 0.01, key: 0.1, ..note(50.0) });
            run_blocks(&mut s, 0, 12288, block)
        };
        assert_eq!(go(128), go(1024));
    }

    /// Cualquier combinación, por rara que sea, da un sonido acotado y acaba callando.
    #[test]
    fn extremes_stay_finite() {
        let mut seed = 7;
        let mut any = |most: f64| next(&mut seed) as f64 / u32::MAX as f64 * most;
        for round in 0..80 {
            let mut s = synth(&[]);
            load(&mut s, 0, &[saw, |x| sine(40.0 * x), |x| f64::from(x < 0.1)]);
            for o in 0..OSCILLATORS {
                let at = o * PER_OSCILLATOR;
                for (i, most) in [1.0, 1.0, 36.0, 100.0, 1.0, 8.0, 1.0, 16.0, 100.0, 1.0, 1.0, 1.0, 1.0, 3.0].into_iter().enumerate() {
                    let x = any(most);
                    s.set_param(at + 1 + i, if matches!(1 + i, WARP | VOICES | ROUTE) { x.round() } else { x });
                }
            }
            for (i, most) in [(SUB_LEVEL, 1.0), (NOISE_LEVEL, 1.0), (NOISE_TONE, 1.0), (MACRO, 1.0), (PITCH, 12.0), (GLIDE, 1.0), (LFO, 30.0)] {
                s.set_param(i, any(most));
            }
            for (i, most) in [(SUB_SHAPE, 3.0), (SERIES, 1.0), (MONO, 1.0), (FILTER, 6.0), (FILTER + PER_FILTER, 6.0), (LFO + 1, 13.0),
                (LFO + 2, 2.0), (LFO + 4, 12.0), (NOISE_ROUTE, 3.0), (SUB_ROUTE, 3.0)]
            {
                s.set_param(i, any(most).round());
            }
            for f in [FILTER, FILTER + PER_FILTER] {
                s.set_param(f + 1, 20.0 + any(19980.0));
                (2..6).for_each(|i| s.set_param(f + i, any(1.0)));
            }
            (0..POINTS * PER_POINT).for_each(|i| s.set_param(SHAPES + i, any(1.0)));
            for i in 0..ROWS {
                let row = [any((SOURCES - 1) as f64).round(), any(TARGETS.len() as f64).round(), any(2.0) - 1.0, any(1.0).round()];
                row.into_iter().enumerate().for_each(|(k, x)| s.set_param(MATRIX + i * PER_ROW + k, x));
            }
            for n in [0.0, 30.0, 60.0, 90.0, 127.0] {
                s.note_on(&SynthNote { key: 0.1, ..note(n) });
            }
            let x = run(&mut s, 0, 12000);
            assert!(x.iter().all(|x| x.is_finite() && x.abs() < 100.0), "vuelta {round}: {}", peak(&x));
            run(&mut s, 12000, 24000);
            assert_eq!(s.active_voices(), 0);
        }
    }

    /// `cargo test --release -p dsp -- --ignored wave_speed --nocapture`
    #[test]
    #[ignore]
    fn wave_speed() {
        let both = |voices: f64| vec![(VOICES, voices), (SECOND + VOICES, voices), (SECOND + LEVEL, 0.7), (DETUNE, 20.0), (POSITION, 0.3),
            (SECOND + POSITION, 0.6), (ROUTE, 0.0), (SECOND + ROUTE, 0.0), (FILTER, 2.0)];
        let mut moving = both(7.0);
        moving.extend(SQUARE);
        (0..8).for_each(|i| moving.extend(row(i, FROM_LFO + i % 2, TARGETS[i * 4].0, 0.1, true)));
        let mut warped = both(7.0);
        warped.push((WARP, LEAN as f64));
        for (name, changes) in [("2 x 1", both(1.0)), ("2 x 7", both(7.0)), ("2 x 16", both(16.0)), ("2 x 7 con matriz", moving), ("2 x 7 deformada", warped)] {
            let mut s = synth(&changes);
            (0..OSCILLATORS).for_each(|o| load(&mut s, o, &[saw, |x| sine(x), saw, |x| sine(x * 3.0)]));
            (0..8).for_each(|i| s.note_on(&note(40.0 + i as f64 * 3.0)));
            let start = std::time::Instant::now();
            run(&mut s, 0, 48000 * 5);
            println!("{name}, 8 notas: {:.2} % de CPU", start.elapsed().as_secs_f64() / 5.0 * 100.0);
        }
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
