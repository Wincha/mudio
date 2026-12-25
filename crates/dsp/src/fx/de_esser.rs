//! De-esser: baja las eses y las tes cuando pasan del umbral. Escucha solo los agudos, desde la frecuencia elegida,
//! y baja solo esos (con un shelf de agudos que se mueve) o todo.

use super::Effect;
use crate::synth::{Output, Svf};
use crate::math::from_db;
use std::f64::consts::PI;

const ATTACK: f64 = 0.0005;
const RELEASE: f64 = 0.05;
/// Cada cuántas muestras se recalcula el shelf.
const CHUNK: usize = 16;
/// Butterworth: plano hasta el corte.
const K: f32 = std::f32::consts::SQRT_2;

pub struct DeEsser {
    rate: f64,
    /// El corte, ya como lo quiere el filtro.
    tan: f64,
    threshold: f64,
    range: f64,
    /// Baja todo, y no solo los agudos.
    all: bool,
    /// Los agudos de cada lado, que son lo que se escucha.
    detector: Svf,
    high: [[f32; CHUNK]; 2],
    /// El shelf que los baja, sus estados por lado.
    shelf: [[f32; 2]; 2],
    attack: f64,
    release: f64,
    /// Cuánto se baja ahora, en dB, y lo más desde que se preguntó.
    reduction: f64,
    most: f64,
}

impl DeEsser {
    pub fn new(rate: f64) -> Self {
        let mut d = DeEsser {
            rate, tan: 0.0, threshold: -30.0, range: 8.0, all: false, detector: Svf::default(), high: [[0.0; CHUNK]; 2], shelf: [[0.0; 2]; 2],
            attack: (-1.0 / (ATTACK * rate)).exp(), release: (-1.0 / (RELEASE * rate)).exp(), reduction: 0.0, most: 0.0,
        };
        d.set(0, 6000.0);
        d
    }

    /// Shelf de agudos de A. Simper: arriba baja a `gain`, abajo deja igual. A ganancia 1, la señal sale tal cual.
    fn shelf(&mut self, sides: [&mut [f32]; 2], gain: f64) {
        let a = gain.sqrt();
        let g = (self.tan * a.sqrt()) as f32;
        let k = K;
        let (m0, m1, m2) = ((a * a) as f32, k * ((1.0 - a) * a) as f32, (1.0 - a * a) as f32);
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        let a3 = g * a2;
        for (side, z) in sides.into_iter().zip(&mut self.shelf) {
            let [mut z1, mut z2] = *z;
            for x in side {
                let v3 = *x - z2;
                let v1 = a1 * z1 + a2 * v3;
                let v2 = z2 + a2 * z1 + a3 * v3;
                z1 = 2.0 * v1 - z1;
                z2 = 2.0 * v2 - z2;
                *x = m0 * *x + m1 * v1 + m2 * v2;
            }
            *z = [z1, z2].map(|z| if z.abs() < 1e-15 { 0.0 } else { z });
        }
    }
}

impl Effect for DeEsser {
    fn set(&mut self, param: usize, value: f64) {
        match param {
            0 => self.tan = (PI * value.clamp(20.0, 0.45 * self.rate) / self.rate).tan(),
            1 => self.threshold = value,
            2 => self.range = value.max(0.0),
            _ => self.all = value.round() == 1.0,
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let n = l.len();
            let [hl, hr] = &mut self.high;
            hl[..n].copy_from_slice(l);
            hr[..n].copy_from_slice(r);
            self.detector.process([&mut hl[..n], &mut hr[..n]], self.tan as f32, K, Output::High);
            for i in 0..n {
                let level = hl[i].abs().max(hr[i].abs());
                let over = if level > 1e-6 { 20.0 * (level as f64).log10() - self.threshold } else { 0.0 };
                let wanted = over.clamp(0.0, self.range);
                if wanted == 0.0 && self.reduction < 1e-6 {
                    self.reduction = 0.0;
                    continue;
                }
                let coef = if wanted > self.reduction { self.attack } else { self.release };
                self.reduction = wanted + (self.reduction - wanted) * coef;
                self.most = self.most.max(self.reduction);
                if self.all {
                    let gain = from_db(-self.reduction) as f32;
                    l[i] *= gain;
                    r[i] *= gain;
                }
            }
            if !self.all {
                // El shelf sigue andando aunque no baje nada: así no salta cuando empieza.
                self.shelf([l, r], from_db(-self.reduction));
            }
        }
    }

