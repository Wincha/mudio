//! Sintetizador de percusión: un cuerpo de dos osciladores cuyo tono cae, ruido filtrado que puede dar varios golpes seguidos,
//! seis cuadradas que no casan entre sí para lo metálico, y un clic. De ahí salen cajas, palmas, charles, platos, toms y
//! lo demás. Cada nota corta a la suya anterior y deja sonar a las otras.

use crate::fx::distortion::Shaper;
use crate::fx::filters::HalfBand;
use crate::instrument::{Instrument, SynthNote};
use crate::kick::{left, saturate};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::slide::{Slide, Slides};
use crate::synth::{next, Output, Svf};
use crate::math::{exp2, from_db};
use std::f64::consts::{PI, SQRT_2, TAU};

// El orden tiene que coincidir con `core/drum.ts`.
const BODY: usize = 0;
const SHAPE: usize = 1;
const FREQ: usize = 2;
const RATIO: usize = 3;
const SECOND: usize = 4;
const SWEEP: usize = 5;
const DROP: usize = 6;
const BODY_DECAY: usize = 7;
const NOISE: usize = 8;
const FILTER: usize = 9;
const NOISE_FREQ: usize = 10;
const RESONANCE: usize = 11;
const NOISE_ATTACK: usize = 12;
const NOISE_DECAY: usize = 13;
const HITS: usize = 14;
const GAP: usize = 15;
const WIDTH: usize = 16;
const METAL: usize = 17;
const METAL_FREQ: usize = 18;
const CLASH: usize = 19;
const METAL_CUT: usize = 20;
const METAL_DECAY: usize = 21;
const CLICK: usize = 22;
const DRIVE: usize = 23;
const DRIVE_SHAPE: usize = 24;
const LOW_CUT: usize = 25;
const TONE: usize = 26;
const MODE: usize = 27;
const RELEASE: usize = 28;
const OUTPUT: usize = 29;
pub const PARAMS: usize = 30;

/// Los que no se pueden mover poco a poco.
const fn is_smooth(param: usize) -> bool {
    !matches!(param, SHAPE | FILTER | HITS | DRIVE_SHAPE | MODE)
}

const VOICES: usize = 24;
/// Muestras entre una puesta al día de tono y envolventes y la siguiente, y las que se calculan por cada una.
const CHUNK: usize = 16;
const OVER: usize = 2;
const WIDE: usize = CHUNK * OVER;
/// Segundos del fundido al cortar un golpe con otro.
const DECLICK: f64 = 0.004;
/// Nota en la que todo suena a su frecuencia.
const ROOT: f64 = 60.0;
/// Las cuadradas de lo metálico: casadas, como una nota, y sin casar, como un plato.
const PURE: [f64; 6] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0];
const CLASHING: [f64; 6] = [1.0, 1.483, 1.932, 2.546, 2.63, 3.897];
const CLICK_TIME: f64 = 0.002;

#[derive(Clone)]
struct Voice {
    active: bool,
    started: bool,
    id: f64,
    order: u64,
    start_frame: f64,
    key_left: f64,
    cut_left: f64,
    fade: Option<f64>,
    /// Segundos que llevaba al soltar la tecla.
    released: f64,
    note: f64,
    gain: [f32; 2],
    age: f64,
    /// Fases en vueltas, y lo que avanza el cuerpo en cada muestra.
    body: [f64; 2],
    step: f64,
    metal: [f64; 6],
    click: f64,
    seed: u32,
    /// Niveles al final del trozo anterior.
    levels: Levels,
    noise: Svf,
    metal_cut: [Svf; 2],
    shapers: [Shaper; 2],
    ends: [Svf; 2],
    halves: [HalfBand; 2],
}

#[derive(Clone, Copy, Default)]
struct Levels {
    body: f64,
    noise: f64,
    metal: f64,
    click: f64,
    out: f64,
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY, fade: None, released: f64::INFINITY,
            note: ROOT, gain: [1.0; 2], age: 0.0, body: [0.0; 2], step: 0.0,
            // Cada una por su sitio: juntas darían un golpe de más al empezar.
            metal: [0.0, 0.37, 0.71, 0.13, 0.55, 0.89], click: 0.0, seed: 1, levels: Levels::default(), noise: Svf::default(),
            metal_cut: Default::default(), shapers: Default::default(), ends: Default::default(), halves: Default::default(),
        }
    }

    fn kill(&mut self) {
        if self.started {
            self.fade.get_or_insert(1.0);
        } else {
            self.active = false;
        }
    }
}

