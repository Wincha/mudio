//! Sintetizador FM de cuatro operadores: senos que mueven la fase de otros senos, según el algoritmo. Cada operador tiene su
//! proporción, su nivel y su envolvente. Todo se genera al doble de frecuencia, para que lo agudo no vuelva como ruido.

use crate::fx::filters::HalfBand;
use crate::instrument::{Instrument, SynthNote};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::slide::{Slide, Slides};
use crate::synth::{Envelope, Stage, DECLICK};
use crate::math::{exp2, from_db, hertz};

const OPERATORS: usize = 4;
// Parámetros de cada operador. El orden de todos tiene que coincidir con `core/fm.ts`.
const RATIO: usize = 0;
const FINE: usize = 1;
const LEVEL: usize = 2;
const FORCE: usize = 3;
/// Ataque, caída, sostén y soltar, como en `Envelope`.
const ENVELOPE: usize = 4;
const PER_OPERATOR: usize = 8;
// Y detrás, los comunes.
const ALGORITHM: usize = 32;
const FEEDBACK: usize = 33;
const BRIGHT: usize = 34;
const TRACKING: usize = 35;
const VOICES: usize = 36;
const DETUNE: usize = 37;
const SPREAD: usize = 38;
const MONO: usize = 39;
const GLIDE: usize = 40;
const LFO_RATE: usize = 41;
const LFO_FADE: usize = 42;
const LFO_PITCH: usize = 43;
const LFO_LEVEL: usize = 44;
const LFO_TONE: usize = 45;
const OUTPUT: usize = 46;
pub const PARAMS: usize = 47;

/// A quién mueve cada operador, en bits: del primero al cuarto. El que no mueve a nadie es de los que se oyen. Siempre
/// mueve uno a otro de antes, así que del último al primero están todos listos cuando hacen falta. El orden tiene que
/// coincidir con `ALGORITHMS` de `core/fm.ts`, y solo se añade.
const ALGORITHMS: [[u8; OPERATORS]; 8] = [
    // 4 › 3 › 2 › 1
    [0, 0b1, 0b10, 0b100],
    // (4 + 3) › 2 › 1
    [0, 0b1, 0b10, 0b10],
    // (4 › 3) + 2 › 1
    [0, 0b1, 0b1, 0b100],
    // (3 › 2) + 4 › 1
    [0, 0b1, 0b10, 0b1],
    // 4 › 3 · 2 › 1
    [0, 0b1, 0, 0b100],
    // 4 › 3, 2 y 1
    [0, 0, 0, 0b111],
    // 4 › 3 · 2 · 1
    [0, 0, 0, 0b100],
    // 4 · 3 · 2 · 1
    [0, 0, 0, 0],
];

/// Los que no se pueden mover poco a poco.
const fn is_smooth(param: usize) -> bool {
    !matches!(param, ALGORITHM | VOICES | MONO)
}

const MAX_UNISON: usize = 4;
const POLYPHONY: usize = 32;
/// Voces extra donde terminan de apagarse las robadas.
const FADING_VOICES: usize = 12;
/// Muestras entre una puesta al día de tono y envolventes y la siguiente, y las que se calculan por cada una.
const CHUNK: usize = 16;
const OVER: usize = 2;
const WIDE: usize = CHUNK * OVER;
/// Lo que suena un operador a tope. Deja sitio para acordes.
const HEADROOM: f64 = 0.4;
/// Vueltas de fase que mueve un operador a tope, y las que se mueve a sí mismo el cuarto.
const DEPTH: f64 = 2.0;
const SELF: f64 = 0.5;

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
    pan: f64,
    envelopes: [Envelope; OPERATORS],
    /// Semitonos desde los que se desliza, y cuánto lleva, de 0 a 1.
    glide: f64,
    glided: f64,
    age: f64,
    lfo: f64,
    phases: [[u32; OPERATORS]; MAX_UNISON],
    /// Las dos últimas del cuarto operador, que se mueve a sí mismo.
    back: [[f32; 2]; MAX_UNISON],
    /// Lo que da cada operador al final del trozo anterior.
    levels: [f32; OPERATORS],
    halves: [HalfBand; 2],
    gains: [f32; 2],
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY, released: false, fade: None,
            note: 60.0, velocity: 1.0, pan: 0.0, envelopes: [Envelope::new(); OPERATORS], glide: 0.0, glided: 1.0, age: 0.0, lfo: 0.0,
            // Cada voz del unísono empieza en otro sitio, siempre el mismo.
            phases: std::array::from_fn(|u| [(u as u32).wrapping_mul(0x4511_7a3b); OPERATORS]),
            back: [[0.0; 2]; MAX_UNISON], levels: [0.0; OPERATORS], halves: Default::default(), gains: [0.0; 2],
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

