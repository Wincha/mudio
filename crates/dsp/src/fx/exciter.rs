//! Excitador: añade armónicos que no estaban, por arriba (brillo y aire) y por abajo (los del grave, que en un altavoz pequeño
//! hacen que se oiga el bajo). Lo que había no se toca: solo se suma lo nuevo.

use super::distortion::Shaper;
use super::filters::{Biquad, HalfBand};
use super::{Effect, Smooth, MAX_BLOCK};
use std::f64::consts::FRAC_1_SQRT_2;

const LOW: usize = 0;
const LOW_FREQ: usize = 1;
const HIGH: usize = 2;
const HIGH_FREQ: usize = 3;
const COLOR: usize = 4;
const SOLO: usize = 5;
/// Lo que se empuja lo que se satura: los armónicos salen de ahí.
const DRIVE: f32 = 4.0;
/// Los del grave no pasan de aquí, en veces su corte: más arriba ya serían suciedad.
const REACH: f64 = 6.0;
/// Lo que deja la válvula de lo que entra flojo: es lo que hay que quitar para quedarse con lo nuevo.
const TUBE: f32 = 0.8054;

/// Un lado: sube al doble de frecuencia, satura y baja.
#[derive(Clone, Copy, Default)]
struct Side {
    up: HalfBand,
    down: HalfBand,
    tube: Shaper,
    curve: Shaper,
    last: f32,
}

/// Una parte del sonido y los armónicos que se le sacan.
struct Part {
    cut: [Biquad; 2],
    limit: Biquad,
    sides: [Side; 2],
}

impl Part {
    fn new() -> Self {
        Part { cut: [Biquad::new(), Biquad::new()], limit: Biquad::new(), sides: Default::default() }
    }

    /// Deja en cada lado solo los armónicos nuevos. `color`, de los pares (0) a los impares (1).
    fn harmonics(&mut self, l: &mut [f32], r: &mut [f32], color: f32) {
        self.cut.iter_mut().for_each(|c| c.process(l, r));
        for (x, s) in [&mut *l, &mut *r].into_iter().zip(&mut self.sides) {
            for x in x {
                let wide = s.up.up(*x).map(|x| {
                    let x = x * DRIVE;
                    // El recorte da la media de dos muestras: lo que ya estaba, igual.
                    let was = (x + std::mem::replace(&mut s.last, x)) * 0.5;
                    let pairs = s.tube.shape(2, x) - was * TUBE;
                    let odds = s.curve.shape(0, x) - was;
                    (pairs * (1.0 - color) + odds * color) / DRIVE
                });
                *x = s.down.down(wide);
            }
        }
        self.limit.process(l, r);
    }

    fn reset(&mut self) {
        self.cut.iter_mut().for_each(Biquad::reset);
        self.limit.reset();
        self.sides = Default::default();
    }
}

pub struct Exciter {
    rate: f64,
    params: [Smooth; 5],
    solo: bool,
    parts: [Part; 2],
    /// Lo que entró, y los armónicos de una parte.
    dry: [Vec<f32>; 2],
    wet: [Vec<f32>; 2],
    started: bool,
}

impl Exciter {
    pub fn new(rate: f64) -> Self {
        let buffers = || [vec![0.0; MAX_BLOCK], vec![0.0; MAX_BLOCK]];
        let mut e = Exciter {
            rate, params: [0.0, 120.0, 0.0, 5000.0, 0.5].map(Smooth::new), solo: false, parts: [Part::new(), Part::new()], dry: buffers(), wet: buffers(),
            started: false,
        };
        e.tune();
        e
    }

    fn tune(&mut self) {
        let (low, high) = (self.params[LOW_FREQ].now, self.params[HIGH_FREQ].now);
        let [below, above] = &mut self.parts;
        below.cut.iter_mut().for_each(|c| c.low_pass(low, self.rate));
        below.limit.low_pass(low * REACH, self.rate);
        above.cut.iter_mut().for_each(|c| c.high_pass(high, FRAC_1_SQRT_2, self.rate));
        // Lo que se cuele por debajo del corte no es brillo.
        above.limit.high_pass(high, FRAC_1_SQRT_2, self.rate);
    }
}

