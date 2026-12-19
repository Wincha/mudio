use super::filters::Biquad;
use super::{Effect, Smooth};

/// Tres bandas: graves, medios y agudos, cada una con su ganancia y su frecuencia.
pub struct Eq {
    rate: f64,
    params: [Smooth; 6],
    bands: [Biquad; 3],
    started: bool,
}

impl Eq {
    pub fn new(rate: f64) -> Self {
        let mut eq = Eq {
            rate, params: [0.0, 100.0, 0.0, 1000.0, 0.0, 8000.0].map(Smooth::new),
            bands: [Biquad::new(), Biquad::new(), Biquad::new()], started: false,
        };
        (0..3).for_each(|band| eq.tune(band));
        eq
    }

    fn tune(&mut self, band: usize) {
        let (gain, freq) = (self.params[band * 2].now, self.params[band * 2 + 1].now);
        match band {
            0 => self.bands[0].shelf(false, freq, gain, self.rate),
            1 => self.bands[1].peak(freq, gain, self.rate),
            _ => self.bands[2].shelf(true, freq, gain, self.rate),
        }
    }
}

impl Effect for Eq {
    fn set(&mut self, param: usize, value: f64) {
        let Some(p) = self.params.get_mut(param) else { return };
        p.set(value, !self.started);
        self.tune(param / 2);
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        for band in 0..3 {
            let moved = self.params[band * 2].step(0.2);
            if self.params[band * 2 + 1].step(0.2) || moved {
                self.tune(band);
            }
            self.bands[band].process(l, r);
        }
    }

    fn reset(&mut self) {
        self.started = false;
        for band in 0..3 {
            self.bands[band].reset();
            for p in &mut self.params[band * 2..band * 2 + 2] {
                p.now = p.target;
            }
            self.tune(band);
        }
    }
}
