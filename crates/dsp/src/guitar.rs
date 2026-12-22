//! Guitarra de cuerda pulsada: Karplus-Strong ampliado (Jaffe y Smith). Cada cuerda es una línea de retardo de un
//! periodo que se realimenta por un filtro de pérdidas de fase lineal (un retardo de una muestra justa) y un pasa-todo
//! de primer orden para la parte fraccionaria: así queda afinada en cualquier nota. La púa llena la cuerda de ruido
//! filtrado, con el peine de dónde se pulsa. Después, todas juntas pasan por la caja (resonancias), la saturación y
//! el filtro del altavoz. Al soltar la tecla, la cuerda se apaga con la mano.

use crate::fx::distortion::Shaper;
use crate::fx::filters::{one_pole, Biquad, HalfBand};
use crate::instrument::{Instrument, SynthNote};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::synth::next;
use std::f64::consts::TAU;

// El orden tiene que coincidir con `core/guitar.ts`.
/// Segundos que tarda en bajar 60 dB una cuerda en C5, y cuánto más deprisa las agudas.
const DECAY: usize = 0;
/// Cuánto pierden los agudos en cada vuelta.
const DAMPING: usize = 1;
const TRACKING: usize = 2;
/// Segundos que tarda en callar al soltar la tecla.
const RELEASE: usize = 3;
/// Dónde se pulsa, de 0 (el puente) a 0,5 (el centro).
const POSITION: usize = 4;
/// Brillo de la púa, en hercios.
const TONE: usize = 5;
/// El ruido de la púa contra la cuerda.
const PICK: usize = 6;
const BODY: usize = 7;
const BODY_FREQ: usize = 8;
/// Dónde está la pastilla; a cero, no hay (acústica).
const PICKUP: usize = 9;
const DRIVE: usize = 10;
const DRIVE_SHAPE: usize = 11;
/// El filtro del altavoz.
const CUTOFF: usize = 12;
/// Cuánto separa las notas graves a un lado y las agudas al otro.
const SPREAD: usize = 13;
const OUTPUT: usize = 14;
const LFO_RATE: usize = 15;
const LFO_FADE: usize = 16;
const LFO_PITCH: usize = 17;
const MONO: usize = 18;
const GLIDE: usize = 19;
pub const PARAMS: usize = 20;

const VOICES: usize = 16;
/// Muestras entre una puesta al día de tono y pérdidas y la siguiente.
const CHUNK: usize = 16;
/// Segundos del fundido al cortar una nota.
const DECLICK: f64 = 0.005;
/// La nota más grave que cabe en una cuerda, en hercios.
const LOWEST: f64 = 20.0;
/// Segundos que dura el roce de la púa.
const SCRAPE: f64 = 0.004;
/// Nivel de la cuerda recién pulsada (RMS).
const STRUCK: f32 = 0.35;
/// Por debajo de esto, la cuerda ya no se oye.
const SILENT: f32 = 3e-5;

