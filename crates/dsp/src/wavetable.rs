//! Ondas de banda limitada, calculadas una vez y leídas de la memoria: al tocar no hacen aliasing
//! ni cuestan más que una interpolación.

use std::f64::consts::{PI, TAU};

/// Armónicos de la primera versión de cada onda. Cada una de las siguientes lleva la mitad.
const HARMONICS: usize = 1024;
const LEVELS: usize = HARMONICS.ilog2() as usize + 1;
/// Muestras por armónico. Con menos, la interpolación ensucia los agudos.
const OVERSAMPLE: usize = 4;
const SMALLEST: usize = 256;
/// Por encima de aquí no se oye: se tolera que se doblen armónicos, a cambio de no perder brillo.
const AUDIBLE: f64 = 18000.0;

#[derive(Clone, Copy, PartialEq)]
pub enum Wave {
    Sine,
    Triangle,
    Saw,
}

/// Una vuelta de la onda, con una muestra repetida delante y dos detrás.
#[derive(Clone, Copy)]
pub struct Table<'a> {
    data: &'a [f32],
    shift: u32,
}

impl Table<'_> {
    /// Cuatro fases a la vez. Sale lo mismo que con `read`.
    #[cfg(target_arch = "wasm32")]
    #[inline(always)]
    pub fn read4(&self, phases: [u32; 4]) -> std::arch::wasm32::v128 {
        use std::arch::wasm32::*;
        let row = |phase: u32| {
            let i = (phase >> self.shift) as usize;
            match self.data.get(i..i + 4) {
                // SAFETY: hay cuatro valores seguidos, y esta carga no pide estar alineada.
                Some(row) => unsafe { v128_load(row.as_ptr().cast()) },
                None => f32x4_splat(0.0),
            }
        };
        let [r0, r1, r2, r3] = phases.map(row);
        // De una fila por fase a una columna por punto.
        let (x, y) = (i32x4_shuffle::<0, 4, 1, 5>(r0, r1), i32x4_shuffle::<0, 4, 1, 5>(r2, r3));
        let (z, w) = (i32x4_shuffle::<2, 6, 3, 7>(r0, r1), i32x4_shuffle::<2, 6, 3, 7>(r2, r3));
        let (a, b) = (i64x2_shuffle::<0, 2>(x, y), i64x2_shuffle::<1, 3>(x, y));
        let (c, d) = (i64x2_shuffle::<0, 2>(z, w), i64x2_shuffle::<1, 3>(z, w));
        let [p0, p1, p2, p3] = phases.map(|p| p << (32 - self.shift));
        let t = f32x4_mul(f32x4_convert_u32x4(u32x4(p0, p1, p2, p3)), f32x4_splat(1.0 / 4294967296.0));
        let by = |x, k: f32| f32x4_mul(x, f32x4_splat(k));
        let c1 = by(f32x4_sub(c, a), 0.5);
        let c2 = f32x4_sub(f32x4_add(f32x4_sub(a, by(b, 2.5)), by(c, 2.0)), by(d, 0.5));
        let c3 = f32x4_add(by(f32x4_sub(d, a), 0.5), by(f32x4_sub(b, c), 1.5));
        f32x4_add(f32x4_mul(f32x4_add(f32x4_mul(f32x4_add(f32x4_mul(c3, t), c2), t), c1), t), b)
    }

    /// `phase`: una vuelta es todo el recorrido de `u32`. Interpolación cúbica de 4 puntos.
    #[inline(always)]
    pub fn read(&self, phase: u32) -> f32 {
        let i = (phase >> self.shift) as usize;
        let t = (phase << (32 - self.shift)) as f32 * (1.0 / 4294967296.0);
        let Some(&[a, b, c, d]) = self.data.get(i..i + 4) else { return 0.0 };
        let c1 = 0.5 * (c - a);
        let c2 = a - 2.5 * b + 2.0 * c - 0.5 * d;
        let c3 = 0.5 * (d - a) + 1.5 * (b - c);
        ((c3 * t + c2) * t + c1) * t + b
    }
}

pub struct Wavetables {
    sine: Vec<f32>,
    triangle: Vec<Vec<f32>>,
    saw: Vec<Vec<f32>>,
    limit: f64,
}