/// El seno de una fase en vueltas, que puede ser cualquiera. Se equivoca en menos de 4 millonésimas.
#[inline(always)]
fn sine(turns: f32) -> f32 {
    let x = turns - (turns + 0.5).floor();
    let u = (0.25 - (x.abs() - 0.25).abs()) * std::f32::consts::TAU;
    let s = u * u;
    (u * (1.0 + s * (-1.0 / 6.0 + s * (1.0 / 120.0 + s * (-1.0 / 5040.0 + s * (1.0 / 362_880.0)))))).copysign(x)
}

const TURN: f32 = 1.0 / 4_294_967_296.0;

pub struct Fm {
    rate: f64,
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
    /// Primer frame del próximo bloque.
    now: f64,
}

impl Fm {
    pub fn new(rate: f64) -> Self {
        Fm {
            rate, voices: vec![Voice::idle(); POLYPHONY + FADING_VOICES], params: [0.0; PARAMS], targets: [0.0; PARAMS],
            smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(), tune: 0.0, gains: [1.0; 2], target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32, polyphony: POLYPHONY, counter: 0, last: None, now: 0.0,
        }
    }

    fn silent(&self) -> bool {
        self.voices.iter().all(|v| !v.active)
    }

    /// Apaga las más antiguas hasta que queden esas voces.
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

/// Los operadores de una voz durante un trozo.
struct Bank<'a> {
    targets: &'a [u8; OPERATORS],
    /// Lo que avanza cada uno en una muestra, en vueltas.
    steps: [f64; OPERATORS],
    /// Lo que da cada uno, de principio a fin del trozo.
    levels: [(f32, f32); OPERATORS],
    feedback: f32,
    /// Muestras.
    m: usize,
}

impl Bank<'_> {
    /// Las `L` primeras copias del unísono a la vez: lo que se mueve a sí mismo tiene que esperar a cada muestra, y así solo se
    /// espera una vez.
    fn run<const L: usize>(&self, v: &mut Voice, detuned: &[f64; MAX_UNISON], gains: &[[f32; MAX_UNISON]; 2], wet: &mut [[f32; WIDE]]) {
        let m = self.m;
        let each = 1.0 / m as f32;
        let mut moved = [[[0.0f32; L]; WIDE]; OPERATORS];
        let mut heard = [[0.0f32; L]; WIDE];
        for o in (0..OPERATORS).rev() {
            let steps: [u32; L] = std::array::from_fn(|u| (self.steps[o] * detuned[u] * 4_294_967_296.0) as u32);
            let start: [u32; L] = std::array::from_fn(|u| v.phases[u][o]);
            (0..L).for_each(|u| v.phases[u][o] = start[u].wrapping_add(steps[u].wrapping_mul(m as u32)));
            let (from, grow) = (self.levels[o].0, (self.levels[o].1 - self.levels[o].0) * each);
            if from == 0.0 && grow == 0.0 {
                continue;
            }
            let turns = |i: usize, u: usize| start[u].wrapping_add(steps[u].wrapping_mul(i as u32)) as f32 * TURN;
            let level = |i: usize| from + grow * (i + 1) as f32;
            let mut out = [[0.0f32; L]; WIDE];
            if o == OPERATORS - 1 && self.feedback > 0.0 {
                let [mut a, mut b]: [[f32; L]; 2] = std::array::from_fn(|k| std::array::from_fn(|u| v.back[u][k]));
                for (i, y) in out[..m].iter_mut().enumerate() {
                    let x = std::array::from_fn(|u| sine(turns(i, u) + (a[u] + b[u]) * 0.5 * self.feedback));
                    (a, b) = (x, a);
                    *y = x.map(|x| x * level(i));
                }
                (0..L).for_each(|u| v.back[u] = [a[u], b[u]]);
            } else {
                for (i, (y, by)) in out[..m].iter_mut().zip(&moved[o]).enumerate() {
                    let level = level(i);
                    for u in 0..L {
                        y[u] = sine(turns(i, u) + by[u]) * level;
                    }
                }
            }
            let add = |to: &mut [[f32; L]; WIDE]| to.as_flattened_mut().iter_mut().zip(out.as_flattened()).for_each(|(to, y)| *to += y);
            if self.targets[o] == 0 {
                add(&mut heard);
            }
            for (to, moved) in moved.iter_mut().enumerate().take(o) {
                if self.targets[o] & (1 << to) != 0 {
                    add(moved);
                }
            }
        }
        for (out, gains) in wet.iter_mut().zip(gains) {
            for (y, heard) in out[..m].iter_mut().zip(&heard) {
                *y = (0..L).map(|u| heard[u] * gains[u]).sum();
            }
        }
    }
}

