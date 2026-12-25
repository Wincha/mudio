//! Limitador: sube la entrada y no deja que nada pase del techo. Baja al instante y suelta con la caída elegida;
//! de fábrica no mira hacia delante, así que no retrasa la pista. Si se le deja mirar unos milisegundos, empieza a bajar antes
//! del pico y no lo deforma; y puede contar también lo que habrá entre las muestras. Para el final del Master, o para apretar
//! una pista.

use super::Effect;
use super::line::Line;
use crate::math::from_db;
use std::collections::VecDeque;

/// Muestras de alrededor que se miran para saber lo que hay entre dos.
const TAPS: usize = 12;
/// Lo que se retrasa para poder mirarlas.
const BETWEEN: usize = TAPS / 2;
/// Lo más que mira hacia delante, en segundos.
const MOST_AHEAD: f64 = 0.01;

/// Lo que mira hacia delante.
struct Ahead {
    frames: usize,
    line: Line,
    /// Cuánto hay que bajar en cada muestra de las que vienen: de cada una, solo si ninguna posterior pide más.
    wanted: VecDeque<(usize, f32)>,
    now: usize,
    /// Lo que se ha pedido últimamente, para llegar al pico en línea recta.
    ramp: Vec<f32>,
    sum: f64,
    true_peak: bool,
    taps: [[f32; TAPS]; 3],
    near: [[f32; TAPS]; 2],
}

pub struct Limiter {
    rate: f64,
    gain: f32,
    ceiling: f32,
    decay: f32,
    /// Cuánto se baja, como en el limitador de la salida: 1 menos la ganancia. Y lo más desde que se preguntó.
    reduction: f32,
    most: f32,
    ahead: Ahead,
}

impl Limiter {
    pub fn new(rate: f64) -> Self {
        let mut l = Limiter { rate, gain: 1.0, ceiling: 1.0, decay: 0.0, reduction: 0.0, most: 0.0, ahead: Ahead {
            frames: 0, line: Line::default(), wanted: VecDeque::with_capacity((MOST_AHEAD * rate) as usize + 2), now: 0, ramp: vec![0.0; 1], sum: 0.0, true_peak: false,
            taps: std::array::from_fn(|n| std::array::from_fn(|k| {
                let d = k as f64 - TAPS as f64 / 2.0 + 1.0 - (n + 1) as f64 / 4.0;
                let a = std::f64::consts::PI * d;
                (a.sin() / a * (0.5 + 0.5 * (a / (TAPS as f64 / 2.0)).cos())) as f32
            })),
            near: [[0.0; TAPS]; 2],
        } };
        for (param, value) in [0.0, -0.3, 0.1].into_iter().enumerate() {
            l.set(param, value);
        }
        l
    }

    /// Prepara lo que mira hacia delante. Lo que hubiera de camino se pierde.
    fn look(&mut self, frames: usize, true_peak: bool) {
        let a = &mut self.ahead;
        if frames == a.frames && true_peak == a.true_peak {
            return;
        }
        (a.frames, a.true_peak) = (frames, true_peak);
        a.line.set(frames + if true_peak { BETWEEN } else { 0 });
        a.ramp = vec![0.0; frames + 1];
        self.forget();
    }

    fn forget(&mut self) {
        let a = &mut self.ahead;
        a.line.reset();
        a.wanted.clear();
        a.ramp.fill(0.0);
        (a.now, a.sum) = (0, 0.0);
        a.near = [[0.0; TAPS]; 2];
        self.reduction = 0.0;
    }

