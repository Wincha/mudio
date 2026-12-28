//! Con qué precisión se lee un sample cuando suena a otro tono o a otra frecuencia. Lineal y cúbica miran 2 y 4 muestras; las demás
//! son un seno cardinal con ventana, de 16 a 256: dejan pasar los agudos enteros y no se inventan otros. Al subir el tono cortan antes
//! lo que ya no cabe, que si no volvería doblado.
//!
//! Es de todo el motor: una al componer y otra al exportar, que va en su propia instancia.

use crate::simd::F4;
use std::f64::consts::PI;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;

/// Se eligen por su sitio, el de `PRECISIONS` de `core/precision.ts`: solo se añade.
const POINTS: [usize; 7] = [2, 4, 16, 32, 64, 128, 256];
const LINEAR: usize = 0;
pub const CUBIC: usize = 1;
/// Los que son un seno cardinal, detrás de esos dos.
const SINCS: usize = POINTS.len() - 2;

/// Sitios entre muestra y muestra con la curva hecha; entre dos de ellos, una recta.
const PHASES: usize = 256;
/// Curvas por octava, y octavas, para lo que suena más agudo que su sample.
const STEPS: f64 = 6.0;
const CUTS: usize = 19;
/// Forma de la ventana (Kaiser): más alta, menos restos y un corte más tendido.
const BETA: f64 = 8.0;

static CHOSEN: AtomicUsize = AtomicUsize::new(CUBIC);
static KERNELS: [OnceLock<Kernel>; SINCS] = [const { OnceLock::new() }; SINCS];

/// Cambia la de todo el motor. La primera vez de cada una se calculan sus curvas: unos milisegundos.
pub fn choose(mode: usize) {
    let mode = mode.min(POINTS.len() - 1);
    if mode > CUBIC {
        KERNELS[mode - 2].get_or_init(|| Kernel::new(POINTS[mode]));
    }
    CHOSEN.store(mode, Ordering::Relaxed);
}

pub fn chosen() -> usize {
    CHOSEN.load(Ordering::Relaxed)
}

/// Las curvas de un tamaño: por cada corte, `PHASES + 1` sitios de `points` pesos, de cuatro en cuatro.
struct Kernel {
    points: usize,
    weights: Vec<[f32; 4]>,
}

/// Bessel de orden cero: con ella se hace la ventana.
fn bessel(x: f64) -> f64 {
    let (mut sum, mut term) = (1.0, 1.0);
    for k in 1..40 {
        term *= (x / 2.0 / k as f64).powi(2);
        sum += term;
    }
    sum
}

impl Kernel {
    fn new(points: usize) -> Self {
        let half = points as f64 / 2.0;
        // La ventana, hecha una vez y leída entre dos sitios: calcularla en cada peso costaría cien veces más.
        const WINDOW: usize = 4096;
        let top = bessel(BETA);
        let window: Vec<f64> = (0..=WINDOW + 1).map(|i| bessel(BETA * (1.0 - (i as f64 / WINDOW as f64).min(1.0).powi(2)).sqrt()) / top).collect();
        let mut weights = Vec::with_capacity(CUTS * (PHASES + 1) * points / 4);
        let mut row = vec![0.0f64; points];
        for cut in 0..CUTS {
            let cut = 2f64.powf(-(cut as f64) / STEPS);
            for phase in 0..=PHASES {
                let t = phase as f64 / PHASES as f64;
                for (i, w) in row.iter_mut().enumerate() {
                    // Lo que hay de la muestra al sitio que se lee.
                    let x = i as f64 - (half - 1.0) - t;
                    let at = (x.abs() / half).min(1.0) * WINDOW as f64;
                    let k = at as usize;
                    let shape = window[k] + (window[k + 1] - window[k]) * (at - k as f64);
                    let y = PI * x * cut;
                    *w = shape * if y == 0.0 { 1.0 } else { y.sin() / y };
                }
                // Lo que no cambia sigue igual de fuerte.
                let sum: f64 = row.iter().sum();
                weights.extend(row.as_chunks::<4>().0.iter().map(|w| w.map(|w| (w / sum) as f32)));
            }
        }
        Kernel { points, weights }
    }
}

/// Una muestra del sample, en su formato.
pub trait Pcm: Copy {
    fn value(self) -> f32;
}
impl Pcm for f32 {
    #[inline(always)]
    fn value(self) -> f32 {
        self
    }
}
impl Pcm for i16 {
    #[inline(always)]
    fn value(self) -> f32 {
        self as f32 * (1.0 / 32768.0)
    }
}

