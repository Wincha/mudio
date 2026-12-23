//! Filtro con LFO al compás: el corte sube y baja con la forma elegida, enganchado a los pasos de la canción.
//! Parada, sigue solo, al último tempo que conoció.

use super::{Clock, Effect};
use crate::synth::{Output, Svf};
use std::f64::consts::{PI, TAU};

/// Lo que dura una vuelta del LFO, en pasos: de 1/32 a cuatro compases.
const CYCLES: [f64; 8] = [0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 32.0, 64.0];
/// Cada cuántas muestras se mueve el corte.
const CHUNK: usize = 16;
const SINE: usize = 0;
const TRIANGLE: usize = 1;
const SAW: usize = 2;
const SQUARE: usize = 3;

pub struct AutoFilter {
    rate: f64,
    clock: Clock,
    kind: usize,
    cutoff: f64,
    /// Lo contrario de la resonancia, como lo quiere el filtro.
    k: f32,
    /// Octavas que sube y baja.
    depth: f64,
    cycle: f64,
    shape: usize,
    offset: f64,
    spread: f64,
    /// Frames de un paso, el último que se supo; parada, vale para seguir sola.
    step_frames: f64,
    /// Por dónde va, en vueltas, si la canción está parada.
    free: f64,
    filters: [Svf; 2],
    /// Octavas que se mueve con lo que entra, y su nivel, que sube enseguida y baja a su paso.
    follow: f64,
    falls: f32,
    level: f32,
}

/// Lo que queda del nivel en cada trozo, si tarda eso en bajar.
fn fall(seconds: f64, rate: f64) -> f32 {
    (-(CHUNK as f64) / (seconds.max(0.005) * rate)).exp() as f32
}

impl AutoFilter {
    pub fn new(rate: f64) -> Self {
        AutoFilter {
            rate, clock: Clock::STOPPED, kind: 0, cutoff: 1000.0, k: 1.4, depth: 2.0, cycle: 16.0, shape: SINE, offset: 0.0, spread: 0.0,
            step_frames: rate / 8.0, free: 0.0, filters: [Svf::default(); 2], follow: 0.0, falls: fall(0.15, rate), level: 0.0,
        }
    }

    /// El LFO en ese punto, de -1 a 1. El ruido es un valor por vuelta, el mismo cada vez que suena esa vuelta.
    fn lfo(&self, at: f64) -> f64 {
        let lap = at.floor();
        let u = at - lap;
        match self.shape {
            SINE => (TAU * u).sin(),
            TRIANGLE => {
                if u < 0.25 {
                    4.0 * u
                } else if u < 0.75 {
                    2.0 - 4.0 * u
                } else {
                    4.0 * u - 4.0
                }
            }
            SAW => 2.0 * u - 1.0,
            SQUARE => {
                if u < 0.5 { 1.0 } else { -1.0 }
            }
            _ => {
                let mut x = (lap as i64 as u64).wrapping_add(0x9E37_79B9_7F4A_7C15);
                x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
                x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
                x ^= x >> 31;
                2.0 * ((x >> 11) as f64 / (1u64 << 53) as f64) - 1.0
            }
        }
    }
}

impl Effect for AutoFilter {
    fn set(&mut self, param: usize, value: f64) {
        let index = |len: usize| (value.round().max(0.0) as usize).min(len - 1);
        match param {
            0 => self.kind = index(3),
            1 => self.cutoff = value.clamp(20.0, 20000.0),
            2 => self.k = (2.0 * (1.0 - 0.95 * value.clamp(0.0, 1.0))) as f32,
            3 => self.depth = value.max(0.0),
            4 => self.cycle = CYCLES[index(CYCLES.len())],
            5 => self.shape = index(5),
            6 => self.offset = value,
            7 => self.spread = value.clamp(0.0, 1.0),
            8 => self.follow = value,
            _ => self.falls = fall(value, self.rate),
        }
    }