fn from_db(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

fn hertz(note: f64) -> f64 {
    440.0 * 2f64.powf((note - 69.0) / 12.0)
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
    /// Lo que queda del fundido, de 1 a 0, si la están cortando.
    fade: Option<f64>,
    released: bool,
    /// La nota que suena y a la que va, si desliza.
    note: f64,
    target: f64,
    velocity: f64,
    gain: [f32; 2],
    age: f64,
    lfo: f64,
    seed: u32,
    /// La cuerda: lo que ha salido en cada muestra, en círculo.
    line: Vec<f32>,
    write: usize,
    /// Las dos anteriores del filtro de pérdidas y las del pasa-todo.
    loss: [f32; 2],
    pass: [f32; 2],
    /// Muestras que le quedan al roce de la púa, y la anterior de su ruido.
    scrape: f64,
    last: f32,
}

impl Voice {
    fn idle(length: usize) -> Self {
        Voice {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY, fade: None,
            released: false, note: 60.0, target: 60.0, velocity: 1.0, gain: [1.0; 2], age: 0.0, lfo: 0.0, seed: 0x9e37_79b9,
            line: vec![0.0; length], write: 0, loss: [0.0; 2], pass: [0.0; 2], scrape: 0.0, last: 0.0,
        }
    }

    fn kill(&mut self) {
        if self.started {
            self.fade.get_or_insert(1.0);
        } else {
            self.active = false;
        }
    }

    /// Una nota nueva en esta cuerda, sin tocar la memoria.
    fn reset(&mut self, n: &SynthNote, order: u64, rate: f64) {
        let line = std::mem::take(&mut self.line);
        *self = Voice {
            active: true, id: n.id, order, start_frame: (n.when * rate).round(), key_left: (n.key * rate).round(), note: n.note, target: n.note,
            velocity: n.velocity, gain: [1.0 - n.pan, 1.0 + n.pan].map(|g| g.min(1.0) as f32), seed: 0x9e37_79b9 ^ (order as u32).wrapping_mul(0x85eb_ca6b),
            line, ..Voice::idle(0)
        };
        self.line.fill(0.0);
    }
}

/// Lo que hace la cuerda en un trozo: largo entero de la línea, pasa-todo y pérdidas.
struct Loop {
    whole: usize,
    pass: f32,
    edge: f32,
    middle: f32,
    period: f64,
}

pub struct Guitar {
    rate: f64,
    voices: Vec<Voice>,
    params: [f64; PARAMS],
    tune: f64,
    gains: [f32; 2],
    target_gains: [f32; 2],
    gain_step: f32,
    output: f32,
    counter: u64,
    now: f64,
    body: [Biquad; 3],
    /// Antes de saturar: menos graves y más medios, como la entrada de un amplificador.
    amp: [Biquad; 2],
    /// El altavoz: 24 dB por octava, y sin lo más grave.
    cab: [Biquad; 3],
    shapers: [Shaper; 2],
    /// Para saturar al doble de la frecuencia: subir y bajar, de cada lado.
    halves: [[HalfBand; 2]; 2],
}

impl Guitar {
    pub fn new(rate: f64) -> Self {
        let length = (rate / LOWEST) as usize + 8;
        Guitar {
            rate, voices: vec![Voice::idle(length); VOICES], params: [0.0; PARAMS], tune: 0.0, gains: [1.0; 2], target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32, output: 1.0, counter: 0, now: 0.0,
            body: std::array::from_fn(|_| Biquad::new()), amp: std::array::from_fn(|_| Biquad::new()), cab: std::array::from_fn(|_| Biquad::new()),
            shapers: Default::default(), halves: Default::default(),
        }
    }

    fn silent(&self) -> bool {
        self.voices.iter().all(|v| !v.active)
    }

    /// La cuerda de esa voz, con su tono de ahora.
    fn string(&self, v: &Voice) -> Loop {
        let p = &self.params;
        let vibrato = if p[LFO_PITCH] > 0.0 {
            p[LFO_PITCH] * (v.lfo * TAU).sin() * if p[LFO_FADE] > 0.0 { (v.age / p[LFO_FADE]).min(1.0) } else { 1.0 }
        } else {
            0.0
        };
        let freq = hertz(v.note + self.tune + vibrato).clamp(LOWEST, self.rate * 0.4);
        let period = self.rate / freq;
        // El filtro de pérdidas retrasa una muestra; el pasa-todo pone lo que falta, entre media y una y media.
        let delay = period - 1.0;
        let whole = (delay - 0.5).floor().max(1.0) as usize;
        let fraction = delay - whole as f64;
        // Las graves duran más; al soltar, la mano la apaga y la oscurece.
        let seconds = if v.released {
            p[RELEASE]
        } else {
            p[DECAY] * 2f64.powf(-(v.note - 60.0) / 12.0 * p[TRACKING])
        };
        let per_turn = 10f64.powf(-3.0 / (seconds.max(1e-3) * freq));
        let edge = if v.released { 0.25 } else { 0.02 + 0.23 * p[DAMPING] };
        Loop {
            whole, pass: ((1.0 - fraction) / (1.0 + fraction)) as f32, edge: (edge * per_turn) as f32,
            middle: ((1.0 - 2.0 * edge) * per_turn) as f32, period,
        }
    }

    /// La púa: llena un periodo de la cuerda de ruido con el brillo y el peine de dónde se pulsa. `keep` es lo
    /// que queda de lo que ya sonaba.
    fn excite(&mut self, index: usize, amount: f32, keep: f32) {
        let s = self.string(&self.voices[index]);
        let (p, rate) = (&self.params, self.rate);
        let v = &mut self.voices[index];
        let length = v.line.len();
        let count = s.whole.min(length - 1);
        let start = (v.write + length - count) % length;
        let at = |j: usize| (start + j) % length;
        let bright = one_pole(p[TONE] * (0.35 + 0.65 * v.velocity), rate);
        let mut low = 0.0f32;
        // El ruido va primero a un sitio aparte: lo que había en la cuerda sigue sonando.
        let mut shaped = [0.0f32; 8192];
        let room = &mut shaped[..count.min(8192)];
        for x in room.iter_mut() {
            let white = next(&mut v.seed) as i32 as f32 * (1.0 / 2147483648.0);
            low += (white - low) * bright;
            *x = low;
        }
        // Pulsada a esa distancia del puente, se anulan los armónicos que tienen ahí un nodo. La cuerda da la vuelta:
        // el peine también. En las más graves la cuerda puede ser más larga que el sitio aparte: se repite.
        let gap = ((p[POSITION] * s.period).round() as usize).clamp(1, count.max(2) - 1);
        let combed = |j: usize| room[j % room.len()] - room[(j + count - gap) % count % room.len()];
        let mean = (0..count).map(combed).sum::<f32>() / count as f32;
        let power = ((0..count).map(|j| (combed(j) - mean).powi(2)).sum::<f32>() / count as f32).sqrt();
        let scale = if power > 0.0 { STRUCK * amount / power } else { 0.0 };
        for j in 0..count {
            let i = at(j);
            v.line[i] = v.line[i] * keep + (combed(j) - mean) * scale;
        }
        v.scrape = SCRAPE * rate;
    }

    /// Un trozo de una cuerda: de 1 a `CHUNK` muestras, sumadas a `l` y `r`.
    fn render(&mut self, index: usize, l: &mut [f32], r: &mut [f32]) {
        let n = l.len();
        let seconds = n as f64 / self.rate;
        {
            let p = &self.params;
            let v = &mut self.voices[index];
            if v.cut_left <= 0.0 {
                v.kill();
            }
            if v.key_left <= 0.0 {
                v.released = true;
            }
            v.cut_left -= n as f64;
            v.key_left -= n as f64;
            if v.note != v.target {
                let step = if p[GLIDE] > 0.0 { 1.0 - (-seconds / (p[GLIDE] * 0.3)).exp() } else { 1.0 };
                v.note += (v.target - v.note) * step;
                if (v.target - v.note).abs() < 1e-3 {
                    v.note = v.target;
                }
            }
            v.lfo = (v.lfo + p[LFO_RATE] * seconds).fract();
            v.age += seconds;
        }
        let s = self.string(&self.voices[index]);
        let (p, rate) = (&self.params, self.rate);
        let v = &mut self.voices[index];
        let (from, to) = match &mut v.fade {
            Some(left) => {
                let before = *left;
                *left = (*left - seconds / DECLICK).max(0.0);
                (before, *left)
            }
            None => (1.0, 1.0),
        };
        let length = v.line.len();
        let pickup = if p[PICKUP] > 0.0 { ((p[PICKUP] * s.period).round() as usize).clamp(1, length - 1) } else { 0 };
        let scrape = (p[PICK] * v.velocity) as f32 * 0.6;
        let scrape_length = (SCRAPE * rate) as f32;
        // Graves a un lado, agudas al otro.
        let side = (p[SPREAD] * ((v.note - 60.0) / 24.0).clamp(-1.0, 1.0)) as f32;
        let gain = [v.gain[0] * (1.0 - side).min(1.0), v.gain[1] * (1.0 + side).min(1.0)].map(|g| g * v.velocity as f32);
        let mut loudest = 0.0f32;
        for i in 0..n {
            let x = v.line[(v.write + length - s.whole) % length];
            let lost = s.edge * (x + v.loss[1]) + s.middle * v.loss[0];
            v.loss = [x, v.loss[0]];
            let y = s.pass * lost + v.pass[0] - s.pass * v.pass[1];
            // El resto diminuto evita los números denormales cuando ya no queda nada.
            let y = if y.abs() < 1e-20 { 0.0 } else { y };
            v.pass = [lost, y];
            v.line[v.write] = y;
            let mut out = if pickup > 0 { y - v.line[(v.write + length - pickup) % length] } else { y };
            v.write = (v.write + 1) % length;
            if v.scrape > 0.0 {
                let white = next(&mut v.seed) as i32 as f32 * (1.0 / 2147483648.0);
                // La diferencia: solo los agudos del roce.
                out += (white - v.last) * scrape * (v.scrape as f32 / scrape_length);
                v.last = white;
                v.scrape -= 1.0;
            }
            let fade = from + (to - from) * (i + 1) as f64 / n as f64;
            let out = out * (fade * fade * (3.0 - 2.0 * fade)) as f32;
            loudest = loudest.max(out.abs());
            l[i] += out * gain[0];
            r[i] += out * gain[1];
        }
        if v.fade == Some(0.0) || (v.age > 0.02 && loudest < SILENT && v.scrape <= 0.0) {
            v.active = false;
        }
    }

    /// Una nota que empieza: en modo mono sigue en la cuerda que suena; si no, si la misma nota ya suena, se vuelve a
    /// pulsar esa. Si no, cuerda nueva.
    fn begin(&mut self, index: usize) {
        let new = &self.voices[index];
        let mono = self.params[MONO] >= 0.5;
        let same = |v: &Voice| v.active && v.started && v.fade.is_none() && (mono || v.target == new.note);
        let playing = (0..VOICES).filter(|&j| j != index && same(&self.voices[j])).max_by_key(|&j| self.voices[j].order);
        let Some(j) = playing else {
            if mono {
                self.voices.iter_mut().filter(|v| v.active && v.started).for_each(Voice::kill);
            }
            self.voices[index].started = true;
            self.excite(index, 1.0, 0.0);
            return;
        };
        let (id, note, key_left, cut_left, gain, velocity, order) =
            (new.id, new.note, new.key_left, new.cut_left, new.gain, new.velocity, new.order);
        self.voices[index].active = false;
        let glide = self.params[GLIDE] > 0.0;
        let v = &mut self.voices[j];
        let legato = mono && !v.released;
        v.id = id;
        v.target = note;
        if !glide {
            v.note = note;
        }
        v.key_left = key_left;
        v.cut_left = cut_left;
        v.gain = gain;
        v.order = order;
        v.released = false;
        // Ligada, sin púa casi: la nota sale del dedo que pisa la cuerda.
        if legato {
            v.velocity = v.velocity.max(velocity);
            self.excite(j, 0.35, 1.0);
        } else {
            v.velocity = velocity;
            v.age = 0.0;
            self.excite(j, 1.0, 0.3);
        }
    }

    /// Caja, saturación y altavoz, para todas las cuerdas juntas.
    fn finish(&mut self, l: &mut [f32], r: &mut [f32]) {
        let (p, rate) = (&self.params, self.rate);
        if p[BODY] > 0.0 {
            // Las resonancias de la caja: la del aire y las de la tapa.
            for (filter, (times, db)) in self.body.iter_mut().zip([(1.0, 9.0), (2.03, 6.0), (3.1, 4.0)]) {
                filter.peak(p[BODY_FREQ] * times, db * p[BODY], rate);
                filter.process(l, r);
            }
        }
        if p[DRIVE] > 0.0 {
            // Cuanto más empuje, más se nota la entrada del amplificador.
            let amount = (p[DRIVE] / 24.0).min(1.0);
            let [tight, mids] = &mut self.amp;
            tight.shelf(false, 250.0, -8.0 * amount, rate);
            mids.peak(800.0, 5.0 * amount, rate);
            tight.process(l, r);
            mids.process(l, r);
            let drive = from_db(p[DRIVE]) as f32;
            let mix = (p[DRIVE] / 3.0).min(1.0) as f32;
            let shape = p[DRIVE_SHAPE] as usize;
            for ((side, shaper), [up, down]) in [&mut *l, &mut *r].into_iter().zip(&mut self.shapers).zip(&mut self.halves) {
                for x in side.iter_mut() {
                    let twice = up.up(*x).map(|y| shaper.shape(shape, y * drive) / drive.sqrt());
                    *x += (down.down(twice) - *x) * mix;
                }
            }
        }
        if p[CUTOFF] < 19999.0 {
            // Butterworth de cuarto orden, en dos, y un poco menos de lo más grave.
            let [first, second, low] = &mut self.cab;
            first.resonant_low_pass(p[CUTOFF], 0.5412, rate);
            second.resonant_low_pass(p[CUTOFF], 1.3066, rate);
            low.shelf(false, 90.0, -6.0, rate);
            for filter in [first, second, low] {
                filter.process(l, r);
            }
        }
        let output = from_db(p[OUTPUT]) as f32;
        let step = (output - self.output) / l.len().max(1) as f32;
        for side in [l, r] {
            let mut gain = self.output;
            for x in side.iter_mut() {
                gain += step;
                *x *= gain;
            }
        }
        self.output = output;
    }
}

impl Instrument for Guitar {
    fn set_param(&mut self, param: usize, value: f64) {
        self.params[param] = value;
        if param == OUTPUT && self.silent() {
            self.output = from_db(value) as f32;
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
        // Cuerda libre o, si no hay, la más antigua.
        let Some(v) = self.voices.iter_mut().min_by_key(|v| if v.active { v.order + 1 } else { 0 }) else { return };
        v.reset(n, self.counter, self.rate);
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
            // Las que empiezan, en el orden en que llegaron.
            while let Some(i) = (0..VOICES)
                .filter(|&i| self.voices[i].active && !self.voices[i].started && self.voices[i].start_frame < end)
                .min_by_key(|&i| self.voices[i].order)
            {
                self.begin(i);
            }
            for i in 0..VOICES {
                if self.voices[i].active && self.voices[i].started {
                    let from = (self.voices[i].start_frame - at).max(0.0) as usize;
                    self.render(i, &mut l[from..], &mut r[from..]);
                }
            }
            at = end;
        }
        self.finish(l, r);
        for (out, (gain, target)) in [l, r].into_iter().zip(self.gains.iter_mut().zip(self.target_gains)) {
            apply_gain(out, gain, target, self.gain_step);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48000.0;

    /// Una cuerda limpia, sin caja, sin púa y sin saturación.
    fn guitar(changes: &[(usize, f64)]) -> Guitar {
        let mut g = Guitar::new(SR);
        let base = [(DECAY, 3.0), (DAMPING, 0.3), (TRACKING, 0.0), (RELEASE, 0.1), (POSITION, 0.15), (TONE, 6000.0), (CUTOFF, 20000.0),
            (BODY_FREQ, 110.0), (LFO_RATE, 5.0), (OUTPUT, 0.0)];
        for &(i, x) in base.iter().chain(changes) {
            g.set_param(i, x);
        }
        g
    }

    fn pluck(note: f64, when: f64, key: f64) -> SynthNote {
        SynthNote { id: note, when, key, note, velocity: 1.0, pan: 0.0 }
    }

    fn run(g: &mut Guitar, frames: usize) -> Vec<f32> {
        let mut out = Vec::with_capacity(frames);
        let mut frame = 0usize;
        while frame < frames {
            let (mut l, mut r) = ([0.0f32; 128], [0.0f32; 128]);
            g.process(&mut l, &mut r, frame as f64);
            out.extend_from_slice(&l);
            frame += 128;
        }
        out.truncate(frames);
        out
    }

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|&v| (v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    /// La frecuencia fundamental, por autocorrelación con interpolación del pico.
    fn pitch(x: &[f32], low: f64, high: f64) -> f64 {
        let corr = |lag: usize| x[..x.len() - lag].iter().zip(&x[lag..]).map(|(a, b)| (a * b) as f64).sum::<f64>();
        let (from, to) = ((SR / high) as usize, (SR / low) as usize);
        let best = (from..=to).max_by(|&a, &b| corr(a).total_cmp(&corr(b))).unwrap();
        let (a, b, c) = (corr(best - 1), corr(best), corr(best + 1));
        SR / (best as f64 + 0.5 * (a - c) / (a - 2.0 * b + c))
    }

    /// Lo que suena de un armónico, por correlación con un seno y un coseno.
    fn harmonic(x: &[f32], freq: f64) -> f64 {
        let (mut s, mut c) = (0.0, 0.0);
        for (i, &v) in x.iter().enumerate() {
            let a = TAU * freq * i as f64 / SR;
            s += v as f64 * a.sin();
            c += v as f64 * a.cos();
        }
        (s * s + c * c).sqrt() / x.len() as f64
    }

    #[test]
    fn suena_afinada_en_toda_la_tesitura() {
        for note in [40.0, 52.0, 64.0, 76.0, 88.0] {
            let mut g = guitar(&[]);
            g.note_on(&pluck(note, 0.0, 10.0));
            let x = run(&mut g, 24000);
            let want = hertz(note);
            let got = pitch(&x[4800..], want * 0.8, want * 1.25);
            let cents = 1200.0 * (got / want).log2();
            assert!(cents.abs() < 3.0, "nota {note}: {got} Hz en vez de {want} ({cents} cents)");
        }
    }

    #[test]
    fn se_apaga_sola_en_el_tiempo_que_dice_y_las_graves_duran_mas() {
        let level = |note: f64, tracking: f64| {
            let mut g = guitar(&[(DECAY, 1.0), (TRACKING, tracking)]);
            g.note_on(&pluck(note, 0.0, 10.0));
            let x = run(&mut g, 72000);
            20.0 * (rms(&x[48000..52800]) / rms(&x[2400..7200])).log10()
        };
        // Un segundo después, unos 60 dB menos (los agudos se van antes que la fundamental).
        let at_one = level(60.0, 0.0);
        assert!((-75.0..-50.0).contains(&at_one), "{at_one} dB");
        assert!(level(48.0, 1.0) > level(72.0, 1.0) + 20.0);
    }

    #[test]
    fn al_soltar_la_tecla_la_mano_la_calla() {
        let mut held = guitar(&[]);
        held.note_on(&pluck(60.0, 0.0, 10.0));
        let mut let_go = guitar(&[]);
        let_go.note_on(&pluck(60.0, 0.0, 0.2));
        let (a, b) = (run(&mut held, 24000), run(&mut let_go, 24000));
        assert!(rms(&b[19200..24000]) < rms(&a[19200..24000]) * 1e-3);
        // Y, callada, deja de gastar.
        assert!(let_go.silent());
    }

    #[test]
    fn pulsada_en_el_centro_no_tiene_armonicos_pares() {
        let second = |position: f64| {
            let mut g = guitar(&[(POSITION, position), (DAMPING, 0.0)]);
            g.note_on(&pluck(57.0, 0.0, 10.0));
            let x = run(&mut g, 9600);
            let f = hertz(57.0);
            harmonic(&x[480..9600], 2.0 * f) / harmonic(&x[480..9600], f)
        };
        assert!(second(0.5) < second(0.2) * 0.2, "{} {}", second(0.5), second(0.2));
    }

    #[test]
    fn la_misma_nota_vuelve_a_pulsar_su_cuerda_y_en_mono_desliza() {
        let mut g = guitar(&[]);
        g.note_on(&pluck(60.0, 0.0, 10.0));
        g.note_on(&SynthNote { id: 1.0, ..pluck(60.0, 0.1, 10.0) });
        run(&mut g, 9600);
        assert_eq!(g.voices.iter().filter(|v| v.active).count(), 1);

        let mut m = guitar(&[(MONO, 1.0), (GLIDE, 0.2)]);
        m.note_on(&pluck(60.0, 0.0, 10.0));
        m.note_on(&SynthNote { id: 1.0, ..pluck(67.0, 0.2, 10.0) });
        let x = run(&mut m, 48000);
        assert_eq!(m.voices.iter().filter(|v| v.active).count(), 1);
        // A medio camino suena entre las dos; al final, la nueva.
        let middle = pitch(&x[10560..12960], hertz(59.0), hertz(68.0));
        assert!(middle > hertz(60.5) && middle < hertz(66.5), "{middle}");
        let end = pitch(&x[38400..48000], hertz(65.0), hertz(69.0));
        assert!((1200.0 * (end / hertz(67.0)).log2()).abs() < 5.0);
    }

    #[test]
    fn la_saturacion_y_la_pastilla_cambian_el_sonido_sin_salirse() {
        let play = |changes: &[(usize, f64)]| {
            let mut g = guitar(changes);
            for (i, note) in [45.0, 52.0, 57.0].into_iter().enumerate() {
                g.note_on(&SynthNote { id: i as f64, ..pluck(note, 0.0, 10.0) });
            }
            run(&mut g, 24000)
        };
        let clean = play(&[]);
        let driven = play(&[(DRIVE, 24.0), (CUTOFF, 5000.0)]);
        let peak = |x: &[f32]| x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!(peak(&driven) < 2.0 && peak(&clean) < 2.0);
        // Saturada, se aplasta: lo de después del golpe queda más cerca del golpe.
        let sustain = |x: &[f32]| rms(&x[19200..24000]) / rms(&x[240..4800]);
        assert!(sustain(&driven) > sustain(&clean) * 1.5);
        let pickup = play(&[(PICKUP, 0.2)]);
        assert!((rms(&pickup) - rms(&clean)).abs() > rms(&clean) * 0.05);
    }

    #[test]
    fn sin_nada_que_tocar_no_hace_nada_y_se_corta_sin_chasquido() {
        let mut g = guitar(&[]);
        let mut l = [0.0f32; 128];
        let mut r = [0.0f32; 128];
        g.process(&mut l, &mut r, 0.0);
        assert!(l.iter().all(|&x| x == 0.0));
        g.note_on(&pluck(60.0, 0.0, 10.0));
        run(&mut g, 4800);
        g.cut(0.1);
        let mut x = vec![0.0f32; 0];
        for b in 0..20 {
            let (mut l, mut r) = ([0.0f32; 128], [0.0f32; 128]);
            g.process(&mut l, &mut r, 4800.0 + b as f64 * 128.0);
            x.extend_from_slice(&l);
        }
        let jumps = x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0f32, f32::max);
        assert!(jumps < 0.2, "{jumps}");
        assert!(g.silent());
    }
}
