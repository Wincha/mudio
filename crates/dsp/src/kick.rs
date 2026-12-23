//! Sintetizador de bombos: un cuerpo cuyo tono cae, un clic, algo de ruido y otra voz para la cola, que pasan por dos
//! etapas de saturación con un realce delante de cada una, y un recorte final. La cola se cierra aparte
//! de la pegada. Solo suena un golpe a la vez.

use crate::fx::distortion::Shaper;
use crate::fx::filters::{Biquad, HalfBand};
use crate::instrument::{Instrument, SynthNote};
use crate::slide::{Slide, Slides};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::synth::{next, Output, Svf};
use std::f64::consts::{PI, SQRT_2, TAU};

// El orden tiene que coincidir con `core/kick.ts`.
const FREQ: usize = 0;
const SWEEP: usize = 1;
const DROP: usize = 2;
const CURVE: usize = 3;
const SHAPE: usize = 4;
const HOLD: usize = 5;
const DECAY: usize = 6;
const TAIL: usize = 7;
const LENGTH: usize = 8;
const RELEASE: usize = 9;
const MODE: usize = 10;
const CLICK: usize = 11;
const CLICK_FREQ: usize = 12;
const CLICK_TIME: usize = 13;
const NOISE: usize = 14;
const NOISE_FREQ: usize = 15;
const NOISE_TIME: usize = 16;
/// Realce, su frecuencia, empuje y forma. Los de la segunda etapa van detrás.
const STAGE: usize = 17;
const PER_STAGE: usize = 4;
const SUB: usize = 25;
const LOW_CUT: usize = 26;
const TONE: usize = 27;
const OUTPUT: usize = 28;
/// Tono al que se cierra la cola, y lo que tarda en llegar a él.
const TONE_TAIL: usize = 29;
const TONE_TIME: usize = 30;
const SLIDE: usize = 31;
const BIAS: usize = 32;
const BODY: usize = 33;
const BODY_FREQ: usize = 34;
const CLIP: usize = 35;
/// Segundos que el tono aguanta arriba antes de caer.
const SWEEP_HOLD: usize = 36;
/// Voz de la cola: otro tono, que entra más tarde y pasa por la misma saturación.
const VOICE: usize = 37;
const VOICE_FREQ: usize = 38;
const VOICE_DELAY: usize = 39;
const VOICE_RISE: usize = 40;
pub const PARAMS: usize = 41;

/// Los que sonarían a clic si cambiaran de golpe. Los tiempos solo mueven la envolvente, que ya va suavizada.
const fn is_smooth(param: usize) -> bool {
    !matches!(param, SHAPE | MODE) && !(param >= STAGE && param < SUB && (param - STAGE) % PER_STAGE == 3)
}

const VOICES: usize = 16;
/// Muestras entre una puesta al día de tono y envolventes y la siguiente.
const CHUNK: usize = 16;
/// Todo se genera y se satura a cuatro veces la frecuencia de muestreo.
const OVER: usize = 4;
/// Segundos del fundido al cortar un golpe con otro.
const DECLICK: f64 = 0.005;
/// Nota en la que el cuerpo suena a su frecuencia.
const ROOT: f64 = 60.0;