/// Un trozo de una voz: de 1 a `CHUNK` muestras.
fn render(v: &mut Voice, p: &[f64; PARAMS], rate: f64, tune: f64, l: &mut [f32], r: &mut [f32]) {
    let n = l.len();
    let m = n * OVER;
    let seconds = n as f64 / rate;
    let first = v.age == 0.0;

    if v.cut_left <= 0.0 {
        v.kill();
    }
    if v.key_left <= 0.0 && !v.released {
        v.released = true;
        v.envelopes.iter_mut().for_each(Envelope::release);
    }
    v.cut_left -= n as f64;
    v.key_left -= n as f64;

    let entered = if p[LFO_FADE] > 0.0 { (v.age / p[LFO_FADE]).min(1.0) } else { 1.0 };
    let wobble = entered * sine(v.lfo as f32) as f64;
    v.lfo = (v.lfo + p[LFO_RATE] * seconds).fract();
    v.age += seconds;
    // Bajan desde el nivel puesto, en vez de pasar por encima.
    let dip = |depth: f64| 1.0 - depth * 0.5 * (entered - wobble);
    if v.glided < 1.0 {
        v.glided = if p[GLIDE] > 0.0 { (v.glided + seconds / p[GLIDE]).min(1.0) } else { 1.0 };
    }
    let note = v.note + tune + v.glide * (1.0 - v.glided) + wobble * p[LFO_PITCH];
    let pitch = hertz(note);

    let targets = &ALGORITHMS[(p[ALGORITHM] as usize).min(ALGORITHMS.len() - 1)];
    // Lo agudo, con menos: si no, chilla.
    let bright = p[BRIGHT] * exp2(-p[TRACKING] * (note - 60.0) / 12.0).min(4.0) * dip(p[LFO_TONE]);
    let mut steps = [0.0f64; OPERATORS];
    let mut levels = [0.0f32; OPERATORS];
    let mut over = true;
    for o in 0..OPERATORS {
        let p = &p[o * PER_OPERATOR..][..PER_OPERATOR];
        let level = v.envelopes[o].advance(&p[ENVELOPE..], seconds);
        steps[o] = pitch * p[RATIO] * exp2(p[FINE] / 1200.0) / (rate * OVER as f64);
        // Más agudo de lo que cabe: callado.
        let fits = if steps[o] < 0.49 { 1.0 } else { 0.0 };
        let force = 1.0 - p[FORCE] + p[FORCE] * v.velocity;
        levels[o] = (level * force * fits * if targets[o] == 0 { p[LEVEL] } else { p[LEVEL] * p[LEVEL] * DEPTH * bright }) as f32;
        if targets[o] == 0 {
            let done = match v.envelopes[o].stage {
                Stage::Done => true,
                Stage::Sustain => p[ENVELOPE + 2] <= 0.0,
                _ => p[LEVEL] <= 0.0,
            };
            over &= done;
        }
    }
    if first {
        // Los que mueven a otros empiezan ya donde les toca: su ataque es parte del golpe.
        v.levels = std::array::from_fn(|o| if targets[o] == 0 { 0.0 } else { levels[o] });
    }

    let unison = (p[VOICES] as usize).clamp(1, MAX_UNISON);
    let wide = unison > 1 && p[SPREAD] > 0.0;
    let mut wet = [[0.0f32; WIDE]; 2];
    let bank = Bank {
        targets, steps, m, feedback: (p[FEEDBACK] * p[FEEDBACK] * SELF) as f32, levels: std::array::from_fn(|o| (v.levels[o], levels[o])),
    };
    let sides: [f64; MAX_UNISON] = std::array::from_fn(|u| if u < unison && unison > 1 { 2.0 * u as f64 / (unison - 1) as f64 - 1.0 } else { 0.0 });
    let detuned = sides.map(|side| if side == 0.0 { 1.0 } else { exp2(side * p[DETUNE] / 1200.0) });
    // Los sitios sin copia calculan lo mismo, y no se oyen.
    let gains = [-1.0, 1.0].map(|way| std::array::from_fn(|u| if u < unison { (1.0 + way * sides[u] * p[SPREAD]).min(1.0) as f32 } else { 0.0 }));
    let wet_sides = &mut wet[..if wide { 2 } else { 1 }];
    match unison {
        1 => bank.run::<1>(v, &detuned, &gains, wet_sides),
        2 => bank.run::<2>(v, &detuned, &gains, wet_sides),
        _ => bank.run::<MAX_UNISON>(v, &detuned, &gains, wet_sides),
    }
    v.levels = levels;

    let mut faded = 1.0;
    if let Some(left) = &mut v.fade {
        *left = (*left - seconds / DECLICK).max(0.0);
        faded = *left * *left * (3.0 - 2.0 * *left);
    }
    let level = HEADROOM / (unison as f64).sqrt() * from_db(p[OUTPUT]) * dip(p[LFO_LEVEL]) * faded;
    let to = [1.0 - v.pan, 1.0 + v.pan].map(|g| (g.min(1.0) * level) as f32);
    if first {
        v.gains = to;
    }
    let mut thin = [[0.0f32; CHUNK]; 2];
    for ((thin, wet), half) in thin.iter_mut().zip(&wet).zip(&mut v.halves).take(if wide { 2 } else { 1 }) {
        for (y, x) in thin[..n].iter_mut().zip(wet.chunks_exact(OVER)) {
            // El resto diminuto evita los números denormales cuando ya no queda nada.
            *y = half.down([x[0] + 1e-18, x[1] + 1e-18]);
        }
    }
    if !wide {
        thin[1] = thin[0];
        v.halves[1] = v.halves[0].clone();
    }
    for ((out, thin), (now, to)) in [l, r].into_iter().zip(&thin).zip(v.gains.iter_mut().zip(to)) {
        let step = (to - *now) / n as f32;
        for (i, (y, x)) in out.iter_mut().zip(thin).enumerate() {
            *y += x * (*now + step * (i + 1) as f32);
        }
        *now = to;
    }
    if over || faded == 0.0 {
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

impl Instrument for Fm {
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
        *v = Voice {
            active: true, id: n.id, order: self.counter, start_frame: (n.when * self.rate).round(), key_left: (n.key * self.rate).round(),
            note: n.note, velocity: n.velocity, pan: n.pan, ..Voice::idle()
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
                render(v, &self.params, self.rate, self.tune, &mut l[from..], &mut r[from..]);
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

    /// Solo suena el primero, sin que nadie lo mueva y con la tecla puesta.
    fn fm(changes: &[(usize, f64)]) -> Fm {
        let mut m = Fm::new(SR);
        for o in 0..OPERATORS {
            for (i, x) in [(RATIO, 1.0), (LEVEL, if o == 0 { 1.0 } else { 0.0 }), (ENVELOPE, 0.001), (ENVELOPE + 1, 0.1), (ENVELOPE + 2, 1.0), (ENVELOPE + 3, 0.05)] {
                m.set_param(o * PER_OPERATOR + i, x);
            }
        }
        for &(i, x) in [(BRIGHT, 1.0), (VOICES, 1.0)].iter().chain(changes) {
            m.set_param(i, x);
        }
        m
    }
    const fn op(n: usize, param: usize) -> usize {
        (n - 1) * PER_OPERATOR + param
    }

    /// La 81 suena a 880 Hz.
    fn note(id: f64, note: f64) -> SynthNote {
        SynthNote { id, when: 0.0, key: f64::INFINITY, note, velocity: 1.0, pan: 0.0, say: 0.0 }
    }

    fn run_blocks(m: &mut Fm, from: usize, frames: usize, block: usize) -> [Vec<f32>; 2] {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(block).zip(r.chunks_mut(block)).enumerate() {
            m.process(l, r, (from + b * block) as f64);
        }
        [l, r]
    }
    fn run(m: &mut Fm, from: usize, frames: usize) -> Vec<f32> {
        let [l, _] = run_blocks(m, from, frames, 128);
        l
    }

    /// Lo que hay a esa frecuencia, en amplitud.
    fn at(x: &[f32], freq: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (i, x) in x.iter().enumerate() {
            let (s, c) = (TAU * freq * i as f64 / SR).sin_cos();
            re += *x as f64 * c;
            im += *x as f64 * s;
        }
        2.0 * (re * re + im * im).sqrt() / x.len() as f64
    }

    /// Una nota ya asentada, 0,5 s justos.
    fn held(changes: &[(usize, f64)], key: f64) -> Vec<f32> {
        let mut m = fm(changes);
        m.note_on(&note(1.0, key));
        run(&mut m, 0, 4800);
        run(&mut m, 4800, 24000)
    }

    /// Función de Bessel de primera especie, por su integral.
    fn bessel(n: f64, x: f64) -> f64 {
        (0..2000).map(|i| (i as f64 + 0.5) * std::f64::consts::PI / 2000.0).map(|t| (n * t - x * t.sin()).cos()).sum::<f64>() / 2000.0
    }

    #[test]
    fn the_quick_sine_is_a_sine() {
        for i in -4000..4000 {
            let x = i as f32 / 997.0;
            assert!((sine(x) as f64 - (x as f64 * TAU).sin()).abs() < 1e-5, "{x}");
        }
    }

    #[test]
    fn one_operator_alone_is_pure_and_in_tune() {
        let x = held(&[], 81.0);
        assert!((at(&x, 880.0) - HEADROOM).abs() < 2e-3);
        for h in 2..20 {
            assert!(at(&x, 880.0 * h as f64) < 2e-5, "{h}");
        }
        // La proporción y lo fino mueven el tono; más alto de lo que cabe, calla.
        assert!((at(&held(&[(op(1, RATIO), 3.0)], 81.0), 2640.0) - HEADROOM).abs() < 2e-3);
        assert!((at(&held(&[(op(1, FINE), 1200.0)], 81.0), 1760.0) - HEADROOM).abs() < 2e-3);
        assert!(held(&[(op(1, RATIO), 60.0)], 81.0).iter().all(|x| x.abs() < 1e-9));
    }

    #[test]
    fn modulation_gives_the_sidebands_of_the_books() {
        // Un índice de TAU * DEPTH * nivel²; con proporción 2, bandas en 1, 3 y 5 veces.
        let level = 0.4;
        let index = TAU * DEPTH * level * level;
        let x = held(&[(op(2, LEVEL), level), (op(2, RATIO), 2.0)], 81.0);
        // Las que pasan por debajo de cero vuelven con el signo cambiado y se suman a las de arriba.
        for (h, want) in [(1.0, bessel(0.0, index) + bessel(1.0, index)), (3.0, bessel(1.0, index) - bessel(2.0, index)), (5.0, bessel(2.0, index) + bessel(3.0, index))] {
            assert!((at(&x, 880.0 * h) - want.abs() * HEADROOM).abs() < 4e-3, "{h}: {} {}", at(&x, 880.0 * h), want * HEADROOM);
        }
        assert!(at(&x, 1760.0) < 1e-4);
    }

    #[test]
    fn each_algorithm_connects_what_it_says() {
        // El que mueve, con proporción 7: se nota si llega a lo que se oye, que es lo que hay fuera de los múltiplos bajos.
        let noisy = |algorithm: usize, mover: usize, target: usize| {
            let mut changes = vec![(ALGORITHM, algorithm as f64), (op(1, LEVEL), 0.0)];
            changes.extend([(op(target, LEVEL), 1.0), (op(mover, LEVEL), 0.35), (op(mover, RATIO), 7.0)]);
            at(&held(&changes, 69.0), 440.0 * 6.0) > 0.01
        };
        for (a, targets) in ALGORITHMS.iter().enumerate() {
            for mover in 2..=OPERATORS {
                for target in (1..mover).filter(|t| targets[t - 1] == 0) {
                    assert_eq!(noisy(a, mover, target), targets[mover - 1] & (1 << (target - 1)) != 0, "{a}: {mover} a {target}");
                }
            }
            // Nadie mueve a uno que va detrás, y el primero siempre se oye.
            assert!(targets.iter().enumerate().all(|(o, t)| *t < 1 << o) && targets[0] == 0);
        }
    }

    #[test]
    fn feedback_goes_from_a_sine_towards_a_saw() {
        let harmonics = |feedback: f64| {
            let x = held(&[(ALGORITHM, 7.0), (op(1, LEVEL), 0.0), (op(4, LEVEL), 1.0), (FEEDBACK, feedback)], 69.0);
            [2.0, 3.0, 4.0].map(|h| at(&x, 440.0 * h) / at(&x, 440.0))
        };
        assert!(harmonics(0.0).iter().all(|h| *h < 1e-4));
        let [two, three, four] = harmonics(0.8);
        assert!(two > 0.25 && three > 0.1 && four > 0.05 && two > three && three > four, "{two} {three} {four}");
    }

    #[test]
    fn high_and_bright_notes_do_not_fold_back() {
        // Con todo a tope, nada por debajo de la fundamental.
        let x = held(&[(op(2, LEVEL), 0.45), (op(2, RATIO), 3.0)], 93.0);
        for freq in [150.0, 400.0, 777.0, 1100.0] {
            assert!(at(&x, freq) < 1.5e-3, "{freq}: {}", at(&x, freq));
        }
    }

    #[test]
    fn velocity_brightens_as_much_as_each_operator_says() {
        let side = |force: f64, velocity: f64| {
            let mut m = fm(&[(op(2, LEVEL), 0.3), (op(2, RATIO), 2.0), (op(2, FORCE), force)]);
            m.note_on(&SynthNote { velocity, ..note(1.0, 81.0) });
            run(&mut m, 0, 4800);
            let x = run(&mut m, 4800, 24000);
            (at(&x, 880.0), at(&x, 2640.0))
        };
        assert!((side(0.0, 0.3).1 - side(0.0, 1.0).1).abs() < 1e-4);
        assert!(side(1.0, 0.3).1 < side(1.0, 1.0).1 * 0.5);
        // El que se oye tiene la fuerza a cero en esta prueba: no baja.
        assert!(side(1.0, 0.3).0 > 0.3);
    }

    #[test]
    fn brightness_and_tracking_move_the_modulators() {
        let side = |changes: &[(usize, f64)], key: f64| {
            let base = [(op(2, LEVEL), 0.3), (op(2, RATIO), 2.0)];
            let x = held(&[&base[..], changes].concat(), key);
            at(&x, 440.0 * 2f64.powf((key - 69.0) / 12.0) * 3.0)
        };
        assert!(side(&[(BRIGHT, 0.0)], 69.0) < 1e-4);
        assert!(side(&[(BRIGHT, 0.5)], 69.0) < side(&[], 69.0) * 0.75);
        assert!((side(&[], 93.0) - side(&[], 57.0)).abs() < 2e-3);
        assert!(side(&[(TRACKING, 1.0)], 93.0) < side(&[(TRACKING, 1.0)], 57.0) * 0.3);
    }

    #[test]
    fn it_ends_when_what_is_heard_ends() {
        // El que mueve tiene una relajación eterna: no cuenta.
        let mut m = fm(&[(op(2, LEVEL), 0.3), (op(2, ENVELOPE + 3), 20.0)]);
        m.note_on(&note(1.0, 69.0));
        run(&mut m, 0, 4800);
        m.note_off(1.0, 0.0);
        let x = run(&mut m, 4800, 4800);
        assert!(m.silent() && x[4000..].iter().all(|x| *x == 0.0));
        // Sin sostenido, se acaba con la tecla puesta.
        let mut m = fm(&[(op(1, ENVELOPE + 2), 0.0)]);
        m.note_on(&note(1.0, 69.0));
        run(&mut m, 0, 9600);
        assert!(m.silent());
    }

    #[test]
    fn nothing_clicks_when_a_note_starts_ends_or_is_cut() {
        let mut m = fm(&[(MONO, 1.0)]);
        // 110 Hz: lo que cambia de una muestra a otra es poco.
        m.note_on(&note(1.0, 45.0));
        let mut x = run(&mut m, 0, 4800);
        m.note_on(&SynthNote { when: 0.1, ..note(2.0, 45.0) });
        x.extend(run(&mut m, 4800, 4800));
        m.stop_all();
        x.extend(run(&mut m, 9600, 4800));
        let step = x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        assert!(step < 0.02, "{step}");
        assert!(m.silent());
    }

    #[test]
    fn unison_opens_to_the_sides_and_keeps_the_level() {
        let mut m = fm(&[(VOICES, 4.0), (DETUNE, 12.0), (SPREAD, 1.0)]);
        m.note_on(&note(1.0, 69.0));
        let [l, r] = run_blocks(&mut m, 0, 48000, 128);
        let rms = |x: &[f32]| (x.iter().map(|x| (x * x) as f64).sum::<f64>() / x.len() as f64).sqrt();
        assert!(l.iter().zip(&r).any(|(a, b)| (a - b).abs() > 0.1));
        let one = rms(&held(&[], 69.0));
        assert!((0.5..1.2).contains(&(rms(&l) / one)), "{}", rms(&l) / one);
        // Sin apertura, los dos lados iguales.
        let mut m = fm(&[(VOICES, 3.0), (DETUNE, 12.0)]);
        m.note_on(&note(1.0, 69.0));
        let [l, r] = run_blocks(&mut m, 0, 4800, 128);
        assert!(l == r);
    }

    #[test]
    fn the_lfo_moves_pitch_level_and_tone() {
        let range = |x: &[f32]| {
            let peaks: Vec<f32> = x.chunks(480).map(|c| c.iter().fold(0.0f32, |a, x| a.max(x.abs()))).collect();
            peaks.iter().fold(0.0f32, |a, x| a.max(*x)) - peaks.iter().fold(1.0f32, |a, x| a.min(*x))
        };
        assert!(range(&held(&[(LFO_RATE, 5.0)], 69.0)) < 0.01);
        assert!(range(&held(&[(LFO_RATE, 5.0), (LFO_LEVEL, 1.0)], 69.0)) > 0.3);
        let clean = at(&held(&[(LFO_RATE, 5.0)], 69.0), 440.0);
        assert!(at(&held(&[(LFO_RATE, 5.0), (LFO_PITCH, 1.0)], 69.0), 440.0) < clean * 0.6);
    }

    #[test]
    fn the_block_size_does_not_matter() {
        let play = |block: usize| {
            let mut m = fm(&[(ALGORITHM, 2.0), (op(2, LEVEL), 0.4), (op(3, LEVEL), 0.3), (op(4, LEVEL), 0.5), (FEEDBACK, 0.6), (VOICES, 3.0), (DETUNE, 9.0), (SPREAD, 0.7),
                (LFO_RATE, 4.0), (LFO_PITCH, 0.3), (GLIDE, 0.1)]);
            for i in 0..3 {
                m.note_on(&SynthNote { when: i as f64 * 0.1, key: 0.15, ..note(i as f64, 57.0 + 4.0 * i as f64) });
            }
            run_blocks(&mut m, 0, 24000, block)
        };
        assert!(play(16) == play(480));
    }

    #[test]
    #[ignore]
    fn cost() {
        let mut m = fm(&[(op(2, LEVEL), 0.4), (op(3, LEVEL), 0.3), (op(4, LEVEL), 0.5), (FEEDBACK, 0.6), (LFO_RATE, 4.0), (LFO_PITCH, 0.3)]);
        for i in 0..32 {
            m.note_on(&note(i as f64, 40.0 + i as f64));
        }
        let start = std::time::Instant::now();
        run(&mut m, 0, 480_000);
        eprintln!("32 voces: {:.2} % de un núcleo", start.elapsed().as_secs_f64() * 10.0);
    }
}
