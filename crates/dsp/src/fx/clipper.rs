//! Recortador: lo que pasa del techo se corta, de golpe o doblándose antes de llegar. Aguanta los golpes de batería sin el
//! bombeo de un limitador, así que suele ir justo delante de él. Trabaja a cuatro veces la frecuencia, con filtros de fase
//! lineal: los que la giran cambian la forma de la onda, y lo recortado volvería a pasarse del techo.

use super::{Effect, Smooth};
use crate::math::from_db;
use std::f64::consts::PI;

const OVER: usize = 4;
/// Coeficientes del filtro, impares para que el retraso sea entero.
const TAPS: usize = 129;
/// Lo que tarda en salir lo que entra, entre la ida y la vuelta.
const LATE: usize = (TAPS - 1) / OVER;
/// Lo que cabe del filtro a la frecuencia de siempre.
const IN: usize = TAPS / OVER + 1;

/// Seno cardinal con ventana de Kaiser: deja pasar hasta unos 19 kHz y quita lo que no cabe.
fn kernel(rate: f64) -> [f32; TAPS] {
    let bessel = |x: f64| (1..24).fold((1.0, 1.0), |(sum, term), k| {
        let term = term * (x / 2.0 / k as f64).powi(2);
        (sum + term, term)
    }).0;
    let cut = 21_800f64.min(rate * 0.454) / (rate * OVER as f64);
    let mut h: [f64; TAPS] = std::array::from_fn(|i| {
        let x = i as f64 - (TAPS - 1) as f64 / 2.0;
        let edge = 2.0 * x / (TAPS - 1) as f64;
        let sinc = if x == 0.0 { 2.0 * cut } else { (2.0 * PI * cut * x).sin() / (PI * x) };
        sinc * bessel(6.0 * (1.0 - edge * edge).max(0.0).sqrt()) / bessel(6.0)
    });
    let sum: f64 = h.iter().sum();
    h.iter_mut().for_each(|x| *x /= sum);
    h.map(|x| x as f32)
}

/// Lo que recuerda un lado: lo que ha entrado, y lo recortado a cuatro veces la frecuencia. Van dos veces, para leer seguido.
#[derive(Clone)]
struct Side {
    before: [f32; 2 * IN],
    at: usize,
    after: [f32; 2 * TAPS],
    end: usize,
}

impl Side {
    fn new() -> Self {
        Side { before: [0.0; 2 * IN], at: 0, after: [0.0; 2 * TAPS], end: 0 }
    }

    #[inline(always)]
    fn next(&mut self, h: &[f32; TAPS], x: f32, knee: f32) -> f32 {
        self.at = if self.at == 0 { IN - 1 } else { self.at - 1 };
        self.before[self.at] = x;
        self.before[self.at + IN] = x;
        let recent = &self.before[self.at..self.at + IN];
        for phase in 0..OVER {
            // Entre dos muestras van ceros: solo cuenta uno de cada cuatro coeficientes.
            let sum: f32 = recent.iter().zip(h[phase..].iter().step_by(OVER)).map(|(x, h)| x * h).sum();
            self.end = if self.end == 0 { TAPS - 1 } else { self.end - 1 };
            let y = clip(sum * OVER as f32, knee);
            self.after[self.end] = y;
            self.after[self.end + TAPS] = y;
        }
        // El último que ha entrado está tres de cada cuatro por delante: así el retraso es entero.
        self.after[self.end + OVER - 1..self.end + TAPS].iter().zip(h).map(|(x, h)| x * h).sum::<f32>()
    }
}

pub struct Clipper {
    /// Lo que se sube antes, el techo y dónde empieza a doblarse, de 0 (nada) a 1.
    gain: Smooth,
    ceiling: Smooth,
    soft: Smooth,
    kernel: Box<[f32; TAPS]>,
    sides: [Side; 2],
    most: f32,
    started: bool,
}

/// `knee`: hasta dónde es una recta. De ahí al techo, una curva que llega plana.
#[inline(always)]
fn clip(x: f32, knee: f32) -> f32 {
    let a = x.abs();
    if a <= knee {
        return x;
    }
    // Parte del mismo sitio y con la misma pendiente: no se nota dónde empieza.
    let room = 1.0 - knee;
    let over = if room < 1e-4 { 1.0 } else { ((a - knee) / (2.0 * room)).min(1.0) };
    (knee + room * (2.0 * over - over * over)).min(1.0).copysign(x)
}

impl Clipper {
    pub fn new(rate: f64) -> Self {
        Clipper {
            gain: Smooth::new(1.0), ceiling: Smooth::new(1.0), soft: Smooth::new(0.0), kernel: Box::new(kernel(rate)), sides: [Side::new(), Side::new()],
            most: 0.0, started: false,
        }
    }
}

