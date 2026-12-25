//! Cinta: la saturación redonda de una grabadora, su realce en los graves y los agudos que se pierden según la velocidad, y lo que
//! el motor tiembla. Pega las mezclas y quita dureza.

use super::distortion::Shaper;
use super::filters::{Biquad, HalfBand};
use super::{Effect, Smooth};
use crate::math::from_db;
use std::f64::consts::TAU;

const DRIVE: usize = 0;
const BUMP: usize = 1;
const WOW: usize = 2;
const OUTPUT: usize = 3;
/// Por velocidad (lenta, media y rápida): dónde realza el grave y dónde empieza a perder agudos, en Hz.
const SPEEDS: [(f64, f64); 3] = [(55.0, 9000.0), (80.0, 15000.0), (110.0, 22000.0)];
/// Lo que se retrasa para poder temblar, y lo más que tiembla, en segundos.
const BASE: f64 = 0.003;
const DEEPEST: f64 = 0.0012;

#[derive(Clone, Copy, Default)]
struct Side {
    up: HalfBand,
    down: HalfBand,
    shaper: Shaper,
}

pub struct Tape {
    rate: f64,
    params: [Smooth; 4],
    speed: usize,
    /// Antes de grabar se suben los agudos, y al leer se bajan: se saturan antes que los graves.
    before: Biquad,
    after: Biquad,
    bump: Biquad,
    loss: Biquad,
    sides: [Side; 2],
    line: [Vec<f32>; 2],
    at: usize,
    turn: [f64; 2],
    started: bool,
}

impl Tape {
    pub fn new(rate: f64) -> Self {
        let size = ((BASE + DEEPEST) * rate) as usize + 8;
        let mut t = Tape {
            rate, params: [1.0, 0.0, 0.0, 1.0].map(Smooth::new), speed: 1, before: Biquad::new(), after: Biquad::new(), bump: Biquad::new(), loss: Biquad::new(),
            sides: Default::default(), line: [vec![0.0; size], vec![0.0; size]], at: 0, turn: [0.0; 2], started: false,
        };
        t.tune();
        t
    }

    fn tune(&mut self) {
        let (bump, loss) = SPEEDS[self.speed];
        self.before.shelf(true, 4000.0, 6.0, self.rate);
        self.after.shelf(true, 4000.0, -6.0, self.rate);
        self.bump.bell(bump, self.params[BUMP].now, 0.9, self.rate);
        self.loss.resonant_low_pass(loss, 0.6, self.rate);
    }

    fn base(&self) -> usize {
        (BASE * self.rate) as usize
    }
}

impl Effect for Tape {
    fn set(&mut self, param: usize, value: f64) {
        let snap = !self.started;
        match param {
            0 => self.params[DRIVE].set(from_db(value), snap),
            1 => self.speed = (value.max(0.0) as usize).min(SPEEDS.len() - 1),
            2 => self.params[BUMP].set(value, snap),
            3 => self.params[WOW].set(value, snap),
            _ => self.params[OUTPUT].set(from_db(value), snap),
        }
        self.tune();
    }