impl Wavetables {
    pub fn new(rate: f64) -> Self {
        let levels = |amplitude: fn(usize) -> f64| {
            (0..LEVELS).map(|level| build(HARMONICS >> level, amplitude)).collect::<Vec<_>>()
        };
        Wavetables {
            sine: build(1, |_| 1.0),
            triangle: levels(|k| match k % 4 {
                1 => 8.0 / (PI * k as f64).powi(2),
                3 => -8.0 / (PI * k as f64).powi(2),
                _ => 0.0,
            }),
            saw: levels(|k| 2.0 / (PI * k as f64)),
            limit: rate - AUDIBLE,
        }
    }

    /// La versión con más armónicos que se puede tocar a esa frecuencia.
    pub fn get(&self, wave: Wave, freq: f64) -> Table<'_> {
        let levels = match wave {
            Wave::Sine => std::slice::from_ref(&self.sine),
            Wave::Triangle => &self.triangle,
            Wave::Saw => &self.saw,
        };
        let mut level = 0;
        while level + 1 < levels.len() && (HARMONICS >> level) as f64 * freq > self.limit {
            level += 1;
        }
        let data = &levels[level];
        Table { data, shift: 32 - (data.len() - 3).ilog2() }
    }
}

/// Suma `harmonics` senos con una transformada, que tarda cien veces menos que sumarlos.
fn build(harmonics: usize, amplitude: fn(usize) -> f64) -> Vec<f32> {
    let size = (harmonics * OVERSAMPLE).max(SMALLEST);
    let mut re = vec![0.0; size];
    let mut im = vec![0.0; size];
    for k in 1..=harmonics {
        // Con los bits al revés, que es como los quiere la transformada. La parte imaginaria es la suma de senos.
        re[k.reverse_bits() >> (usize::BITS - size.ilog2())] = amplitude(k);
    }
    let mut half = 1;
    while half < size {
        let (step_im, step_re) = (PI / half as f64).sin_cos();
        for start in (0..size).step_by(half * 2) {
            let (mut wr, mut wi) = (1.0, 0.0);
            for i in start..start + half {
                let j = i + half;
                let (xr, xi) = (re[j] * wr - im[j] * wi, re[j] * wi + im[j] * wr);
                (re[j], im[j]) = (re[i] - xr, im[i] - xi);
                (re[i], im[i]) = (re[i] + xr, im[i] + xi);
                (wr, wi) = (wr * step_re - wi * step_im, wr * step_im + wi * step_re);
            }
        }
        half *= 2;
    }
    let at = |i: usize| im[i % size] as f32;
    std::iter::once(at(size - 1)).chain((0..size + 2).map(at)).collect()
}

/// De vueltas a fase.
pub fn phase(turns: f64) -> u32 {
    (turns.rem_euclid(1.0) * 4294967296.0) as u64 as u32
}

/// Seno de una fase en vueltas, para lo que va despacio.
pub fn sine(turns: f64) -> f64 {
    (turns * TAU).sin()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sum_is_the_wave() {
        let t = Wavetables::new(48000.0);
        for turns in [0.1, 0.25, 0.4, 0.6, 0.9] {
            let p = phase(turns);
            assert!((t.get(Wave::Sine, 100.0).read(p) as f64 - sine(turns)).abs() < 1e-4);
            assert!((t.get(Wave::Saw, 20.0).read(p) as f64 - (1.0 - 2.0 * turns)).abs() < 0.01, "{turns}");
        }
        assert!((t.get(Wave::Triangle, 20.0).read(phase(0.25)) - 1.0).abs() < 0.01);
        assert!(t.get(Wave::Triangle, 20.0).read(phase(0.5)).abs() < 0.01);
    }

    #[test]
    fn higher_notes_carry_fewer_harmonics() {
        let t = Wavetables::new(48000.0);
        let steps = |freq| {
            let table = t.get(Wave::Saw, freq);
            (0..4095).map(|i| (table.read(i << 20) - table.read((i + 1) << 20)).abs()).fold(0.0, f32::max)
        };
        assert!(steps(20.0) > 4.0 * steps(2000.0));
        // Por encima de la mitad del límite solo queda el fundamental.
        assert!((t.get(Wave::Saw, 20000.0).read(phase(0.25)) as f64 - 2.0 / PI).abs() < 1e-3);
    }
}