impl Effect for Clipper {
    fn set(&mut self, param: usize, value: f64) {
        let snap = !self.started;
        match param {
            0 => self.gain.set(from_db(value), snap),
            1 => self.ceiling.set(from_db(value), snap),
            _ => self.soft.set(value.clamp(0.0, 1.0), snap),
        }
    }

    fn latency(&self) -> usize {
        LATE
    }

    fn meter(&mut self) -> f32 {
        std::mem::take(&mut self.most)
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        let from = (self.gain.now / self.ceiling.now) as f32;
        self.gain.step(0.2);
        self.ceiling.step(0.2);
        self.soft.step(0.2);
        let ceiling = self.ceiling.now as f32;
        let step = ((self.gain.now / self.ceiling.now) as f32 - from) / l.len() as f32;
        let knee = 1.0 - 0.75 * self.soft.now as f32;
        let mut highest = 0.0f32;
        for (x, side) in [l, r].into_iter().zip(&mut self.sides) {
            for (i, x) in x.iter_mut().enumerate() {
                let input = *x * (from + step * (i + 1) as f32);
                highest = highest.max(input.abs());
                // Al volver a la frecuencia de siempre aún se pasa un poco: el techo es el techo.
                *x = side.next(&self.kernel, input, knee).clamp(-1.0, 1.0) * ceiling;
            }
        }
        if highest > knee {
            self.most = self.most.max(20.0 * (highest / clip(highest, knee)).log10());
        }
    }

    fn reset(&mut self) {
        self.sides = [Side::new(), Side::new()];
        self.started = false;
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{at, sine};
    use super::*;

    fn run(changes: &[(usize, f64)], x: &[f32]) -> (Vec<f32>, f32) {
        let mut c = Clipper::new(48000.0);
        for &(i, x) in changes {
            c.set(i, x);
        }
        let (mut l, mut r) = (x.to_vec(), x.to_vec());
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            c.process(l, r);
        }
        (l, c.meter())
    }

    #[test]
    fn below_the_ceiling_it_is_transparent() {
        let x = sine(997.0, 0.5, 24000);
        let (y, meter) = run(&[], &x);
        assert!((at(&y[4800..], 997.0) - 0.5).abs() < 2e-3);
        assert!(at(&y[4800..], 2991.0) < 1e-4 && meter == 0.0);
        // Tarda lo que dice.
        for (i, x) in x.iter().enumerate().skip(4800).take(4000) {
            assert!((y[i + LATE] - x).abs() < 2e-3, "{i}");
        }
        assert!((at(&run(&[], &sine(16000.0, 0.5, 24000)).0[4800..], 16000.0) - 0.5).abs() < 0.01);
    }

    #[test]
    fn nothing_goes_over_the_ceiling_and_the_meter_says_how_much() {
        let x = sine(110.0, 0.9, 24000);
        for soft in [0.0, 0.5, 1.0] {
            let (y, meter) = run(&[(0, 9.0), (1, -3.0), (2, soft)], &x);
            let top = y[4800..].iter().fold(0.0f32, |a, x| a.max(x.abs()));
            assert!(top <= 0.70796 && top > 0.69, "{top}");
            // 9 dB más, desde -0,9, hasta un techo 3 más abajo.
            assert!((meter - 11.08).abs() < 0.3, "{meter}");
        }
    }

    #[test]
    fn soft_makes_fewer_high_harmonics_and_folds_back_less() {
        let x = sine(3601.0, 1.0, 48000);
        let [hard, soft] = [0.0, 1.0].map(|s| run(&[(0, 9.0), (2, s)], &sine(1001.0, 1.0, 48000)).0);
        let sevens = [&hard, &soft].map(|y| at(&y[9600..], 7007.0));
        assert!(sevens[1] < sevens[0], "{sevens:?}");
        // El noveno armónico cae en 32409 y volvería en 15591.
        let hard = run(&[(0, 4.0)], &x).0;
        let plain: Vec<f32> = x.iter().map(|x| (x * 1.5849).clamp(-1.0, 1.0)).collect();
        let [ours, theirs] = [&hard, &plain].map(|y| at(&y[9600..], 15591.0));
        assert!(ours < theirs * 0.5, "{ours} {theirs}");
    }

    #[test]
    fn the_curve_has_no_steps() {
        for knee in [0.25, 0.6, 1.0] {
            let mut last = 0.0;
            for i in 0..4000 {
                let y = clip(i as f32 * 0.001, knee);
                assert!(y >= last - 1e-6 && y - last < 0.00102 && y <= 1.0);
                last = y;
            }
        }
    }
}