/// Con qué se lee ahora, a una velocidad.
#[derive(Clone, Copy)]
pub struct Reader {
    mode: usize,
    /// Los pesos de su corte.
    weights: &'static [[f32; 4]],
}

impl Reader {
    pub fn new(rate: f64) -> Self {
        let mode = chosen();
        let Some(kernel) = mode.checked_sub(2).and_then(|k| KERNELS[k].get()) else { return Reader { mode: mode.min(CUBIC), weights: &[] } };
        let rate = rate.abs();
        let cut = if rate > 1.0 { ((rate.log2() * STEPS).round() as usize).min(CUTS - 1) } else { 0 };
        let size = (PHASES + 1) * kernel.points / 4;
        Reader { mode, weights: &kernel.weights[cut * size..(cut + 1) * size] }
    }

    /// La de siempre, que tiene su bucle propio.
    #[inline(always)]
    pub fn cubic(&self) -> bool {
        self.mode == CUBIC
    }
    fn points(&self) -> usize {
        POINTS[self.mode]
    }
    /// Cuántas muestras mira por detrás y por delante de la que toca.
    pub fn reach(&self) -> (usize, usize) {
        (self.points() / 2 - 1, self.points() / 2)
    }

    /// Lee entre las muestras que dé `at`, de una en una: para los bordes y las junturas.
    pub fn read(&self, pos: f64, at: impl Fn(isize) -> f32) -> f32 {
        let k = pos.floor();
        let (i, t) = (k as isize, pos - k);
        match self.mode {
            LINEAR => at(i) + (at(i + 1) - at(i)) * t as f32,
            CUBIC => cubic(at(i - 1), at(i), at(i + 1), at(i + 2), t as f32),
            _ => {
                let first = i - self.reach().0 as isize;
                self.sum(t, |quad| std::array::from_fn(|n| at(first + (quad * 4 + n) as isize)))
            }
        }
    }

    /// Lo mismo, de un sample seguido, repitiendo sus extremos.
    #[inline(always)]
    pub fn of<T: Pcm>(&self, s: &[T], pos: f64) -> f32 {
        let k = pos as usize;
        let (back, ahead) = self.reach();
        if self.mode > CUBIC && k >= back && k + ahead < s.len() {
            let s = s[k - back..=k + ahead].as_chunks::<4>().0;
            return self.sum(pos - k as f64, |quad| s[quad].map(Pcm::value));
        }
        let last = s.len() as isize - 1;
        self.read(pos, |i| s[i.clamp(0, last) as usize].value())
    }

    #[inline(always)]
    fn sum(&self, t: f64, quad: impl Fn(usize) -> [f32; 4]) -> f32 {
        let size = self.points() / 4;
        let at = t * PHASES as f64;
        let phase = (at as usize).min(PHASES - 1);
        let between = F4::splat((at - phase as f64) as f32);
        let (a, b) = self.weights[phase * size..(phase + 2) * size].split_at(size);
        let mut sum = F4::splat(0.0);
        for (i, (a, b)) in a.iter().zip(b).enumerate() {
            let a = F4::load(a);
            sum = sum + (a + (F4::load(b) - a) * between) * F4::new(quad(i));
        }
        let mut out = [0.0; 4];
        sum.store(&mut out);
        out[0] + out[1] + out[2] + out[3]
    }
}