/// El nivel del ruido: sus golpes seguidos, que son de una palma, y el último, que es el que se queda.
fn noise_level(p: &[f64; PARAMS], age: f64) -> f64 {
    let last = (p[HITS] - 1.0).max(0.0) * p[GAP];
    if age < last {
        return left(age % p[GAP], p[GAP]).powi(2);
    }
    let age = age - last;
    // Tras otros golpes ya está sonando: no tiene que entrar.
    if last == 0.0 && age < p[NOISE_ATTACK] {
        return age / p[NOISE_ATTACK];
    }
    left(age - if last == 0.0 { p[NOISE_ATTACK] } else { 0.0 }, p[NOISE_DECAY]).powi(3)
}

fn levels(p: &[f64; PARAMS], age: f64, released: f64) -> Levels {
    // Hasta dónde llega lo más largo de lo que suena.
    let noise_end = (p[HITS] - 1.0).max(0.0) * p[GAP] + p[NOISE_ATTACK] + p[NOISE_DECAY];
    let end = [(p[BODY], p[BODY_DECAY]), (p[NOISE], noise_end), (p[METAL], p[METAL_DECAY]), (p[CLICK], CLICK_TIME)].iter()
        .filter(|(level, _)| *level > 0.0).fold(0.0f64, |a, (_, end)| a.max(*end));
    let out = if age >= end { 0.0 } else { left(age - released, p[RELEASE]) };
    Levels {
        body: p[BODY] * left(age, p[BODY_DECAY]).powi(3), noise: p[NOISE] * noise_level(p, age), metal: p[METAL] * left(age, p[METAL_DECAY]).powi(3),
        click: p[CLICK] * left(age, CLICK_TIME), out: out * out,
    }
}