    fn meter(&mut self) -> f32 {
        std::mem::take(&mut self.most) as f32
    }

    fn reset(&mut self) {
        self.detector = Svf::default();
        self.shelf = [[0.0; 2]; 2];
        self.reduction = 0.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const RATE: f64 = 48000.0;

    fn run(params: &[f64], input: impl Fn(f64) -> f64, frames: usize) -> (Vec<f32>, Vec<f32>) {
        let mut d = DeEsser::new(RATE);
        for (i, v) in params.iter().enumerate() {
            d.set(i, *v);
        }
        run_on(&mut d, input, frames)
    }

    fn run_on(d: &mut DeEsser, input: impl Fn(f64) -> f64, frames: usize) -> (Vec<f32>, Vec<f32>) {
        let dry: Vec<f32> = (0..frames).map(|i| input(i as f64 / RATE) as f32).collect();
        let (mut l, mut r) = (dry.clone(), dry.clone());
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            d.process(l, r);
        }
        assert_eq!(l, r);
        (dry, l)
    }

    /// Cuánto hay de esa frecuencia, en un número entero de vueltas del final.
    fn amplitude(x: &[f32], freq: f64) -> f64 {
        let n = 4800;
        let x = &x[x.len() - n..];
        let (mut s, mut c) = (0.0, 0.0);
        for (i, v) in x.iter().enumerate() {
            let phase = TAU * freq * i as f64 / RATE;
            s += *v as f64 * phase.sin();
            c += *v as f64 * phase.cos();
        }
        2.0 * (s * s + c * c).sqrt() / n as f64
    }

    const SPLIT: [f64; 4] = [6000.0, -30.0, 12.0, 0.0];
    const ALL: [f64; 4] = [6000.0, -30.0, 12.0, 1.0];

    #[test]
    fn the_lows_pass_untouched() {
        let tone = |t: f64| 0.5 * (TAU * 300.0 * t).sin();
        let (dry, wet) = run(&SPLIT, tone, 9600);
        assert_eq!(dry, wet);
    }

    #[test]
    fn loud_highs_go_down_by_the_range() {
        let ess = |t: f64| 0.5 * (TAU * 8000.0 * t).sin();
        // Todo: la señal entera baja 12 dB.
        let (dry, wet) = run(&ALL, ess, 9600);
        let ratio = amplitude(&wet, 8000.0) / amplitude(&dry, 8000.0);
        assert!((ratio - 10f64.powf(-12.0 / 20.0)).abs() < 0.01, "{ratio}");
        // Solo los agudos: también baja, y mucho.
        let (dry, wet) = run(&SPLIT, ess, 9600);
        assert!(amplitude(&wet, 8000.0) / amplitude(&dry, 8000.0) < 0.5);
    }

    #[test]
    fn the_meter_shows_the_most_it_went_down() {
        let mut d = DeEsser::new(RATE);
        for (i, v) in SPLIT.iter().enumerate() {
            d.set(i, *v);
        }
        run_on(&mut d, |t| 0.5 * (TAU * 8000.0 * t).sin(), 9600);
        let most = d.meter();
        // Los pasos por cero lo sueltan un poco cada vez.
        assert!((most - 12.0).abs() < 0.1, "{most}");
        assert_eq!(d.meter(), 0.0);
    }

    #[test]
    fn split_it_keeps_the_lows_while_it_lowers_the_highs() {
        let both = |t: f64| 0.5 * (TAU * 300.0 * t).sin() + 0.5 * (TAU * 8000.0 * t).sin();
        let (_, split) = run(&SPLIT, both, 9600);
        let (_, all) = run(&ALL, both, 9600);
        assert!((amplitude(&split, 300.0) - 0.5).abs() < 0.005, "{}", amplitude(&split, 300.0));
        assert!(amplitude(&all, 300.0) < 0.2, "{}", amplitude(&all, 300.0));
        assert!(amplitude(&split, 8000.0) < 0.25);
    }
}
