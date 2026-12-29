//! Limitador de la salida general: evita que la suma de canales sature.

const CEILING: f32 = 0.99;
const RELEASE: f64 = 0.1;
/// Lo que tarda el volumen general en ir de 0 a 1, en segundos: sin saltos que suenen.
const GLIDE: f64 = 0.02;

/// Por debajo del techo no toca la señal. Por encima, baja al instante y se recupera poco a poco.
/// No mira hacia delante, así que no añade latencia.
pub struct Limiter {
    /// Cuánto se baja la ganancia. Se guarda esto y no la ganancia porque, cerca de 1, a `f32` no le
    /// queda precisión para los últimos pasos y no se llegaría a recuperar del todo.
    reduction: f32,
    decay: f32,
    /// Lo más alto que ha llegado a cada lado, antes de limitar, desde la última lectura.
    peaks: [f32; 2],
    /// Volumen general: el de ahora, al que va y cuánto se mueve por muestra.
    volume: f32,
    target: f32,
    glide: f32,
    /// Ya ha sonado algo. Hasta entonces el volumen se pone de golpe: lo exportado empezaría más alto.
    started: bool,
}

impl Limiter {
    pub fn new(out_rate: f64) -> Self {
        Limiter {
            reduction: 0.0, decay: (-1.0 / (RELEASE * out_rate)).exp() as f32, peaks: [0.0; 2],
            volume: 1.0, target: 1.0, glide: (1.0 / (GLIDE * out_rate)) as f32, started: false,
        }
    }

    /// Volumen general, antes de limitar: bajarlo también evita que limite.
    pub fn set_volume(&mut self, volume: f32) {
        self.target = volume.max(0.0);
        if !self.started {
            self.volume = self.target;
        }
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        for (l, r) in l.iter_mut().zip(r) {
            if self.volume != self.target {
                let step = (self.target - self.volume).clamp(-self.glide, self.glide);
                self.volume += step;
            }
            *l *= self.volume;
            *r *= self.volume;
            let (left, right) = (l.abs(), r.abs());
            self.peaks = [self.peaks[0].max(left), self.peaks[1].max(right)];
            let peak = left.max(right);
            self.reduction = if self.reduction > 1e-5 { self.reduction * self.decay } else { 0.0 };
            if peak * (1.0 - self.reduction) > CEILING {
                self.reduction = 1.0 - CEILING / peak;
            }
            let gain = 1.0 - self.reduction;
            *l *= gain;
            *r *= gain;
        }
    }

    /// Pico de un lado, ya con el volumen general, desde la última vez que se preguntó.
    pub fn take_peak(&mut self, channel: usize) -> f32 {
        std::mem::take(&mut self.peaks[channel])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(level: f32, frames: usize) -> Vec<f32> {
        (0..frames).map(|i| level * (i as f32 * 0.01).sin()).collect()
    }

    #[test]
    fn leaves_quiet_signals_untouched() {
        let (mut l, mut r) = (sine(0.98, 48000), sine(0.5, 48000));
        let before = (l.clone(), r.clone());
        Limiter::new(48000.0).process(&mut l, &mut r);
        assert!((l, r) == before);
    }

    #[test]
    fn never_exceeds_the_ceiling_and_keeps_the_balance() {
        let (mut l, mut r) = (sine(3.0, 48000), sine(1.5, 48000));
        Limiter::new(48000.0).process(&mut l, &mut r);
        assert!(l.iter().all(|x| x.abs() <= 1.0));
        assert!(l.iter().zip(&r).all(|(l, r)| (l - 2.0 * r).abs() < 1e-5));
    }

    #[test]
    fn measures_each_side_before_limiting_and_forgets_when_read() {
        let mut limiter = Limiter::new(48000.0);
        limiter.process(&mut [0.1, -3.0, 0.2], &mut [0.5, 0.0, -0.25]);
        limiter.process(&mut [1.0], &mut [0.1]);
        assert_eq!([limiter.take_peak(0), limiter.take_peak(1)], [3.0, 0.5]);
        assert_eq!([limiter.take_peak(0), limiter.take_peak(1)], [0.0, 0.0]);
    }

    #[test]
    fn the_main_volume_lowers_everything_without_a_jump() {
        let mut limiter = Limiter::new(48000.0);
        limiter.process(&mut [0.8], &mut [0.8]);
        limiter.set_volume(0.5);
        let (mut l, mut r) = (vec![0.8; 4800], vec![0.8; 4800]);
        limiter.process(&mut l, &mut r);
        assert!(l.windows(2).all(|w| (w[0] - w[1]).abs() < 0.001));
        assert_eq!([l[4799], r[4799]], [0.4, 0.4]);
        // Lo que mide el medidor ya es con el volumen.
        limiter.take_peak(0);
        limiter.process(&mut [0.8], &mut [0.8]);
        assert_eq!(limiter.take_peak(0), 0.4);
    }

    #[test]
    fn starts_already_at_the_main_volume() {
        let mut limiter = Limiter::new(48000.0);
        limiter.set_volume(0.5);
        let (mut l, mut r) = ([0.8], [0.8]);
        limiter.process(&mut l, &mut r);
        assert_eq!([l, r], [[0.4], [0.4]]);
    }

    #[test]
    fn recovers_after_a_peak() {
        let mut limiter = Limiter::new(48000.0);
        limiter.process(&mut [2.0], &mut [2.0]);
        let (mut l, mut r) = (vec![0.5; 96000], vec![0.5; 96000]);
        limiter.process(&mut l, &mut r);
        assert!(l[0] < 0.3 && l[95999] == 0.5);
    }
}