impl Effect for Exciter {
    fn set(&mut self, param: usize, value: f64) {
        if param == SOLO {
            self.solo = value >= 0.5;
        } else {
            self.params[param].set(value, !self.started);
            self.tune();
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        let before = [self.params[LOW].now as f32, self.params[HIGH].now as f32];
        if self.params.iter_mut().fold(false, |any, p| p.step(0.2) | any) {
            self.tune();
        }
        let after = [self.params[LOW].now as f32, self.params[HIGH].now as f32];
        let n = l.len();
        for (dry, x) in self.dry.iter_mut().zip([&*l, &*r]) {
            dry[..n].copy_from_slice(x);
        }
        if self.solo {
            l.fill(0.0);
            r.fill(0.0);
        }
        for (i, part) in self.parts.iter_mut().enumerate() {
            if before[i] == 0.0 && after[i] == 0.0 {
                continue;
            }
            let [wl, wr] = &mut self.wet;
            let (wl, wr) = (&mut wl[..n], &mut wr[..n]);
            wl.copy_from_slice(&self.dry[0][..n]);
            wr.copy_from_slice(&self.dry[1][..n]);
            part.harmonics(wl, wr, self.params[COLOR].now as f32);
            let step = (after[i] - before[i]) / n as f32;
            for (out, wet) in [&mut *l, &mut *r].into_iter().zip([wl, wr]) {
                for (k, (y, x)) in out.iter_mut().zip(wet).enumerate() {
                    *y += *x * (before[i] + step * (k + 1) as f32);
                }
            }
        }
    }

    fn reset(&mut self) {
        self.parts.iter_mut().for_each(Part::reset);
        self.params.iter_mut().for_each(|p| p.now = p.target);
        self.tune();
        self.started = false;
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{at, sine};
    use super::*;

    fn of(changes: &[(usize, f64)]) -> Exciter {
        let mut e = Exciter::new(48000.0);
        for &(i, x) in changes {
            e.set(i, x);
        }
        e
    }
    fn run(e: &mut Exciter, x: &[f32]) -> Vec<f32> {
        let (mut l, mut r) = (x.to_vec(), x.to_vec());
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            e.process(l, r);
        }
        assert_eq!(l, r);
        l
    }

    #[test]
    fn at_zero_it_does_nothing() {
        let x = sine(1000.0, 0.5, 4800);
        assert_eq!(run(&mut of(&[]), &x), x);
    }

    #[test]
    fn the_low_part_gives_a_bass_its_harmonics() {
        let x = sine(60.0, 0.4, 48000);
        let y = run(&mut of(&[(LOW, 1.0), (COLOR, 0.0)]), &x);
        let y = &y[24000..];
        // Pares: el segundo sale, y lo que había sigue casi igual.
        assert!(at(y, 120.0) > 0.01, "{}", at(y, 120.0));
        assert!((at(y, 60.0) / 0.4 - 1.0).abs() < 0.25);
        let odd = run(&mut of(&[(LOW, 1.0), (COLOR, 1.0)]), &x);
        assert!(at(&odd[24000..], 180.0) > 0.01 && at(&odd[24000..], 120.0) < 1e-3);
        // Un agudo no pasa por ahí.
        let high = sine(4000.0, 0.4, 48000);
        assert!((at(&run(&mut of(&[(LOW, 1.0)]), &high)[24000..], 8000.0)) < 1e-4);
    }

    #[test]
    fn the_high_part_adds_air_and_the_solo_leaves_only_what_is_new() {
        let x = sine(6000.0, 0.4, 48000);
        let y = run(&mut of(&[(HIGH, 1.0), (HIGH_FREQ, 4000.0), (COLOR, 0.0)]), &x);
        assert!(at(&y[24000..], 12000.0) > 0.01);
        let solo = run(&mut of(&[(HIGH, 1.0), (HIGH_FREQ, 4000.0), (COLOR, 0.0), (SOLO, 1.0)]), &x);
        assert!(at(&solo[24000..], 6000.0) < 0.3 * 0.4 && at(&solo[24000..], 12000.0) > 0.01);
        // Los graves, sin tocar.
        let bass = sine(100.0, 0.5, 48000);
        let out = run(&mut of(&[(HIGH, 1.0)]), &bass);
        assert!((at(&out[24000..], 100.0) - 0.5).abs() < 1e-3);
    }
}