#[derive(Clone)]
struct Voice {
    active: bool,
    started: bool,
    id: f64,
    order: u64,
    start_frame: f64,
    key_left: f64,
    cut_left: f64,
    /// Lo que queda del fundido, de 1 a 0, si lo están cortando.
    fade: Option<f64>,
    /// Segundos que llevaba al soltar la tecla.
    released: f64,
    note: f64,
    gain: [f32; 2],
    age: f64,
    /// Fases en vueltas, y lo que avanza el cuerpo en cada muestra.
    body: f64,
    step: f64,
    click: f64,
    voice: f64,
    seed: u32,
    /// Niveles al final del trozo anterior: cuerpo, clic, ruido, salida y voz de la cola.
    levels: [f64; 5],
    noise: Svf,
    /// Los de cada etapa y, detrás, el realce y el recorte de salida.
    peaks: [Biquad; 3],
    shapers: [Shaper; 3],
    halves: [HalfBand; 2],
    ends: [Svf; 3],
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY, fade: None,
            released: f64::INFINITY, note: ROOT, gain: [1.0; 2], age: 0.0, body: 0.0, step: 0.0, click: 0.0, voice: 0.0, seed: 0x9e37_79b9,
            levels: [0.0; 5], noise: Svf::default(), peaks: std::array::from_fn(|_| Biquad::new()), shapers: Default::default(),
            halves: Default::default(), ends: Default::default(),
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

pub struct Kick {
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
    counter: u64,
    /// Primer frame del próximo bloque.
    now: f64,
}

/// Lo que queda de algo que dura `length`, de 1 a 0.
pub(crate) fn left(age: f64, length: f64) -> f64 {
    (1.0 - age / length.max(1e-4)).clamp(0.0, 1.0)
}

pub(crate) fn from_db(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

/// Frecuencia del cuerpo a esa edad.
fn pitch(p: &[f64; PARAMS], note: f64, age: f64) -> f64 {
    // De recta a muy rápida al principio.
    let fall = left(age - p[SWEEP_HOLD], p[DROP]).powf(1.0 + 11.0 * p[CURVE]);
    (p[FREQ] * 2f64.powf((note - ROOT + p[SWEEP] * fall + p[SLIDE] * left(age, p[LENGTH])) / 12.0)).min(18000.0)
}

/// Hasta dónde deja pasar el filtro: de la pegada a la cola, por proporciones.
fn tone(p: &[f64; PARAMS], age: f64) -> f64 {
    let tail = p[TONE_TAIL].min(p[TONE]);
    tail * (p[TONE] / tail).powf(left(age, p[TONE_TIME]).powi(2))
}

/// Niveles del cuerpo, el clic, el ruido, la salida y la voz de la cola a esa edad.
fn levels(p: &[f64; PARAMS], age: f64, released: f64) -> [f64; 5] {
    let body = p[TAIL] + (1.0 - p[TAIL]) * left(age - p[HOLD], p[DECAY]).powi(3);
    // Sin cola, no hay que esperar al final.
    let silent = if p[TAIL] > 0.0 || p[VOICE] > 0.0 { f64::INFINITY } else { (p[HOLD] + p[DECAY]).max(p[CLICK_TIME]).max(p[NOISE_TIME]) };
    let end = p[LENGTH].min(silent).min(released);
    let out = left(age - end, p[RELEASE]);
    let out = if out < 1e-4 { 0.0 } else { out };
    [body, p[CLICK] * left(age, p[CLICK_TIME]).powi(3), p[NOISE] * left(age, p[NOISE_TIME]).powi(3), out * out,
        p[VOICE] * (1.0 - left(age - p[VOICE_DELAY], p[VOICE_RISE]))]
}

/// Con el empuje a cero no toca nada, y entra poco a poco.
pub(crate) fn saturate(shaper: &mut Shaper, wave: &mut [f32], db: f64, shape: usize) {
    let drive = from_db(db) as f32;
    let mix = (db / 3.0).min(1.0) as f32;
    for x in wave {
        *x += (shaper.shape(shape, *x * drive) - *x) * mix;
    }
}

impl Kick {
    pub fn new(rate: f64) -> Self {
        Kick {
            rate, voices: vec![Voice::idle(); VOICES], params: [0.0; PARAMS], targets: [0.0; PARAMS],
            smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(), tune: 0.0, gains: [1.0; 2], target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32, counter: 0, now: 0.0,
        }
    }

    fn silent(&self) -> bool {
        self.voices.iter().all(|v| !v.active)
    }

    /// Un trozo de un golpe: de 1 a `CHUNK` muestras.
    fn render(&mut self, index: usize, l: &mut [f32], r: &mut [f32]) {
        let (p, v) = (&self.params, &mut self.voices[index]);
        let n = l.len();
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
        let note = v.note + self.tune;
        if v.age == 0.0 {
            v.levels = levels(p, 0.0, v.released);
            v.step = pitch(p, note, 0.0) / fast;
        }
        v.age += seconds;
        let mut to = levels(p, v.age, v.released);
        if let Some(left) = &mut v.fade {
            *left = (*left - seconds / DECLICK).max(0.0);
            to[3] *= *left * *left * (3.0 - 2.0 * *left);
        }
        let each = 1.0 / (n * OVER) as f64;
        let [mut body, mut click, mut noise, _, mut voice] = v.levels;
        let [body_step, click_step, noise_step, _, voice_step]: [f64; 5] = std::array::from_fn(|i| (to[i] - v.levels[i]) * each);
        let voice_turn = p[VOICE_FREQ] * 2f64.powf((note - ROOT) / 12.0) / fast;
        let turn = (pitch(p, note, v.age) / fast - v.step) * each;

        let mut hiss = [0.0f32; CHUNK * OVER];
        let hiss = &mut hiss[..n * OVER];
        if v.levels[2] > 0.0 {
            hiss.iter_mut().for_each(|x| *x = next(&mut v.seed) as i32 as f32 * (1.0 / 2147483648.0));
            // Más ancho que a frecuencia normal: se compensa, para que se oiga lo que dice el mando.
            v.noise.process([hiss, &mut []], (PI * p[NOISE_FREQ] / fast).tan() as f32, 1.0, Output::Band);
        }
        let mut wave = [0.0f32; CHUNK * OVER];
        let wave = &mut wave[..n * OVER];
        let mut clean = [0.0f32; CHUNK * OVER];
        let shape = p[SHAPE] as usize;
        for (i, (x, hiss)) in wave.iter_mut().zip(hiss).enumerate() {
            let sine = (v.body * TAU).sin();
            let raw = match shape {
                0 => sine,
                // Un triángulo, con la misma fase que el seno.
                1 => 1.0 - 4.0 * ((v.body + 0.75).fract() - 0.5).abs(),
                // Un cuadrado con las esquinas redondeadas.
                _ => (4.0 * sine).clamp(-3.0, 3.0) * (27.0 + (4.0 * sine).clamp(-3.0, 3.0).powi(2)) / (27.0 + 9.0 * (4.0 * sine).clamp(-3.0, 3.0).powi(2)),
            };
            clean[i] = (sine * body) as f32;
            let tick = if click > 0.0 { (v.click * TAU).cos() * click } else { 0.0 };
            let lead = if voice > 0.0 { (v.voice * TAU).sin() * voice } else { 0.0 };
            // El resto diminuto evita los números denormales cuando ya no queda nada.
            // La asimetría sigue al cuerpo, para no dejar un escalón donde ya no suena.
            *x = ((raw + p[BIAS]) * body + tick + lead) as f32 + 1e-18 + *hiss * (noise * 4.0) as f32;
            v.step += turn;
            v.body = (v.body + v.step).fract();
            v.click = (v.click + p[CLICK_FREQ] / fast).fract();
            v.voice = (v.voice + voice_turn).fract();
            voice += voice_step;
            body += body_step;
            click += click_step;
            noise += noise_step;
        }

        for (stage, (peak, shaper)) in v.peaks[..2].iter_mut().zip(&mut v.shapers).enumerate() {
            let p = &p[STAGE + stage * PER_STAGE..][..PER_STAGE];
            peak.peak(p[1], p[0], fast);
            peak.process(wave, &mut []);
            saturate(shaper, wave, p[2], p[3] as usize);
        }
        for (x, clean) in wave.iter_mut().zip(clean) {
            *x += clean * p[SUB] as f32;
        }
        let g = |freq: f64| (PI * freq / fast).tan() as f32;
        let [low, high, steep] = &mut v.ends;
        low.process([wave, &mut []], g(p[LOW_CUT]), SQRT_2 as f32, Output::High);
        v.peaks[2].peak(p[BODY_FREQ], p[BODY], fast);
        v.peaks[2].process(wave, &mut []);
        // Dos seguidos: 24 dB por octava, sin realzar el corte.
        let open = g(tone(p, v.age));
        high.process([wave, &mut []], open, 0.7654, Output::Low);
        steep.process([wave, &mut []], open, 1.8478, Output::Low);
        saturate(&mut v.shapers[2], wave, p[CLIP], 0);

        let mut out = [0.0f32; CHUNK];
        let out = &mut out[..n];
        let [first, second] = &mut v.halves;
        for (out, x) in out.iter_mut().zip(wave.chunks_exact(OVER)) {
            let half = [first.down([x[0], x[1]]), first.down([x[2], x[3]])];
            *out = second.down(half);
        }
        // Lo que queda tras un filtro puede ser un número denormal, que gasta cien veces más.
        out.iter_mut().filter(|x| x.abs() < 1e-15).for_each(|x| *x = 0.0);
        let output = from_db(p[OUTPUT]);
        let (from, end) = ((v.levels[3] * output) as f32, (to[3] * output) as f32);
        let step = (end - from) / n as f32;
        for (side, gain) in [l, r].into_iter().zip(v.gain) {
            for (i, (y, x)) in side.iter_mut().zip(&*out).enumerate() {
                *y += x * (from + step * (i + 1) as f32) * gain;
            }
        }
        v.levels = to;
        if to[3] == 0.0 {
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

impl Instrument for Kick {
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
            active: true,
            id: n.id,
            order: self.counter,
            start_frame: (n.when * self.rate).round(),
            key_left: (n.key * self.rate).round(),
            note: n.note,
            gain: [1.0 - n.pan, 1.0 + n.pan].map(|g| (n.velocity * g.min(1.0)) as f32),
            ..Voice::idle()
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
                    // Cada golpe corta al anterior.
                    self.voices.iter_mut().filter(|v| v.active && v.started).for_each(Voice::kill);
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
    const DRIVE: usize = STAGE + 2;
    const DRIVE_SHAPE: usize = STAGE + 3;

    /// Un cuerpo limpio a 50 Hz que se apaga en 0,3 s, sin caída de tono ni clic.
    fn kick(changes: &[(usize, f64)]) -> Kick {
        let mut k = Kick::new(SR);
        let base = [(FREQ, 50.0), (DROP, 0.05), (CURVE, 0.3), (DECAY, 0.3), (LENGTH, 1.0), (RELEASE, 0.02), (CLICK_FREQ, 3000.0),
            (CLICK_TIME, 0.005), (NOISE_FREQ, 5000.0), (NOISE_TIME, 0.02), (STAGE + 1, 200.0), (STAGE + 5, 1000.0),
            (LOW_CUT, 5.0), (TONE, 20000.0),
            (TONE_TAIL, 20000.0), (TONE_TIME, 0.05), (BODY_FREQ, 300.0), (VOICE_FREQ, 400.0), (VOICE_RISE, 0.05)];
        for &(i, x) in base.iter().chain(changes) {
            k.set_param(i, x);
        }
        k
    }

    fn hit(when: f64) -> SynthNote {
        SynthNote { id: 60.0, when, key: f64::INFINITY, note: 60.0, velocity: 1.0, pan: 0.0, say: 0.0 }
    }

    fn run_blocks(k: &mut Kick, from: usize, frames: usize, block: usize) -> Vec<f32> {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(block).zip(r.chunks_mut(block)).enumerate() {
            k.process(l, r, (from + b * block) as f64);
        }
        l
    }

    fn run(k: &mut Kick, from: usize, frames: usize) -> Vec<f32> {
        run_blocks(k, from, frames, 128)
    }

    fn one(changes: &[(usize, f64)], frames: usize) -> Vec<f32> {
        let mut k = kick(changes);
        k.note_on(&hit(0.0));
        run(&mut k, 0, frames)
    }

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    fn peak(x: &[f32]) -> f32 {
        x.iter().fold(0.0, |m, x| m.max(x.abs()))
    }

    fn max_step(x: &[f32]) -> f32 {
        x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
    }

    /// Frecuencia media, contando las veces que sube por el cero.
    fn freq(x: &[f32]) -> f64 {
        let up: Vec<f64> = x.windows(2).enumerate().filter(|(_, w)| w[0] < 0.0 && w[1] >= 0.0)
            .map(|(i, w)| i as f64 + (w[0] / (w[0] - w[1])) as f64).collect();
        (up.len() - 1) as f64 * SR / (up[up.len() - 1] - up[0])
    }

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

    #[test]
    fn the_pitch_falls_to_its_note() {
        let x = one(&[(TAIL, 1.0), (SWEEP, 36.0), (DROP, 0.1)], 48000);
        assert!(freq(&x[..960]) > 150.0, "{}", freq(&x[..960]));
        assert!((freq(&x[7200..40000]) - 50.0).abs() < 0.2, "{}", freq(&x[7200..40000]));
        // Otra tecla y otra afinación transponen.
        let mut k = kick(&[(TAIL, 1.0)]);
        k.set_tune(5.0);
        k.note_on(&SynthNote { note: 67.0, ..hit(0.0) });
        assert!((freq(&run(&mut k, 0, 40000)[4800..]) - 100.0).abs() < 0.4);
    }

    #[test]
    fn lasts_what_it_says() {
        // Sin cola, hasta que cae del todo. Con ella, lo que dure, y el fundido.
        let x = one(&[(HOLD, 0.1)], 48000);
        assert!((peak(&x[2400..4800]) - 1.0).abs() < 0.02 && peak(&x[15000..18000]) < 0.1);
        assert!(x[(0.421 * SR) as usize..].iter().all(|&x| x == 0.0));
        let x = one(&[(TAIL, 0.5), (LENGTH, 0.6)], 48000);
        assert!((peak(&x[24000..28000]) - 0.5).abs() < 0.02);
        assert!(x[(0.621 * SR) as usize..].iter().all(|&x| x == 0.0));
    }

    #[test]
    fn the_key_only_matters_if_asked() {
        let play = |mode: f64| {
            let mut k = kick(&[(TAIL, 1.0), (MODE, mode)]);
            k.note_on(&SynthNote { key: 0.1, ..hit(0.0) });
            k.note_on(&SynthNote { id: 7.0, ..hit(1.5) });
            let mut x = run(&mut k, 0, 96000 - 9600);
            k.note_off(7.0, 1.6);
            x.extend(run(&mut k, 96000 - 9600, 9600));
            x
        };
        assert!(peak(&play(0.0)[10000..40000]) > 0.9);
        let x = play(1.0);
        assert!(peak(&x[2400..4800]) > 0.9 && x[5800..72000].iter().all(|&x| x == 0.0));
    }

    #[test]
    fn each_hit_cuts_the_last_one_without_clicks_and_sounds_the_same() {
        let alone = one(&[(TAIL, 1.0), (SWEEP, 24.0)], 9600);
        let mut k = kick(&[(TAIL, 1.0), (SWEEP, 24.0)]);
        k.note_on(&hit(0.0));
        k.note_on(&hit(0.1));
        let x = run(&mut k, 0, 14400);
        assert!(max_step(&x[4700..5100]) < max_step(&alone) * 1.6);
        // Pasado el fundido, es igual que el primero.
        assert!(x[5100..].iter().zip(&alone[300..]).all(|(a, b)| (a - b).abs() < 1e-3));
        for act in [|k: &mut Kick| k.stop_all(), |k: &mut Kick| k.cut(0.0)] {
            let mut k = kick(&[(TAIL, 1.0)]);
            k.note_on(&hit(0.0));
            let quiet = max_step(&run(&mut k, 0, 4096));
            act(&mut k);
            let x = run(&mut k, 4096, 4096);
            assert!(max_step(&x) < quiet * 2.0 && x[400..].iter().all(|&x| x == 0.0));
        }
    }

    #[test]
    fn click_and_noise_only_brighten_the_start() {
        let high = |x: &[f32]| rms(&x.windows(2).map(|w| w[1] - w[0]).collect::<Vec<_>>());
        let plain = one(&[], 9600);
        for changes in [[(CLICK, 0.5)], [(NOISE, 0.5)]] {
            let x = one(&changes, 9600);
            assert!(high(&x[..480]) > 5.0 * high(&plain[..480]), "{changes:?}");
            assert!(high(&x[2400..]) < 1.05 * high(&plain[2400..]), "{changes:?}");
        }
    }

    #[test]
    fn drive_adds_harmonics_without_aliasing() {
        // Agudo, donde más se notaría: 5 kHz, y su armónico 9 se doblaría en 3 kHz.
        for shape in 0..4 {
            let x = one(&[(TAIL, 1.0), (FREQ, 5000.0), (DRIVE, 24.0), (DRIVE_SHAPE, shape as f64)], 48000);
            let x = &x[12000..44000];
            let ratio = 20.0 * (tone(x, 3000.0) / tone(x, 5000.0)).log10();
            assert!(ratio < -50.0, "forma {shape}: {ratio}");
        }
        let body = |drive: f64| one(&[(TAIL, 1.0), (DRIVE, drive)], 48000);
        let third = |x: &[f32]| tone(&x[12000..44000], 150.0) / tone(&x[12000..44000], 50.0);
        assert!(third(&body(0.0)) < 1e-3 && third(&body(30.0)) > 0.2);
        // El grave limpio se suma detrás.
        let x = one(&[(TAIL, 1.0), (DRIVE, 30.0), (SUB, 1.0)], 48000);
        assert!(tone(&x[12000..44000], 50.0) > 2.0 && third(&x) < third(&body(30.0)) * 0.7);
    }

    #[test]
    fn the_tail_has_its_own_tone() {
        let high = |x: &[f32]| rms(&x.windows(2).map(|w| w[1] - w[0]).collect::<Vec<_>>()) / rms(x);
        let hard = [(TAIL, 1.0), (DRIVE, 36.0), (DRIVE_SHAPE, 1.0)];
        let open = one(&hard, 24000);
        let dark = one(&[hard[0], hard[1], hard[2], (TONE_TAIL, 400.0)], 24000);
        // La pegada queda casi igual; la cola, mucho más grave.
        assert!(high(&dark[..480]) > 0.5 * high(&open[..480]));
        assert!(high(&dark[4800..]) < 0.35 * high(&open[4800..]), "{} {}", high(&dark[4800..]), high(&open[4800..]));
        // Nunca la abre más que la pegada.
        let closed = [hard[0], hard[1], hard[2], (TONE, 300.0)];
        assert!(high(&one(&closed, 24000)[4800..]) < 0.35 * high(&open[4800..]));
    }

    #[test]
    fn the_pitch_can_keep_sliding_to_its_note() {
        let x = one(&[(TAIL, 1.0), (SLIDE, 12.0)], 48000);
        assert!((freq(&x[..9600]) - 93.3).abs() < 3.0 && (freq(&x[38400..47000]) - 52.5).abs() < 2.0, "{} {}", freq(&x[..9600]), freq(&x[38400..47000]));
    }

    #[test]
    fn the_pitch_can_wait_up_and_then_drop() {
        let x = one(&[(TAIL, 1.0), (SWEEP, 36.0), (SWEEP_HOLD, 0.08), (DROP, 0.005)], 24000);
        assert!((freq(&x[..3800]) - 400.0).abs() < 4.0, "{}", freq(&x[..3800]));
        assert!((freq(&x[4400..]) - 50.0).abs() < 0.5, "{}", freq(&x[4400..]));
    }

    #[test]
    fn the_voice_comes_in_later_follows_the_note_and_is_driven_with_the_body() {
        let voice = [(TAIL, 0.5), (VOICE, 0.5), (VOICE_DELAY, 0.3), (VOICE_RISE, 0.1)];
        let x = one(&voice, 48000);
        assert!(tone(&x[..14000], 400.0) < 1e-3 && (tone(&x[19600..46000], 400.0) - 0.5).abs() < 0.01);
        // Aunque el cuerpo ya haya callado, dura lo que el golpe.
        let x = one(&[(TAIL, 0.0), (DECAY, 0.05), voice[1], voice[2], voice[3]], 48000);
        assert!(tone(&x[19600..46000], 400.0) > 0.45);
        let mut k = kick(&voice);
        k.note_on(&SynthNote { note: 72.0, ..hit(0.0) });
        assert!(tone(&run(&mut k, 0, 48000)[19600..46000], 800.0) > 0.45);
        // Juntos en la saturación, se mezclan: salen sumas y diferencias.
        let x = one(&[voice[0], voice[1], voice[2], voice[3], (DRIVE, 24.0)], 48000);
        assert!(tone(&x[19200..46800], 500.0) > 0.05, "{}", tone(&x[19200..46800], 500.0));
    }

    #[test]
    fn bias_body_and_clip_change_what_they_say() {
        let part = |changes: &[(usize, f64)], freq: f64| tone(&one(&[&[(TAIL, 1.0)], changes].concat(), 48000)[12000..44000], freq);
        // Sin asimetría solo hay armónicos impares.
        assert!(part(&[(DRIVE, 24.0)], 100.0) < 1e-3 && part(&[(DRIVE, 24.0), (BIAS, 0.5)], 100.0) > 0.1);
        let lift = part(&[(BODY, 12.0), (BODY_FREQ, 50.0)], 50.0) / part(&[], 50.0);
        assert!((20.0 * lift.log10() - 12.0).abs() < 0.5);
        // El recorte deja el pico en su sitio y llena lo demás.
        let x = one(&[(TAIL, 1.0), (CLIP, 12.0), (BODY, 12.0), (BODY_FREQ, 50.0)], 48000);
        assert!(peak(&x[9600..40000]) < 1.15 && rms(&x[9600..40000]) > 0.8);
    }

    #[test]
    fn drive_does_not_jump_at_the_start() {
        for shape in 0..4 {
            let x = one(&[(DRIVE, 6.0), (DRIVE_SHAPE, shape as f64), (CLICK, 0.25)], 4800);
            assert!(peak(&x[..100]) < 1.0, "forma {shape}: {}", peak(&x[..100]));
        }
    }

    #[test]
    fn block_size_does_not_matter_and_starts_on_its_frame() {
        let play = |block| {
            let mut k = kick(&[(SWEEP, 40.0), (DRIVE, 20.0), (CLICK, 0.4), (NOISE, 0.3)]);
            k.note_on(&hit(1000.0 / SR));
            run_blocks(&mut k, 0, 12288, block)
        };
        let x = play(128);
        assert!(x[..1000].iter().all(|&x| x == 0.0) && peak(&x[1000..1010]) > 0.01);
        assert_eq!(x, play(1024));
    }

    #[test]
    fn turning_a_knob_does_not_click() {
        let mut k = kick(&[(TAIL, 1.0), (LENGTH, 4.0), (DRIVE, 6.0)]);
        k.note_on(&hit(0.0));
        let quiet = max_step(&run(&mut k, 0, 9600));
        for (param, value) in [(FREQ, 60.0), (DRIVE, 0.0), (SUB, 0.3), (TONE, 5000.0), (OUTPUT, -6.0), (STAGE, 6.0), (TAIL, 0.6)] {
            k.set_param(param, value);
        }
        assert!(max_step(&run(&mut k, 9600, 9600)) < quiet * 2.0);
    }

    /// Cualquier combinación, por rara que sea, da un sonido acotado y acaba callando.
    #[test]
    fn extremes_stay_finite() {
        let low = [20.0, 0.0, 0.005, 0.0, 0.0, 0.0, 0.02, 0.0, 0.05, 0.005, 0.0, 0.0, 200.0, 0.001, 0.0, 200.0, 0.005,
            -18.0, 40.0, 0.0, 0.0, -18.0, 40.0, 0.0, 0.0, 0.0, 10.0, 200.0, -24.0,
            100.0, 0.005, 0.0, 0.0, -18.0, 40.0, 0.0, 0.0, 0.0, 100.0, 0.0, 0.005];
        let high = [200.0, 96.0, 2.0, 1.0, 2.0, 0.5, 3.0, 1.0, 4.0, 2.0, 1.0, 1.0, 10000.0, 0.5, 1.0, 15000.0, 1.0,
            24.0, 5000.0, 48.0, 3.0, 24.0, 8000.0, 48.0, 3.0, 1.0, 500.0, 20000.0, 12.0,
            20000.0, 1.0, 24.0, 1.0, 18.0, 5000.0, 18.0, 0.3, 1.0, 5000.0, 1.0, 1.0];
        let mut seed = 7;
        for round in 0..60 {
            let mut k = Kick::new(SR);
            for i in 0..PARAMS {
                // La mitad de las veces, en uno de los extremos.
                let x = match next(&mut seed) % 4 { 0 => 0.0, 1 => 1.0, _ => next(&mut seed) as f64 / u32::MAX as f64 };
                let x: f64 = low[i] + (high[i] - low[i]) * x;
                k.set_param(i, if is_smooth(i) { x } else { x.round() });
            }
            for n in [0.0, 60.0, 127.0] {
                k.note_on(&SynthNote { note: n, ..hit(n / 400.0) });
            }
            let x = run(&mut k, 0, 48000 * 7);
            // Alguna suelta, donde un fundido llega a cero, no gasta nada.
            assert!(x.iter().filter(|x| x.is_subnormal()).count() < 10);
            assert!(x.iter().all(|x| x.is_finite() && x.abs() < 200.0), "vuelta {round}: {}", peak(&x));
            assert!(k.silent());
        }
    }

    /// `cargo test --release -p dsp -- --ignored kick_speed --nocapture`
    #[test]
    #[ignore]
    fn kick_speed() {
        let mut k = kick(&[(TAIL, 1.0), (LENGTH, 10.0), (DRIVE, 30.0), (DRIVE + PER_STAGE, 20.0)]);
        k.note_on(&hit(0.0));
        let start = std::time::Instant::now();
        run(&mut k, 0, 48000 * 5);
        println!("bombo: {:.2} % de CPU", start.elapsed().as_secs_f64() / 5.0 * 100.0);
    }
}
