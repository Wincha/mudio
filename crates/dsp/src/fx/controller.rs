//! Modulador: deja pasar todo tal cual y da un valor de 0 a 1 que mueve otros mandos, según lo que suena por él, un LFO al
//! compás o los dos. Lo lee el hilo de audio en cada bloque (`control`), también con la pista callada.

use super::auto_filter::{wave, CYCLES};
use super::{Clock, Effect};

pub struct Controller {
    rate: f64,
    base: f64,
    follow: f64,
    attack: f64,
    release: f64,
    depth: f64,
    cycle: f64,
    shape: usize,
    offset: f64,
    /// Lo más fuerte que ha pasado en el bloque, y el nivel que sigue, de 0 a 1.
    peak: f32,
    level: f64,
    /// Parada la canción, el LFO sigue solo, al último tempo que conoció.
    step_frames: f64,
    free: f64,
    /// El último valor que ha dado, para enseñar moverse lo que mueve.
    given: f32,
}

impl Controller {
    pub fn new(rate: f64) -> Self {
        Controller {
            rate, base: 0.0, follow: 1.0, attack: 0.005, release: 0.15, depth: 0.0, cycle: 16.0, shape: 0, offset: 0.0, peak: 0.0, level: 0.0,
            step_frames: rate / 8.0, free: 0.0, given: 0.0,
        }
    }
}

impl Effect for Controller {
    fn set(&mut self, param: usize, value: f64) {
        let index = |len: usize| (value.round().max(0.0) as usize).min(len - 1);
        match param {
            0 => self.base = value,
            1 => self.follow = value,
            2 => self.attack = value,
            3 => self.release = value,
            4 => self.depth = value,
            5 => self.cycle = CYCLES[index(CYCLES.len())],
            6 => self.shape = index(5),
            _ => self.offset = value,
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.peak = l.iter().chain(r.iter()).fold(self.peak, |a, x| a.max(x.abs()));
    }

    fn control(&mut self, Clock { step, step_frames }: Clock, frames: usize) -> Option<f32> {
        // De -48 dB a cero, de 0 a 1: como se oye.
        let heard = (1.0 + 20.0 * (std::mem::take(&mut self.peak).max(1e-6) as f64).log10() / 48.0).clamp(0.0, 1.0);
        let time = if heard > self.level { self.attack } else { self.release };
        self.level = heard + (self.level - heard) * (-(frames as f64) / (time.max(1e-4) * self.rate)).exp();
        let playing = step.is_finite() && step_frames > 0.0;
        if playing {
            self.step_frames = step_frames;
            self.free = step / self.cycle + self.offset;
        }
        let lfo = if self.depth == 0.0 { 0.0 } else { wave(self.shape, self.free) };
        self.free += frames as f64 / (self.cycle * self.step_frames);
        self.given = (self.base + self.follow * self.level + 0.5 * self.depth * (1.0 + lfo)).clamp(0.0, 1.0) as f32;
        Some(self.given)
    }

    fn meter(&mut self) -> f32 {
        self.given
    }

    fn reset(&mut self) {
        self.peak = 0.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;

    fn of(changes: &[(usize, f64)]) -> Controller {
        let mut c = Controller::new(RATE);
        for &(i, x) in changes {
            c.set(i, x);
        }
        c
    }
    fn read(c: &mut Controller, step: f64) -> f32 {
        c.control(Clock { step, step_frames: 6000.0 }, 128).unwrap()
    }

    #[test]
    fn it_lets_everything_through_and_follows_its_level() {
        let mut c = of(&[(2, 0.005), (3, 0.1)]);
        let (mut l, mut r) = (vec![0.5; 128], vec![-0.25; 128]);
        c.process(&mut l, &mut r);
        assert!(l.iter().all(|x| *x == 0.5) && r.iter().all(|x| *x == -0.25));
        assert!(read(&mut c, 0.0) > 0.3);
        for _ in 0..100 {
            c.process(&mut l, &mut r);
            read(&mut c, 0.0);
        }
        c.process(&mut l, &mut r);
        // -6 dB, a ocho partes de 48.
        assert!((read(&mut c, 0.0) - 0.875).abs() < 0.002);
        // Callada, baja a su paso: a los 100 ms, casi dos tercios.
        for _ in 0..37 {
            read(&mut c, 0.0);
        }
        assert!((read(&mut c, 0.0) - 0.32).abs() < 0.02);
        // Al revés: cuanto más suena, menos.
        let mut c = of(&[(0, 1.0), (1, -1.0), (2, 0.0)]);
        c.process(&mut l, &mut r);
        assert!(read(&mut c, 0.0) < 0.2);
    }

    #[test]
    fn the_lfo_goes_with_the_song_and_alone_when_it_is_stopped() {
        // Una vuelta por compás, en triángulo.
        let mut c = of(&[(1, 0.0), (4, 1.0), (5, 5.0), (6, 1.0)]);
        for (step, want) in [(0.0, 0.5), (4.0, 1.0), (8.0, 0.5), (12.0, 0.0), (20.0, 1.0)] {
            assert!((read(&mut c, step) - want).abs() < 1e-3, "{step}");
        }
        let before = c.control(Clock::STOPPED, 6000).unwrap();
        let after = c.control(Clock::STOPPED, 6000).unwrap();
        assert!(before != after);
        assert_eq!(c.meter(), after);
        // Medio recorrido, sobre la base.
        let mut c = of(&[(0, 0.2), (1, 0.0), (4, 0.4), (5, 5.0), (6, 1.0)]);
        assert!((read(&mut c, 4.0) - 0.6).abs() < 1e-3 && (read(&mut c, 12.0) - 0.2).abs() < 1e-3);
    }
}