/// Lo que hay que quitarle a un salto de una forma recta para que no meta ruido: `t`, la fase; `step`, lo que avanza.
#[inline(always)]
fn blep(t: f64, step: f64) -> f64 {
    if t < step {
        let x = t / step;
        x + x - x * x - 1.0
    } else if t > 1.0 - step {
        let x = (t - 1.0) / step;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}

#[inline(always)]
fn square(t: f64, step: f64) -> f64 {
    let half = if t < 0.5 { t + 0.5 } else { t - 0.5 };
    (if t < 0.5 { 1.0 } else { -1.0 }) + blep(t, step) - blep(half, step)
}

#[inline(always)]
fn body(shape: usize, t: f64, step: f64) -> f64 {
    match shape {
        0 => (t * TAU).sin(),
        1 => 1.0 - 4.0 * ((t + 0.75).fract() - 0.5).abs(),
        _ => 0.7 * square(t, step),
    }
}

pub struct Drum {
    rate: f64,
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
    seed: u32,
    /// Primer frame del próximo bloque.
    now: f64,
}

impl Drum {
    pub fn new(rate: f64) -> Self {
        Drum {
            rate, voices: vec![Voice::idle(); VOICES], params: [0.0; PARAMS], targets: [0.0; PARAMS],
            smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(), tune: 0.0, polyphony: 0, gains: [1.0; 2], target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32, counter: 0, seed: 0x9e37_79b9, now: 0.0,
        }
    }

    fn silent(&self) -> bool {
        self.voices.iter().all(|v| !v.active)
    }

    /// Un golpe corta al anterior de su misma nota y, si no caben más, a los más antiguos.
    fn start(&mut self, index: usize) {
        let note = self.voices[index].note;
        self.voices.iter_mut().filter(|v| v.active && v.started && v.note == note).for_each(Voice::kill);
        if self.polyphony > 0 {
            let on = |v: &Voice| v.active && v.started && v.fade.is_none();
            for _ in self.polyphony - 1..self.voices.iter().filter(|v| on(v)).count() {
                if let Some(oldest) = self.voices.iter_mut().filter(|v| on(v)).min_by_key(|v| v.order) {
                    oldest.kill();
                }
            }
        }
        self.voices[index].started = true;
    }

    /// Un trozo de un golpe: de 1 a `CHUNK` muestras.
    fn render(&mut self, index: usize, l: &mut [f32], r: &mut [f32]) {
        let (p, v) = (&self.params, &mut self.voices[index]);
        let n = l.len();
        let m = n * OVER;
        let seconds = n as f64 / self.rate;
        let fast = self.rate * OVER as f64;

        if v.cut_left <= 0.0 {
            v.kill();
        }
        if v.key_left <= 0.0 && p[MODE] >= 0.5 && v.released == f64::INFINITY {
            v.released = v.age;
        }
        v.cut_left -= n as f64;
        v.key_left -= n as f64;
        let up = exp2((v.note + self.tune - ROOT) / 12.0);
        let pitch = |age: f64| (p[FREQ] * up * exp2(p[SWEEP] * left(age, p[DROP]).powi(4) / 12.0)).min(18000.0) / fast;
        if v.age == 0.0 {
            v.levels = levels(p, 0.0, v.released);
            v.step = pitch(0.0);
        }
        v.age += seconds;
        let mut to = levels(p, v.age, v.released);
        if let Some(left) = &mut v.fade {
            *left = (*left - seconds / DECLICK).max(0.0);
            to.out *= *left * *left * (3.0 - 2.0 * *left);
        }
        let from = v.levels;
        let each = 1.0 / m as f64;
        let at = |from: f64, to: f64, i: usize| from + (to - from) * each * i as f64;

        let mut wave = [[0.0f32; WIDE]; 2];
        let wide = p[NOISE] > 0.0 && p[WIDTH] > 0.0;
        if from.noise > 0.0 || to.noise > 0.0 {
            let mut other = [0.0f32; WIDE];
            let mix = (p[WIDTH] * 0.5) as f32;
            for (i, (a, b)) in wave[0][..m].iter_mut().zip(&mut other).enumerate() {
                let level = at(from.noise, to.noise, i) as f32;
                *a = next(&mut v.seed) as i32 as f32 * (1.0 / 2147483648.0) * level;
                if wide {
                    *b = next(&mut v.seed) as i32 as f32 * (1.0 / 2147483648.0) * level;
                    // Dos ruidos distintos, más o menos juntos: igual de fuertes se abra lo que se abra.
                    let (x, y) = (*a, *b);
                    let norm = 1.0 / ((1.0 - mix) * (1.0 - mix) + mix * mix).sqrt();
                    (*a, *b) = ((x * (1.0 - mix) + y * mix) * norm, (y * (1.0 - mix) - x * mix) * norm);
                }
            }
            wave[1] = other;
            let output = match p[FILTER] as usize {
                0 => Output::Low,
                1 => Output::Band,
                _ => Output::High,
            };
            let g = (PI * (p[NOISE_FREQ] * up).min(self.rate * 0.45) / fast).tan() as f32;
            let k = SQRT_2 * exp2(p[RESONANCE] * -4.058_893_689_053_568);
            let [a, b] = &mut wave;
            v.noise.process([&mut a[..m], if wide { &mut b[..m] } else { &mut [] }], g, k as f32, output);
        }

        let mut middle = [0.0f32; WIDE];
        if from.body > 0.0 || to.body > 0.0 || from.click > 0.0 {
            let shape = p[SHAPE] as usize;
            let turn = (pitch(v.age) - v.step) * each;
            for (i, y) in middle[..m].iter_mut().enumerate() {
                let level = at(from.body, to.body, i);
                let second = v.step * p[RATIO];
                let mut x = body(shape, v.body[0], v.step);
                if p[SECOND] > 0.0 {
                    x = x * (1.0 - p[SECOND] * 0.5) + if second < 0.5 { body(shape, v.body[1], second) * p[SECOND] * 0.5 } else { 0.0 };
                }
                let tick = at(from.click, to.click, i);
                let tick = if tick > 0.0 { (v.click * TAU).cos() * tick } else { 0.0 };
                *y = (x * level + tick) as f32;
                v.body[0] = (v.body[0] + v.step).fract();
                v.body[1] = (v.body[1] + second).fract();
                v.click = (v.click + 2500.0 / fast).fract();
                v.step += turn;
            }
        }
        if from.metal > 0.0 || to.metal > 0.0 {
            let mut metal = [0.0f32; WIDE];
            for ((phase, pure), clashing) in v.metal.iter_mut().zip(PURE).zip(CLASHING) {
                let step = p[METAL_FREQ] * up * (pure + (clashing - pure) * p[CLASH]) / fast;
                if step > 0.24 {
                    continue;
                }
                for y in &mut metal[..m] {
                    *y += square(*phase, step) as f32;
                    *phase += step;
                    if *phase >= 1.0 {
                        *phase -= 1.0;
                    }
                }
            }
            let g = (PI * p[METAL_CUT].min(self.rate * 0.45) / fast).tan() as f32;
            // Dos seguidos: 24 dB por octava, sin realzar el corte.
            let [first, second] = &mut v.metal_cut;
            first.process([&mut metal[..m], &mut []], g, 0.7654, Output::High);
            second.process([&mut metal[..m], &mut []], g, 1.8478, Output::High);
            for (i, (y, x)) in middle[..m].iter_mut().zip(metal).enumerate() {
                *y += x * at(from.metal, to.metal, i) as f32 * 0.3;
            }
        }

        let sides = if wide { 2 } else { 1 };
        let g = |freq: f64| (PI * freq.min(self.rate * 0.45) / fast).tan() as f32;
        for (wave, shaper) in wave.iter_mut().zip(&mut v.shapers).take(sides) {
            // El resto diminuto evita los números denormales cuando ya no queda nada.
            wave[..m].iter_mut().zip(middle).for_each(|(y, x)| *y += x + 1e-18);
            saturate(shaper, &mut wave[..m], p[DRIVE], p[DRIVE_SHAPE] as usize);
        }
        let [a, b] = &mut wave;
        let [low, high] = &mut v.ends;
        low.process([&mut a[..m], if wide { &mut b[..m] } else { &mut [] }], g(p[LOW_CUT]), SQRT_2 as f32, Output::High);
        high.process([&mut a[..m], if wide { &mut b[..m] } else { &mut [] }], g(p[TONE]), SQRT_2 as f32, Output::Low);

        let output = from_db(p[OUTPUT]);
        let (start, end) = ((from.out * output) as f32, (to.out * output) as f32);
        let grow = (end - start) / n as f32;
        let mut thin = [[0.0f32; CHUNK]; 2];
        for ((thin, wave), half) in thin.iter_mut().zip(&wave).zip(&mut v.halves).take(sides) {
            for (i, (y, x)) in thin[..n].iter_mut().zip(wave.chunks_exact(OVER)).enumerate() {
                *y = half.down([x[0], x[1]]) * (start + grow * (i + 1) as f32);
            }
        }
        if !wide {
            thin[1] = thin[0];
        }
        for ((side, thin), gain) in [l, r].into_iter().zip(&thin).zip(v.gain) {
            side.iter_mut().zip(thin).for_each(|(y, x)| *y += x * gain);
        }
        v.levels = to;
        if to.out == 0.0 {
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

impl Instrument for Drum {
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
        self.polyphony = voices;
    }

    fn set_gains(&mut self, left: f32, right: f32) {
        self.target_gains = [left, right];
        if self.silent() {
            self.gains = self.target_gains;
        }
    }

    fn note_on(&mut self, n: &SynthNote) {
        // Hueco libre o, si no hay, el golpe más antiguo.
        let Some(v) = self.voices.iter_mut().min_by_key(|v| if v.active { v.order + 1 } else { 0 }) else { return };
        *v = Voice {
            active: true, id: n.id, order: self.counter, start_frame: (n.when * self.rate).round(), key_left: (n.key * self.rate).round(), note: n.note,
            gain: [1.0 - n.pan, 1.0 + n.pan].map(|g| (n.velocity * g.min(1.0)) as f32), seed: next(&mut self.seed) | 1, ..Voice::idle()
        };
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
            for (i, (now, to)) in self.params.iter_mut().zip(self.targets).enumerate() {
                if is_smooth(i) && *now != to {
                    *now += (to - *now) * self.smooth;
                    if (to - *now).abs() <= to.abs() * 1e-5 + 1e-7 {
                        *now = to;
                    }
                }
            }
            for i in 0..VOICES {
                let v = &self.voices[i];
                if v.active && !v.started && v.start_frame < end {
                    self.start(i);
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

    /// Todo callado menos lo que se diga.
    fn drum(changes: &[(usize, f64)]) -> Drum {
        let mut d = Drum::new(SR);
        let base = [(FREQ, 200.0), (RATIO, 1.5), (DROP, 0.05), (BODY_DECAY, 0.5), (NOISE_FREQ, 5000.0), (NOISE_ATTACK, 0.0), (NOISE_DECAY, 0.2), (HITS, 1.0), (GAP, 0.012),
            (METAL_FREQ, 400.0), (CLASH, 1.0), (METAL_CUT, 6000.0), (METAL_DECAY, 0.2), (LOW_CUT, 10.0), (TONE, 20000.0), (RELEASE, 0.02), (FILTER, 2.0)];
        for &(i, x) in base.iter().chain(changes) {
            d.set_param(i, x);
        }
        d
    }

    fn hit(when: f64, note: f64) -> SynthNote {
        SynthNote { id: note, when, key: f64::INFINITY, note, velocity: 1.0, pan: 0.0, say: 0.0 }
    }

    fn run_blocks(d: &mut Drum, from: usize, frames: usize, block: usize) -> [Vec<f32>; 2] {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(block).zip(r.chunks_mut(block)).enumerate() {
            d.process(l, r, (from + b * block) as f64);
        }
        [l, r]
    }
    fn play(changes: &[(usize, f64)], note: f64, frames: usize) -> Vec<f32> {
        let mut d = drum(changes);
        d.note_on(&hit(0.0, note));
        let [l, _] = run_blocks(&mut d, 0, frames, 128);
        l
    }
    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }
    fn at(x: &[f32], freq: f64) -> f64 {
        let (re, im) = x.iter().enumerate().fold((0.0, 0.0), |(re, im), (i, x)| {
            let (s, c) = (TAU * freq * i as f64 / SR).sin_cos();
            (re + *x as f64 * c, im + *x as f64 * s)
        });
        2.0 * (re * re + im * im).sqrt() / x.len() as f64
    }

    #[test]
    fn the_body_is_in_tune_follows_the_key_and_falls() {
        let turns = |x: &[f32]| x.windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count() as i32;
        let x = play(&[(BODY, 1.0), (BODY_DECAY, 5.0)], 60.0, 24000);
        assert!((turns(&x) - 100).abs() <= 1);
        assert!((turns(&play(&[(BODY, 1.0), (BODY_DECAY, 5.0)], 72.0, 24000)) - 200).abs() <= 1);
        assert!(turns(&play(&[(BODY, 1.0), (SWEEP, 48.0)], 60.0, 2400)) > turns(&x[..2400]) + 4);
        // El otro oscilador, a su proporción.
        let two = play(&[(BODY, 1.0), (BODY_DECAY, 5.0), (SECOND, 1.0)], 60.0, 24000);
        assert!(at(&two, 300.0) > 0.3 && at(&x, 300.0) < 0.02);
    }

    #[test]
    fn it_ends_when_the_longest_part_ends() {
        for (changes, seconds) in [(vec![(BODY, 1.0)], 0.5), (vec![(NOISE, 1.0)], 0.2), (vec![(BODY, 1.0), (NOISE, 1.0)], 0.5), (vec![(METAL, 1.0), (METAL_DECAY, 0.3)], 0.3),
            (vec![(NOISE, 1.0), (HITS, 3.0), (GAP, 0.05)], 0.3), (vec![], 0.001)] {
            let mut d = drum(&changes);
            d.note_on(&hit(0.0, 60.0));
            run_blocks(&mut d, 0, ((seconds - 0.01f64).max(0.0) * SR) as usize, 128);
            assert!(!d.silent(), "{changes:?}");
            run_blocks(&mut d, (seconds * SR) as usize, 960, 128);
            assert!(d.silent(), "{changes:?}");
        }
    }

    #[test]
    fn a_clap_is_several_hits_and_a_tail() {
        let x = play(&[(NOISE, 1.0), (HITS, 4.0), (GAP, 0.01)], 60.0, 9600);
        // Al empezar cada golpe suena más que justo antes.
        for k in 1..4 {
            let start = k * 480;
            assert!(rms(&x[start..start + 120]) > 1.8 * rms(&x[start - 120..start]), "{k}");
        }
        assert!(rms(&x[1500..2400]) > 0.1 && rms(&x[6000..7200]) < rms(&x[1500..2400]));
    }

    #[test]
    fn the_filter_and_the_width_of_the_noise() {
        let bright = |filter: f64| {
            let x = play(&[(NOISE, 1.0), (NOISE_DECAY, 5.0), (FILTER, filter), (NOISE_FREQ, 1000.0)], 60.0, 24000);
            rms(&x.windows(2).map(|w| w[1] - w[0]).collect::<Vec<_>>()) / rms(&x)
        };
        assert!(bright(0.0) < bright(1.0) && bright(1.0) < bright(2.0));
        for (width, same) in [(0.0, true), (1.0, false)] {
            let mut d = drum(&[(NOISE, 1.0), (WIDTH, width)]);
            d.note_on(&hit(0.0, 60.0));
            let [l, r] = run_blocks(&mut d, 0, 4800, 128);
            assert_eq!(l == r, same);
            assert!((0.8..1.25).contains(&(rms(&l) / rms(&r))));
        }
    }

    #[test]
    fn metal_clashes_or_makes_a_note() {
        let x = |clash: f64| play(&[(METAL, 1.0), (METAL_DECAY, 5.0), (METAL_CUT, 100.0), (CLASH, clash)], 60.0, 24000);
        // Casadas, todo cae en los múltiplos; sin casar, no.
        assert!(at(&x(0.0), 800.0) > 0.05 && at(&x(1.0), 800.0) < 0.02);
        assert!(at(&x(1.0), 593.2) > 0.05 && at(&x(0.0), 593.2) < 0.01);
        // Y el corte quita lo grave.
        assert!(at(&play(&[(METAL, 1.0), (METAL_DECAY, 5.0), (CLASH, 0.0)], 60.0, 24000), 400.0) < 1e-3);
    }

    #[test]
    fn a_hit_cuts_its_own_note_and_not_the_others() {
        let mut d = drum(&[(BODY, 1.0), (BODY_DECAY, 2.0)]);
        d.note_on(&hit(0.0, 48.0));
        d.note_on(&hit(0.05, 55.0));
        d.note_on(&hit(0.1, 48.0));
        let [x, _] = run_blocks(&mut d, 0, 9600, 128);
        assert_eq!(d.voices.iter().filter(|v| v.active).count(), 2);
        assert!(x.windows(2).all(|w| (w[1] - w[0]).abs() < 0.12));
        d.set_polyphony(1);
        d.note_on(&hit(0.2, 60.0));
        run_blocks(&mut d, 9600, 4800, 128);
        assert_eq!(d.voices.iter().filter(|v| v.active).count(), 1);
        d.stop_all();
        run_blocks(&mut d, 14400, 960, 128);
        assert!(d.silent());
    }

    #[test]
    fn whole_or_while_the_key_lasts() {
        for (mode, sounds) in [(0.0, true), (1.0, false)] {
            let mut d = drum(&[(BODY, 1.0), (MODE, mode)]);
            d.note_on(&SynthNote { key: 0.05, ..hit(0.0, 60.0) });
            let [x, _] = run_blocks(&mut d, 0, 9600, 128);
            assert_eq!(rms(&x[4800..]) > 0.01, sounds);
        }
    }

    #[test]
    fn the_block_size_does_not_matter_and_everything_stays_finite() {
        let all = [(BODY, 1.0), (SHAPE, 2.0), (SECOND, 0.5), (SWEEP, 30.0), (NOISE, 1.0), (HITS, 3.0), (WIDTH, 0.8), (RESONANCE, 1.0), (METAL, 1.0), (CLICK, 1.0), (DRIVE, 30.0), (DRIVE_SHAPE, 2.0)];
        let run = |block: usize| {
            let mut d = drum(&all);
            for i in 0..6 {
                d.note_on(&hit(i as f64 * 0.05, 40.0 + 12.0 * i as f64));
            }
            run_blocks(&mut d, 0, 19200, block)
        };
        let x = run(16);
        assert!(x == run(480));
        assert!(x.iter().flatten().all(|x| x.is_finite() && x.abs() < 20.0));
    }

    #[test]
    #[ignore]
    fn cost() {
        let mut d = drum(&[(BODY, 1.0), (SECOND, 0.5), (NOISE, 1.0), (NOISE_DECAY, 20.0), (WIDTH, 1.0), (METAL, 1.0), (METAL_DECAY, 20.0), (BODY_DECAY, 20.0), (DRIVE, 6.0)]);
        for i in 0..8 {
            d.note_on(&hit(0.0, 50.0 + i as f64));
        }
        let start = std::time::Instant::now();
        run_blocks(&mut d, 0, 480_000, 128);
        eprintln!("8 golpes con todo: {:.2} % de un núcleo", start.elapsed().as_secs_f64() * 10.0);
    }
}