    fn look_ahead(&mut self, l: &mut [f32], r: &mut [f32]) {
        let a = &mut self.ahead;
        let size = a.ramp.len();
        for (l, r) in l.iter_mut().zip(r) {
            *l *= self.gain;
            *r *= self.gain;
            let mut peak = l.abs().max(r.abs());
            if a.true_peak {
                peak = 0.0;
                for (near, x) in a.near.iter_mut().zip([*l, *r]) {
                    near.copy_within(1.., 0);
                    near[TAPS - 1] = x;
                    peak = peak.max(near[TAPS / 2 - 1].abs());
                    // Lo de entre medias, solo si puede llegar al techo.
                    if near[TAPS / 2 - 1].abs().max(near[TAPS / 2].abs()) > self.ceiling * 0.5 {
                        for taps in &a.taps {
                            peak = peak.max(near.iter().zip(taps).map(|(x, t)| x * t).sum::<f32>().abs());
                        }
                    }
                }
            }
            let need = if peak > self.ceiling { 1.0 - self.ceiling / peak } else { 0.0 };
            while a.wanted.back().is_some_and(|w| w.1 <= need) {
                a.wanted.pop_back();
            }
            a.wanted.push_back((a.now, need));
            if a.wanted.front().is_some_and(|w| w.0 + size <= a.now) {
                a.wanted.pop_front();
            }
            // Lo más que se va a pedir desde aquí hasta donde se mira, y al dejar de pedirlo, la caída.
            let most = a.wanted.front().map_or(0.0, |w| w.1);
            self.reduction = most.max(if self.reduction > 1e-6 { self.reduction * self.decay } else { 0.0 });
            // La media de lo último llega justo a tiempo, sin escalones.
            let slot = &mut a.ramp[a.now % size];
            a.sum += (self.reduction - *slot) as f64;
            *slot = self.reduction;
            a.now += 1;
            let down = ((a.sum / size as f64) as f32).clamp(0.0, 1.0);
            self.most = self.most.max(down);
            a.line.process(std::slice::from_mut(l), std::slice::from_mut(r));
            *l *= 1.0 - down;
            *r *= 1.0 - down;
        }
    }
}

impl Effect for Limiter {
    fn latency(&self) -> usize {
        self.ahead.frames + if self.ahead.true_peak { BETWEEN } else { 0 }
    }

