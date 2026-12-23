use super::analyzer::Analyzer;
use super::filters::Biquad;
use super::{Effect, Smooth};
use std::f64::consts::FRAC_1_SQRT_2;

pub const BANDS: usize = 7;
/// Tipo, frecuencia, ganancia y anchura de cada banda.
const EACH: usize = 4;
/// En el orden de `BAND_TYPES` de `core/parametric.ts`.
const OFF: usize = 0;
const BELL: usize = 1;
const LOW_SHELF: usize = 2;
const HIGH_SHELF: usize = 3;
const LOW_CUT12: usize = 4;
const LOW_CUT24: usize = 5;
const HIGH_CUT12: usize = 6;
const HIGH_CUT24: usize = 7;
const NOTCH: usize = 8;
/// Las dos partes de un corte de 24 dB por octava, para que no realce nada (Butterworth).
const FOURTH: [f64; 2] = [0.541_196_1, 1.306_563];

struct Band {
    kind: usize,
    freq: Smooth,
    gain: Smooth,
    q: Smooth,
    stages: [Biquad; 2],
}

impl Band {
    /// Cuántos filtros usa. Una campana o un estante sin ganancia no hacen nada, y no gastan.
    fn stages(&self) -> usize {
        match self.kind {
            OFF => 0,
            BELL | LOW_SHELF | HIGH_SHELF if self.gain.now == 0.0 && self.gain.target == 0.0 => 0,
            LOW_CUT24 | HIGH_CUT24 => 2,
            _ => 1,
        }
    }

    fn tune(&mut self, rate: f64) {
        let (freq, gain, q) = (self.freq.now, self.gain.now, self.q.now);
        let [first, second] = &mut self.stages;
        match self.kind {
            BELL => first.bell(freq, gain, q, rate),
            LOW_SHELF | HIGH_SHELF => first.shelf(self.kind == HIGH_SHELF, freq, gain, rate),
            NOTCH => first.notch(freq, q, rate),
            LOW_CUT12 => first.high_pass(freq, q, rate),
            HIGH_CUT12 => first.resonant_low_pass(freq, q, rate),
            LOW_CUT24 | HIGH_CUT24 => {
                // La anchura solo realza el corte en una de las dos.
                for (stage, q) in [(first, FOURTH[0]), (second, FOURTH[1] * q / FRAC_1_SQRT_2)] {
                    if self.kind == LOW_CUT24 { stage.high_pass(freq, q, rate) } else { stage.resonant_low_pass(freq, q, rate) }
                }
            }
            _ => {}
        }
    }
}

/// Ecualizador paramétrico: siete bandas, cada una del tipo que se quiera. Guarda lo que sale, para que su ventana lo pinte.
pub struct Parametric {
    rate: f64,
    bands: [Band; BANDS],
    scope: Analyzer,
    started: bool,
    /// 0, los dos lados; 1, solo lo del centro; 2, solo lo que los distingue.
    place: usize,
}

impl Parametric {
    pub fn new(rate: f64) -> Self {
        let bands = std::array::from_fn(|_| Band {
            kind: OFF, freq: Smooth::new(1000.0), gain: Smooth::new(0.0), q: Smooth::new(1.0), stages: [Biquad::new(), Biquad::new()],
        });
        Parametric { rate, bands, scope: Analyzer::new(), started: false, place: 0 }
    }
}

impl Effect for Parametric {
    fn set(&mut self, param: usize, value: f64) {
        let Some(band) = self.bands.get_mut(param / EACH) else {
            if self.place != value as usize {
                self.place = value as usize;
                self.bands.iter_mut().for_each(|b| b.stages.iter_mut().for_each(Biquad::reset));
            }
            return;
        };
        match param % EACH {
            0 => {
                if band.kind != value as usize {
                    band.kind = value as usize;
                    // Lo que guarda uno no vale para otro: sonaría un golpe.
                    band.stages.iter_mut().for_each(Biquad::reset);
                }
            }
            1 => band.freq.set(value, !self.started),
            2 => band.gain.set(value, !self.started),
            _ => band.q.set(value, !self.started),
        }
        band.tune(self.rate);
    }

    fn scope(&mut self, out: &mut [f32]) -> bool {
        self.scope.scope(out)
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        // En centro y lados, cada mitad va en un canal, y solo pasa por los filtros la que se ecualiza.
        if self.place > 0 {
            for (l, r) in l.iter_mut().zip(r.iter_mut()) {
                (*l, *r) = ((*l + *r) * 0.5, (*l - *r) * 0.5);
            }
        }
        for band in &mut self.bands {
            let moved = band.freq.step(0.2) | band.gain.step(0.2) | band.q.step(0.2);
            if moved {
                band.tune(self.rate);
            }
            for i in 0..band.stages() {
                match self.place {
                    0 => band.stages[i].process(l, r),
                    1 => band.stages[i].process(l, &mut []),
                    _ => band.stages[i].process(r, &mut []),
                }
            }
        }
        if self.place > 0 {
            for (l, r) in l.iter_mut().zip(r.iter_mut()) {
                (*l, *r) = (*l + *r, *l - *r);
            }
        }
        self.scope.process(l, r);
    }

    fn reset(&mut self) {
        self.started = false;
        self.scope.reset();
        for band in &mut self.bands {
            band.stages.iter_mut().for_each(Biquad::reset);
            for p in [&mut band.freq, &mut band.gain, &mut band.q] {
                p.now = p.target;
            }
            band.tune(self.rate);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{at, sine};
    use super::*;

    /// Lo del centro y lo de los lados que queda de un tono de 1 kHz tras subirlo 6 dB en ese sitio.
    fn boosted(place: f64) -> (f64, f64) {
        let mut eq = Parametric::new(48000.0);
        for (param, value) in [(0, 1.0), (1, 1000.0), (2, 6.0), (3, 1.0), (BANDS * EACH, place)] {
            eq.set(param, value);
        }
        let (mid, side) = (sine(1000.0, 0.2, 9600), sine(3000.0, 0.1, 9600));
        let mut l: Vec<f32> = mid.iter().zip(&side).map(|(m, s)| m + s).collect();
        let mut r: Vec<f32> = mid.iter().zip(&side).map(|(m, s)| m - s).collect();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            eq.process(l, r);
        }
        let middle: Vec<f32> = l.iter().zip(&r).map(|(l, r)| (l + r) * 0.5).collect();
        let sides: Vec<f32> = l.iter().zip(&r).map(|(l, r)| (l - r) * 0.5).collect();
        (at(&middle[4800..], 1000.0) / 0.2, at(&sides[4800..], 3000.0) / 0.1)
    }

    #[test]
    fn el_centro_y_los_lados_van_por_separado() {
        let (both, middle, sides) = (boosted(0.0), boosted(1.0), boosted(2.0));
        assert!((middle.0 - both.0).abs() < 0.01 && middle.0 > 1.8, "{middle:?} {both:?}");
        assert!((middle.1 - 1.0).abs() < 0.01, "{middle:?}");
        assert!((sides.0 - 1.0).abs() < 0.01, "{sides:?}");
        assert!((sides.1 - both.1).abs() < 0.01 && sides.1 > 1.02, "{sides:?} {both:?}");
    }
}
