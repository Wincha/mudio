//! Ecualizador dinámico: cuatro campanas que solo suben o bajan cuando lo que suena en su sitio pasa del umbral. Quita un golpe
//! de graves o una ese sin tocar lo demás ni cuando no hace falta.

use super::filters::Biquad;
use super::{Effect, MAX_BLOCK};
use std::f64::consts::PI;

pub const BANDS: usize = 4;
/// Frecuencia, anchura, umbral y recorrido de cada una. Detrás, el ataque y la caída de todas.
const EACH: usize = 4;
const STEP: usize = 16;
/// A estos decibelios por encima del umbral ya hace todo lo que puede.
const FULL: f64 = 12.0;

struct Band {
    params: [f64; EACH],
    /// Para escuchar solo su sitio.
    ears: Bandpass,
    filter: Biquad,
    level: f32,
    gain: f64,
}

/// Paso banda de Simper, de los dos lados juntos.
#[derive(Default)]
struct Bandpass {
    z: [f32; 2],
    a: [f32; 3],
    k: f32,
}

impl Bandpass {
    fn tune(&mut self, freq: f64, q: f64, rate: f64) {
        let g = (PI * freq.min(rate * 0.45) / rate).tan() as f32;
        self.k = (1.0 / q) as f32;
        let a1 = 1.0 / (1.0 + g * (g + self.k));
        self.a = [a1, g * a1, g * g * a1];
    }

    fn next(&mut self, x: f32) -> f32 {
        let v3 = x - self.z[1];
        let v1 = self.a[0] * self.z[0] + self.a[1] * v3;
        let v2 = self.z[1] + self.a[1] * self.z[0] + self.a[2] * v3;
        self.z = [2.0 * v1 - self.z[0], 2.0 * v2 - self.z[1]];
        v1 * self.k
    }
}

pub struct DynamicEq {
    rate: f64,
    bands: [Band; BANDS],
    attack: f64,
    release: f64,
    mono: Vec<f32>,
    most: f64,
}

impl DynamicEq {
    pub fn new(rate: f64) -> Self {
        let mut e = DynamicEq {
            rate, attack: 0.01, release: 0.12, mono: vec![0.0; MAX_BLOCK], most: 0.0,
            bands: std::array::from_fn(|_| Band { params: [1000.0, 1.0, -24.0, 0.0], ears: Bandpass::default(), filter: Biquad::new(), level: 0.0, gain: 0.0 }),
        };
        e.bands.iter_mut().for_each(|b| b.ears.tune(1000.0, 1.0, rate));
        e
    }
}

impl Effect for DynamicEq {
    fn set(&mut self, param: usize, value: f64) {
        if let Some(b) = self.bands.get_mut(param / EACH) {
            b.params[param % EACH] = value;
            b.ears.tune(b.params[0], b.params[1], self.rate);
            b.filter.bell(b.params[0], b.gain, b.params[1], self.rate);
        } else if param == BANDS * EACH {
            self.attack = value;
        } else {
            self.release = value;
        }
    }

    fn meter(&mut self) -> f32 {
        std::mem::take(&mut self.most) as f32
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        // Lo que decide es lo que entra, no lo que ya ha cambiado otra banda.
        let mono = &mut self.mono[..l.len()];
        for (m, (l, r)) in mono.iter_mut().zip(l.iter().zip(r.iter())) {
            *m = (l + r) * 0.5;
        }
        for b in &mut self.bands {
            let [freq, q, threshold, range] = b.params;
            if range == 0.0 && b.gain == 0.0 {
                continue;
            }
            // Aguanta unas vueltas de su frecuencia: si no, el nivel bajaría en cada una.
            let hold = (-freq / (3.0 * self.rate)).exp() as f32;
            for ((l, r), m) in l.chunks_mut(STEP).zip(r.chunks_mut(STEP)).zip(mono.chunks(STEP)) {
                for x in m {
                    b.level = b.ears.next(*x).abs().max(b.level * hold);
                }
                let over = 20.0 * (b.level.max(1e-6) as f64).log10() - threshold;
                let wanted = range * (over / FULL).clamp(0.0, 1.0);
                let time = if wanted.abs() > b.gain.abs() { self.attack } else { self.release };
                let before = b.gain;
                b.gain = wanted + (b.gain - wanted) * (-(m.len() as f64) / (time.max(1e-4) * self.rate)).exp();
                if b.gain.abs() < 1e-4 {
                    b.gain = 0.0;
                }
                if b.gain != before {
                    b.filter.bell(freq, b.gain, q, self.rate);
                }
                if b.gain != 0.0 || before != 0.0 {
                    b.filter.process(l, r);
                }
                self.most = self.most.max(-b.gain);
            }
        }
    }

    fn reset(&mut self) {
        for b in &mut self.bands {
            b.ears.z = [0.0; 2];
            b.filter.reset();
            b.level = 0.0;
            b.gain = 0.0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{at, sine};
    use super::*;

    /// Medio segundo del seno ya asentado: cuánto cambia, en dB.
    fn change(e: &mut DynamicEq, freq: f64, level: f64) -> f64 {
        let (mut l, mut r) = (sine(freq, level, 48000), sine(freq, level, 48000));
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            e.process(l, r);
        }
        20.0 * (at(&l[24000..], freq) / level).log10()
    }
    fn of(changes: &[(usize, f64)]) -> DynamicEq {
        let mut e = DynamicEq::new(48000.0);
        for &(i, x) in changes {
            e.set(i, x);
        }
        e
    }

    #[test]
    fn it_only_works_on_what_is_loud_in_its_place() {
        // 1 kHz, umbral a -24, hasta 9 dB menos.
        let cut = [(0, 1000.0), (1, 2.0), (2, -24.0), (3, -9.0)];
        assert!(change(&mut of(&cut), 1000.0, 0.03).abs() < 0.05);
        assert!((change(&mut of(&cut), 1000.0, 0.5) + 9.0).abs() < 0.2);
        // 6 dB por encima del umbral, la mitad.
        assert!((change(&mut of(&cut), 1000.0, 10f64.powf(-18.0 / 20.0)) + 4.5).abs() < 0.4);
        assert!(change(&mut of(&cut), 100.0, 0.5).abs() < 0.1);
        // Y hacia arriba.
        assert!((change(&mut of(&[(4, 1000.0), (5, 2.0), (6, -24.0), (7, 6.0)]), 1000.0, 0.4) - 6.0).abs() < 0.2);
    }

    #[test]
    fn it_lets_go_and_shows_how_much_it_went_down() {
        let mut e = of(&[(0, 1000.0), (3, -9.0), (17, 0.05)]);
        change(&mut e, 1000.0, 0.5);
        assert!((e.meter() - 9.0).abs() < 0.2 && e.meter() == 0.0);
        assert!(change(&mut e, 1000.0, 0.01).abs() < 0.05);
    }
}