    fn clock(&mut self, clock: Clock) {
        self.clock = clock;
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let Clock { step, step_frames } = self.clock;
        let playing = step.is_finite() && step_frames > 0.0;
        if playing {
            self.step_frames = step_frames;
        }
        let per_frame = 1.0 / (self.cycle * self.step_frames);
        let mut at = if playing { step / self.cycle + self.offset } else { self.free };
        let output = match self.kind {
            1 => Output::Band,
            2 => Output::High,
            _ => Output::Low,
        };
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let moved = if self.follow == 0.0 {
                0.0
            } else {
                let peak = l.iter().chain(r.iter()).fold(0.0f32, |a, x| a.max(x.abs()));
                self.level = peak.max(self.level * self.falls);
                // De -48 dB a cero, de 0 a 1: como se oye.
                self.follow * (1.0 + 20.0 * (self.level.max(1e-6) as f64).log10() / 48.0).clamp(0.0, 1.0)
            };
            for (side, x) in [l, r].into_iter().enumerate() {
                let lfo = self.lfo(at + side as f64 * self.spread * 0.5);
                let freq = (self.cutoff * 2f64.powf(self.depth * lfo + moved)).clamp(20.0, 0.45 * self.rate);
                let g = (PI * freq / self.rate).tan() as f32;
                self.filters[side].process([x, &mut []], g, self.k, output);
            }
            at += CHUNK as f64 * per_frame;
        }
        self.free = at;
    }

    fn reset(&mut self) {
        self.level = 0.0;
        self.filters = [Svf::default(); 2];
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;
    const STEP: f64 = 6000.0;

    /// Pasa un seno; con `from`, la canción suena desde ese paso, y si no, parada.
    fn run(params: &[f64], freq: f64, from: Option<f64>, frames: usize) -> [Vec<f32>; 2] {
        let mut fx = AutoFilter::new(RATE);
        for (i, v) in params.iter().enumerate() {
            fx.set(i, *v);
        }
        let mut l: Vec<f32> = (0..frames).map(|i| (TAU * freq * i as f64 / RATE).sin() as f32).collect();
        let mut r = l.clone();
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            fx.clock(from.map_or(Clock::STOPPED, |from| Clock { step: from + (b * 128) as f64 / STEP, step_frames: STEP }));
            fx.process(l, r);
        }
        [l, r]
    }

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt() * 2f64.sqrt()
    }

    /// Paso bajo en 500 Hz, sin resonancia, que sube y baja dos octavas cada compás con un seno.
    const BASE: [f64; 8] = [0.0, 500.0, 0.0, 2.0, 5.0, 0.0, 0.0, 0.0];

    #[test]
    fn without_depth_it_is_a_plain_filter() {
        let still = [0.0, 500.0, 0.0, 0.0, 5.0, 0.0, 0.0, 0.0];
        assert!(rms(&run(&still, 100.0, None, 24000)[0][12000..]) > 0.9);
        assert!(rms(&run(&still, 8000.0, None, 24000)[0][12000..]) < 0.01);
        // Paso alto, al revés.
        let high = [2.0, 500.0, 0.0, 0.0, 5.0, 0.0, 0.0, 0.0];
        assert!(rms(&run(&high, 100.0, None, 24000)[0][12000..]) < 0.05);
        assert!(rms(&run(&high, 8000.0, None, 24000)[0][12000..]) > 0.9);
    }

    #[test]
    fn it_opens_and_closes_with_the_song() {
        // En el paso 4 (un cuarto de vuelta) el corte está en 2 kHz; en el 12, en 125 Hz.
        let [l, _] = run(&BASE, 2000.0, Some(0.0), 16 * 6000);
        let around = |step: usize| rms(&l[step * 6000 - 1200..step * 6000 + 1200]);
        assert!(around(4) > 0.4, "{}", around(4));
        assert!(around(12) < around(4) / 20.0, "{} {}", around(12), around(4));
        // Empezando en el paso 8, el paso 12 de la canción está a 4 pasos: igual de cerrado.
        let [late, _] = run(&BASE, 2000.0, Some(8.0), 8 * 6000);
        let at12 = rms(&late[4 * 6000 - 1200..4 * 6000 + 1200]);
        assert!((at12 - around(12)).abs() < 0.01, "{at12}");
        // La mitad de separación pone los lados en contra.
        let [l, r] = run(&[0.0, 500.0, 0.0, 2.0, 5.0, 0.0, 0.0, 1.0], 2000.0, Some(0.0), 16 * 6000);
        assert!(rms(&l[3 * 6000..5 * 6000]) > 10.0 * rms(&r[3 * 6000..5 * 6000]));
    }

    #[test]
    fn stopped_it_keeps_moving_and_noise_repeats() {
        let [l, _] = run(&BASE, 2000.0, None, 16 * 6000);
        let levels: Vec<f64> = (0..16).map(|s| rms(&l[s * 6000..s * 6000 + 1200])).collect();
        let (low, high) = levels.iter().fold((f64::MAX, 0.0f64), |(a, b), x| (a.min(*x), b.max(*x)));
        assert!(high > 10.0 * low, "{levels:?}");
        // El ruido cambia cada vuelta, y es el mismo al volver a tocar.
        let noise = [0.0, 500.0, 0.3, 3.0, 1.0, 4.0, 0.0, 0.0];
        let a = run(&noise, 2000.0, Some(0.0), 48000);
        assert_eq!(a, run(&noise, 2000.0, Some(0.0), 48000));
        let steps: Vec<f64> = (0..8).map(|s| rms(&a[0][s * 6000 + 2000..s * 6000 + 5000])).collect();
        assert!(steps.windows(2).any(|w| (w[0] - w[1]).abs() > 0.05), "{steps:?}");
    }
}