/// Interpolación cúbica de 4 puntos (Catmull-Rom).
#[inline(always)]
pub fn cubic(a: f32, b: f32, c: f32, d: f32, t: f32) -> f32 {
    let c1 = 0.5 * (c - a);
    let c2 = a - 2.5 * b + 2.0 * c - 0.5 * d;
    let c3 = 0.5 * (d - a) + 1.5 * (b - c);
    ((c3 * t + c2) * t + c1) * t + b
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::f64::consts::TAU;

    /// La precisión es de todo el motor, y las pruebas van a la vez: aquí se lee sin tocarla.
    fn reader(mode: usize, rate: f64) -> Reader {
        if mode <= CUBIC {
            return Reader { mode, weights: &[] };
        }
        let kernel = KERNELS[mode - 2].get_or_init(|| Kernel::new(POINTS[mode]));
        let cut = if rate > 1.0 { ((rate.log2() * STEPS).round() as usize).min(CUTS - 1) } else { 0 };
        let size = (PHASES + 1) * kernel.points / 4;
        Reader { mode, weights: &kernel.weights[cut * size..(cut + 1) * size] }
    }
    const MODES: std::ops::Range<usize> = 0..POINTS.len();

    /// Error al leer un seno de `freq` (en ciclos por muestra) a esa velocidad, en dB sobre él.
    fn error(mode: usize, freq: f64, rate: f64) -> f64 {
        let s: Vec<f32> = (0..4000).map(|i| (TAU * freq * i as f64).sin() as f32).collect();
        let r = reader(mode, rate);
        let (mut wrong, mut all) = (0.0, 0.0);
        for i in 0..1000 {
            let pos = 300.0 + i as f64 * rate;
            let right = (TAU * freq * pos).sin();
            wrong += (r.of(&s, pos) as f64 - right).powi(2);
            all += right * right;
        }
        10.0 * (wrong / all).log10()
    }

    #[test]
    fn on_a_sample_reads_that_sample() {
        let s: Vec<f32> = (0..600).map(|i| ((i * 7919) % 101) as f32 / 101.0).collect();
        for mode in MODES {
            for at in [0, 1, 200, 598, 599] {
                assert!((reader(mode, 1.0).of(&s, at as f64) - s[at]).abs() < 1e-6, "{mode} {at}");
            }
        }
    }

    #[test]
    fn a_constant_stays_constant() {
        let s = vec![0.5f32; 600];
        for mode in MODES {
            for rate in [0.3, 1.0, 1.7, 9.0] {
                for at in [0.3, 100.7, 598.9] {
                    assert!((reader(mode, rate).of(&s, at) - 0.5).abs() < 1e-5, "{mode} {rate} {at}");
                }
            }
        }
    }

    #[test]
    fn each_one_is_better_than_the_one_before() {
        let errors: Vec<f64> = MODES.map(|mode| error(mode, 0.35, 0.83)).collect();
        assert!(errors.windows(2).all(|e| e[1] < e[0] + 1.0), "{errors:?}");
        // Con agudos de 15 kHz, la cúbica se los come a medias, y desde 64 puntos el error ya no se oye.
        assert!(errors[CUBIC] > -20.0 && errors[4] < -80.0, "{errors:?}");
        assert!(error(CUBIC, 0.01, 0.83) < -80.0);
    }

    /// Una octava más arriba, lo que estaba por encima de la mitad ya no cabe: la cúbica lo devuelve doblado.
    #[test]
    fn what_no_longer_fits_is_gone() {
        let level = |mode: usize| {
            let s: Vec<f32> = (0..4000).map(|i| (TAU * 0.4 * i as f64).sin() as f32).collect();
            let r = reader(mode, 2.0);
            let sum: f64 = (0..1000).map(|i| (r.of(&s, 300.5 + i as f64 * 2.0) as f64).powi(2)).sum();
            10.0 * (sum / 500.0).log10()
        };
        assert!(level(CUBIC) > -12.0, "{}", level(CUBIC));
        assert!(level(4) < -60.0, "{}", level(4));
        assert!(level(6) < -75.0, "{}", level(6));
    }

    #[test]
    fn reads_the_same_from_a_function_and_from_16_bits() {
        let s: Vec<f32> = (0..600).map(|i| ((TAU * 0.02 * i as f64).sin() * 0.5) as f32).collect();
        let short: Vec<i16> = s.iter().map(|x| (x * 32768.0).round() as i16).collect();
        for mode in MODES {
            let r = reader(mode, 1.3);
            for at in [3.2, 250.5, 590.1] {
                let a = r.of(&s, at);
                assert!((a - r.read(at, |i| s[i.clamp(0, 599) as usize])).abs() < 1e-5, "{mode} {at}");
                assert!((a - r.of(&short, at)).abs() < 1e-3, "{mode} {at}");
            }
        }
    }

    /// `cargo test --release precision_cost -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn precision_cost() {
        let s: Vec<f32> = (0..200_000).map(|i| (TAU * 0.01 * i as f64).sin() as f32).collect();
        for mode in MODES {
            let r = reader(mode, 0.9);
            let from = std::time::Instant::now();
            let sum: f32 = (0..200_000).map(|i| r.of(&s, i as f64 * 0.9)).sum();
            println!("{:4} puntos: {:6.1} ns por muestra ({sum:.1})", POINTS[mode], from.elapsed().as_nanos() as f64 / 200_000.0);
        }
        let from = std::time::Instant::now();
        Kernel::new(64);
        println!("curvas de 64: {:?}", from.elapsed());
        let from = std::time::Instant::now();
        Kernel::new(256);
        println!("curvas de 256: {:?}", from.elapsed());
    }
}