    fn set(&mut self, param: usize, value: f64) {
        let linear = |db: f64| from_db(db) as f32;
        match param {
            0 => self.gain = linear(value),
            1 => self.ceiling = linear(value.min(0.0)),
            2 => self.decay = (-1.0 / (value.max(0.001) * self.rate)).exp() as f32,
            3 => self.look((value.clamp(0.0, MOST_AHEAD) * self.rate).round() as usize, self.ahead.true_peak),
            _ => self.look(self.ahead.frames, value >= 0.5),
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        if self.latency() > 0 {
            return self.look_ahead(l, r);
        }
        for (l, r) in l.iter_mut().zip(r) {
            *l *= self.gain;
            *r *= self.gain;
            let peak = l.abs().max(r.abs());
            self.reduction = if self.reduction > 1e-6 { self.reduction * self.decay } else { 0.0 };
            if peak * (1.0 - self.reduction) > self.ceiling {
                self.reduction = 1.0 - self.ceiling / peak;
                self.most = self.most.max(self.reduction);
            }
            if self.reduction > 0.0 {
                let gain = 1.0 - self.reduction;
                *l *= gain;
                *r *= gain;
            }
        }
    }

    fn meter(&mut self) -> f32 {
        let most = std::mem::take(&mut self.most);
        if most > 0.0 { -20.0 * (1.0 - most).log10() } else { 0.0 }
    }

    fn reset(&mut self) {
        self.forget();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const RATE: f64 = 48000.0;

    fn limiter(params: &[f64]) -> Limiter {
        let mut lim = Limiter::new(RATE);
        for (i, v) in params.iter().enumerate() {
            lim.set(i, *v);
        }
        lim
    }

    fn run(params: &[f64], input: impl Fn(usize) -> f32, frames: usize) -> Vec<f32> {
        run_on(&mut limiter(params), input, frames)
    }

    fn run_on(lim: &mut Limiter, input: impl Fn(usize) -> f32, frames: usize) -> Vec<f32> {
        let mut l: Vec<f32> = (0..frames).map(input).collect();
        let mut r = l.clone();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            lim.process(l, r);
        }
        assert_eq!(l, r);
        l
    }

    fn sine(level: f32) -> impl Fn(usize) -> f32 {
        move |i| level * (TAU * 100.0 * i as f64 / RATE).sin() as f32
    }

    fn peak(x: &[f32]) -> f32 {
        x.iter().fold(0.0, |m, x| m.max(x.abs()))
    }

    #[test]
    fn under_the_ceiling_it_only_adds_the_gain() {
        let input: Vec<f32> = (0..4800).map(sine(0.5)).collect();
        assert_eq!(run(&[0.0, -0.3, 0.1], sine(0.5), 4800), input);
        let up = run(&[6.0, 0.0, 0.1], sine(0.25), 4800);
        assert!((peak(&up) - 0.25 * 10f32.powf(0.3)).abs() < 1e-3, "{}", peak(&up));
    }

    #[test]
    fn nothing_goes_over_the_ceiling() {
        // 12 dB más contra un techo de -6 dB: nunca pasa, y al final, lo toca.
        let ceiling = 10f32.powf(-6.0 / 20.0);
        let out = run(&[12.0, -6.0, 0.1], sine(0.9), 48000);
        assert!(peak(&out) <= ceiling * 1.000001, "{}", peak(&out));
        assert!(peak(&out[43200..]) > ceiling * 0.99);
    }

    #[test]
    fn the_meter_shows_the_most_it_went_down() {
        let mut lim = limiter(&[0.0, 0.0, 0.1]);
        run_on(&mut lim, |i| if i == 100 { 2.0 } else { 0.01 }, 4800);
        assert!((lim.meter() - 6.0206).abs() < 1e-3);
        assert_eq!(lim.meter(), 0.0);
    }

    #[test]
    fn it_lets_go_with_the_release() {
        // Tras un golpe que lo hace bajar a la mitad, una señal floja sube con la caída de 100 ms.
        let input = |i: usize| if i == 0 { 2.0 } else { 0.01 };
        let out = run(&[0.0, 0.0, 0.1], input, 9600);
        assert!((out[0] - 1.0).abs() < 1e-6);
        let gain = out[4800] / 0.01;
        assert!((gain - (1.0 - 0.5 * (-1f32).exp())).abs() < 1e-3, "{gain}");
    }

    #[test]
    fn looking_ahead_it_is_late_never_goes_over_and_does_not_bend_the_peaks() {
        // Un seno que de golpe pasa del techo.
        let loud = |i: usize| (if i < 9600 { 0.3 } else { 0.9 }) * (TAU * 1000.0 * i as f64 / RATE).sin() as f32;
        let out = run(&[0.0, -6.0, 0.1, 0.003], loud, 19200);
        let ceiling = 10f32.powf(-6.0 / 20.0);
        assert!(peak(&out) <= ceiling * 1.0001, "{}", peak(&out));
        assert!(peak(&out[16000..]) > ceiling * 0.98);
        // Lo que no pasa, tal cual, 144 muestras después.
        assert!((0..9000).all(|i| (out[i + 144] - loud(i)).abs() < 1e-6));
        // Sin deformarlo: casi no hay tercer armónico, y sin mirar, sí.
        let third = |x: &[f32]| {
            let (mut re, mut im) = (0.0, 0.0);
            for (i, v) in x.iter().enumerate() {
                let w = 0.5 - 0.5 * (TAU * i as f64 / x.len() as f64).cos();
                re += *v as f64 * w * (TAU * 3000.0 * i as f64 / RATE).cos();
                im += *v as f64 * w * (TAU * 3000.0 * i as f64 / RATE).sin();
            }
            re.hypot(im) * 4.0 / x.len() as f64
        };
        let hard = run(&[0.0, -6.0, 0.005, 0.0], loud, 19200);
        let soft = run(&[0.0, -6.0, 0.005, 0.003], loud, 19200);
        assert!(third(&soft[14400..]) < third(&hard[14400..]) * 0.2, "{} {}", third(&soft[14400..]), third(&hard[14400..]));
    }

    #[test]
    fn it_can_count_what_there_is_between_samples() {
        // A un cuarto de la frecuencia y a 45 grados, las muestras se quedan 3 dB por debajo del pico de verdad.
        let between = |i: usize| 0.9 * (TAU * (i as f64 / 4.0 + 0.125)).sin() as f32;
        let level = |x: &[f32]| peak(&x[4800..]) * std::f32::consts::SQRT_2;
        assert!(level(&run(&[0.0, -6.0, 0.1, 0.002, 0.0], between, 9600)) > 0.68);
        let out = level(&run(&[0.0, -6.0, 0.1, 0.002, 1.0], between, 9600));
        assert!((out - 0.501).abs() < 0.02, "{out}");
        assert_eq!(limiter(&[0.0, 0.0, 0.1, 0.002, 1.0]).latency(), 96 + 6);
    }
}
