use super::filters::Biquad;
use super::{Effect, Smooth};
use crate::math::from_db;

const MONO_BELOW: usize = 0;
const WIDTH: usize = 1;
const HIGH_WIDTH: usize = 2;
const HIGH_FREQ: usize = 3;
const MIDDLE: usize = 4;
/// Con la frecuencia al mínimo, no quita nada.
const OFF: f64 = 20.5;

/// Imagen estéreo: trabaja con lo que tienen en común los dos lados y con su diferencia, que es lo ancho. Quitarle los graves a
/// la diferencia los deja en el centro.
pub struct Stereo {
    rate: f64,
    params: [Smooth; 5],
    low: Biquad,
    high: Biquad,
    side: Vec<f32>,
    started: bool,
}

impl Stereo {
    pub fn new(rate: f64) -> Self {
        let mut s = Stereo { rate, params: [120.0, 1.0, 1.0, 4000.0, 0.0].map(Smooth::new), low: Biquad::new(), high: Biquad::new(), side: vec![0.0; super::MAX_BLOCK], started: false };
        s.tune();
        s
    }

    fn tune(&mut self) {
        self.low.high_pass(self.params[MONO_BELOW].now, std::f64::consts::FRAC_1_SQRT_2, self.rate);
        self.high.shelf(true, self.params[HIGH_FREQ].now, 20.0 * self.params[HIGH_WIDTH].now.max(1e-3).log10(), self.rate);
    }
}

impl Effect for Stereo {
    fn set(&mut self, param: usize, value: f64) {
        if let Some(p) = self.params.get_mut(param) {
            p.set(value, !self.started);
        }
        self.tune();
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        let mut moved = false;
        for p in &mut self.params {
            moved |= p.step(0.2);
        }
        if moved {
            self.tune();
        }
        let (width, middle) = (self.params[WIDTH].now as f32, from_db(self.params[MIDDLE].now) as f32);
        let side = &mut self.side[..l.len()];
        for ((l, r), s) in l.iter_mut().zip(r.iter_mut()).zip(&mut *side) {
            *s = (*l - *r) * 0.5 * width;
            *l = (*l + *r) * 0.5 * middle;
        }
        if self.params[MONO_BELOW].now > OFF {
            self.low.process(side, &mut []);
        }
        if self.params[HIGH_WIDTH].now != 1.0 {
            self.high.process(side, &mut []);
        }
        for ((l, r), s) in l.iter_mut().zip(r).zip(side) {
            *r = *l - *s;
            *l += *s;
        }
    }

    fn reset(&mut self) {
        self.low.reset();
        self.high.reset();
        self.started = false;
    }
}