    /// Solo se retrasa si tiembla.
    fn latency(&self) -> usize {
        if self.params[WOW].target > 0.0 { self.base() } else { 0 }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        let from = self.params.map(|p| p.now as f32);
        if self.params.iter_mut().fold(false, |any, p| p.step(0.2) | any) {
            self.tune();
        }
        let each = 1.0 / l.len() as f32;
        let go = |i: usize, k: usize| from[i] + (self.params[i].now as f32 - from[i]) * each * (k + 1) as f32;
        self.before.process(l, r);
        for (x, s) in [&mut *l, &mut *r].into_iter().zip(&mut self.sides) {
            for (k, x) in x.iter_mut().enumerate() {
                let drive = go(DRIVE, k);
                let wide = s.up.up(*x * drive).map(|x| s.shaper.shape(0, x));
                // Lo flojo queda como estaba: el mando da carácter, no volumen.
                *x = s.down.down(wide) / drive;
            }
        }
        self.after.process(l, r);
        if self.params[BUMP].now != 0.0 {
            self.bump.process(l, r);
        }
        if SPEEDS[self.speed].1 < 20000.0 {
            self.loss.process(l, r);
        }
        let wobbles = self.params[WOW].target > 0.0 || self.params[WOW].now > 0.0;
        if wobbles {
            let size = self.line[0].len();
            let base = self.base() as f64;
            for (k, (l, r)) in l.iter_mut().zip(r.iter_mut()).enumerate() {
                // El eje da vueltas despacio y el rodillo, deprisa.
                let sway = 0.75 * (self.turn[0] * TAU).sin() + 0.25 * (self.turn[1] * TAU).sin();
                self.turn[0] = (self.turn[0] + 0.7 / self.rate).fract();
                self.turn[1] = (self.turn[1] + 6.3 / self.rate).fract();
                let late = base + sway * go(WOW, k) as f64 * DEEPEST * self.rate;
                let (whole, share) = (late.floor(), (late - late.floor()) as f32);
                for (x, line) in [l, r].into_iter().zip(&mut self.line) {
                    line[self.at] = *x;
                    let read = |back: usize| line[(self.at + size - whole as usize - back) % size];
                    let [a, b, c, d] = [line[(self.at + size + 1 - whole as usize) % size], read(0), read(1), read(2)];
                    let (c1, c2, c3) = (0.5 * (c - a), a - 2.5 * b + 2.0 * c - 0.5 * d, 0.5 * (d - a) + 1.5 * (b - c));
                    *x = ((c3 * share + c2) * share + c1) * share + b;
                }
                self.at = (self.at + 1) % size;
            }
        }
        for x in [l, r] {
            for (k, x) in x.iter_mut().enumerate() {
                *x *= go(OUTPUT, k);
            }
        }
    }

    fn reset(&mut self) {
        for b in [&mut self.before, &mut self.after, &mut self.bump, &mut self.loss] {
            b.reset();
        }
        self.sides = Default::default();
        self.line.iter_mut().for_each(|x| x.fill(0.0));
        self.params.iter_mut().for_each(|p| p.now = p.target);
        self.tune();
        self.started = false;
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{at, sine};
    use super::*;

    fn tape(changes: &[(usize, f64)]) -> Tape {
        let mut t = Tape::new(48000.0);
        for &(i, x) in changes {
            t.set(i, x);
        }
        t
    }
    fn run(t: &mut Tape, x: &[f32]) -> Vec<f32> {
        let (mut l, mut r) = (x.to_vec(), x.to_vec());
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            t.process(l, r);
        }
        l
    }

    #[test]
    fn quiet_things_keep_their_level_and_loud_ones_round_off() {
        for drive in [0.0, 12.0] {
            let y = run(&mut tape(&[(0, drive), (1, 2.0)]), &sine(500.0, 0.01, 24000));
            assert!((at(&y[9600..], 500.0) / 0.01 - 1.0).abs() < 0.03, "{drive}");
        }
        let y = run(&mut tape(&[(0, 12.0), (1, 2.0)]), &sine(500.0, 0.8, 24000));
        assert!(at(&y[9600..], 500.0) < 0.4 && at(&y[9600..], 1500.0) > 0.01);
        // La curva es la misma a los dos lados: sin pares.
        assert!(at(&y[9600..], 1000.0) < 1e-3);
    }

    #[test]
    fn slower_tape_loses_more_highs_and_the_bump_lifts_the_bass() {
        let high = |speed: f64| at(&run(&mut tape(&[(1, speed)]), &sine(12000.0, 0.05, 24000))[9600..], 12000.0);
        assert!(high(0.0) < 0.6 * high(1.0) && high(1.0) < high(2.0));
        let y = run(&mut tape(&[(1, 1.0), (2, 4.0)]), &sine(80.0, 0.02, 48000));
        assert!((20.0 * (at(&y[24000..], 80.0) / 0.02).log10() - 4.0).abs() < 0.3);
    }

    #[test]
    fn only_a_wobbling_tape_is_late_and_it_says_so() {
        assert_eq!(tape(&[]).latency(), 0);
        let mut t = tape(&[(1, 2.0), (3, 1.0)]);
        assert_eq!(t.latency(), 144);
        let y = run(&mut t, &sine(3000.0, 0.1, 96000));
        // Se reparte alrededor de su tono, sin saltos.
        assert!(at(&y[48000..], 3000.0) < 0.09);
        assert!(y.windows(2).all(|w| (w[1] - w[0]).abs() < 0.05));
    }
}
