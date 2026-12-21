//! Limitador: sube la entrada y no deja que nada pase del techo. Baja al instante y suelta con la caída elegida;
//! no mira hacia delante, así que no retrasa la pista. Para el final del Master, o para apretar una pista.

use super::Effect;

pub struct Limiter {
    rate: f64,
    gain: f32,
    ceiling: f32,
    decay: f32,
    /// Cuánto se baja, como en el limitador de la salida: 1 menos la ganancia. Y lo más desde que se preguntó.
    reduction: f32,
    most: f32,
}

impl Limiter {
    pub fn new(rate: f64) -> Self {
        let mut l = Limiter { rate, gain: 1.0, ceiling: 1.0, decay: 0.0, reduction: 0.0, most: 0.0 };
        for (param, value) in [0.0, -0.3, 0.1].into_iter().enumerate() {
            l.set(param, value);
        }
        l
    }
}

impl Effect for Limiter {
    fn set(&mut self, param: usize, value: f64) {
        let linear = |db: f64| 10f64.powf(db / 20.0) as f32;
        match param {
            0 => self.gain = linear(value),
            1 => self.ceiling = linear(value.min(0.0)),
            _ => self.decay = (-1.0 / (value.max(0.001) * self.rate)).exp() as f32,
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for (l, r) in l.iter_mut().zip(r) {
            *l *= self.gain;
            *r *= self.gain;
            let peak = l.abs().max(r.abs());
            self.reduction = if self.reduction > 1e-6 { self.reduction * self.decay } else { 0.0 };
            if peak * (1.0 - self.reduction) > self.ceiling {
                self.reduction = 1.0 - self.ceiling / peak;
                self.most = self.most.max(self.reduction);
            }
            if self.reduction > 0.0 {
                let gain = 1.0 - self.reduction;
                *l *= gain;
                *r *= gain;
            }
        }
    }

    fn meter(&mut self) -> f32 {
        let most = std::mem::take(&mut self.most);
        if most > 0.0 { -20.0 * (1.0 - most).log10() } else { 0.0 }
    }

    fn reset(&mut self) {
        self.reduction = 0.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const RATE: f64 = 48000.0;

    fn limiter(params: &[f64]) -> Limiter {
        let mut lim = Limiter::new(RATE);
        for (i, v) in params.iter().enumerate() {
            lim.set(i, *v);
        }
        lim
    }

    fn run(params: &[f64], input: impl Fn(usize) -> f32, frames: usize) -> Vec<f32> {
        run_on(&mut limiter(params), input, frames)
    }

    fn run_on(lim: &mut Limiter, input: impl Fn(usize) -> f32, frames: usize) -> Vec<f32> {
        let mut l: Vec<f32> = (0..frames).map(input).collect();
        let mut r = l.clone();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            lim.process(l, r);
        }
        assert_eq!(l, r);
        l
    }

    fn sine(level: f32) -> impl Fn(usize) -> f32 {
        move |i| level * (TAU * 100.0 * i as f64 / RATE).sin() as f32
    }

    fn peak(x: &[f32]) -> f32 {
        x.iter().fold(0.0, |m, x| m.max(x.abs()))
    }

    #[test]
    fn under_the_ceiling_it_only_adds_the_gain() {
        let input: Vec<f32> = (0..4800).map(sine(0.5)).collect();
        assert_eq!(run(&[0.0, -0.3, 0.1], sine(0.5), 4800), input);
        let up = run(&[6.0, 0.0, 0.1], sine(0.25), 4800);
        assert!((peak(&up) - 0.25 * 10f32.powf(0.3)).abs() < 1e-3, "{}", peak(&up));
    }

    #[test]
    fn nothing_goes_over_the_ceiling() {
        // 12 dB más contra un techo de -6 dB: nunca pasa, y al final, lo toca.
        let ceiling = 10f32.powf(-6.0 / 20.0);
        let out = run(&[12.0, -6.0, 0.1], sine(0.9), 48000);
        assert!(peak(&out) <= ceiling * 1.000001, "{}", peak(&out));
        assert!(peak(&out[43200..]) > ceiling * 0.99);
    }

    #[test]
    fn the_meter_shows_the_most_it_went_down() {
        let mut lim = limiter(&[0.0, 0.0, 0.1]);
        run_on(&mut lim, |i| if i == 100 { 2.0 } else { 0.01 }, 4800);
        assert!((lim.meter() - 6.0206).abs() < 1e-3);
        assert_eq!(lim.meter(), 0.0);
    }

    #[test]
    fn it_lets_go_with_the_release() {
        // Tras un golpe que lo hace bajar a la mitad, una señal floja sube con la caída de 100 ms.
        let input = |i: usize| if i == 0 { 2.0 } else { 0.01 };
        let out = run(&[0.0, 0.0, 0.1], input, 9600);
        assert!((out[0] - 1.0).abs() < 1e-6);
        let gain = out[4800] / 0.01;
        assert!((gain - (1.0 - 0.5 * (-1f32).exp())).abs() < 1e-3, "{gain}");
    }
}
