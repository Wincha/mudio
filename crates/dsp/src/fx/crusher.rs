use super::filters::one_pole;
use super::{Effect, Smooth};

const BITS: usize = 0;
const RATE: usize = 1;
const JITTER: usize = 2;
const HIGH_CUT: usize = 3;

/// Reductor: menos bits y menos frecuencia de muestreo, como una consola o un sampler antiguos. Los ecos agudos que deja son el
/// efecto: no se filtran, salvo que se pida.
pub struct Crusher {
    rate: f64,
    params: [Smooth; 4],
    /// Cuánto falta para coger otra muestra, y la que se aguanta.
    phase: f64,
    held: [f32; 2],
    low: [f32; 2],
    seed: u32,
    started: bool,
}

impl Crusher {
    pub fn new(rate: f64) -> Self {
        Crusher { rate, params: [8.0, 12000.0, 0.0, 20000.0].map(Smooth::new), phase: 1.0, held: [0.0; 2], low: [0.0; 2], seed: 1, started: false }
    }
}

impl Effect for Crusher {
    fn set(&mut self, param: usize, value: f64) {
        if let Some(p) = self.params.get_mut(param) {
            p.set(value, !self.started);
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        for p in &mut self.params {
            p.step(0.2);
        }
        let step = (self.params[RATE].now / self.rate).min(1.0);
        let levels = (self.params[BITS].now - 1.0).exp2() as f32;
        let (jitter, cut) = (self.params[JITTER].now, one_pole(self.params[HIGH_CUT].now, self.rate));
        for (l, r) in l.iter_mut().zip(r) {
            self.phase += step;
            if self.phase >= 1.0 {
                self.phase -= 1.0;
                if jitter > 0.0 {
                    self.seed = self.seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    // Solo atrasa: así nunca coge dos a la vez.
                    self.phase -= jitter * self.seed as f64 / u32::MAX as f64;
                }
                self.held = [*l, *r].map(|x| (x * levels).round() / levels);
            }
            for ((x, held), low) in [l, r].into_iter().zip(self.held).zip(&mut self.low) {
                *low += (held - *low) * cut;
                *x = *low;
            }
        }
    }

    fn reset(&mut self) {
        (self.phase, self.held, self.low, self.seed) = (1.0, [0.0; 2], [0.0; 2], 1);
        self.started = false;
    }
}
