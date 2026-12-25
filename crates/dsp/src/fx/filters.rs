//! Filtros que comparten los efectos.

use super::fourier::Number;
use crate::math::from_db;
use std::f64::consts::{FRAC_1_SQRT_2, PI, TAU};

/// Cuánto se acerca un filtro de un polo a su entrada en cada muestra.
pub fn one_pole(freq: f64, rate: f64) -> f32 {
    // En lo más alto no filtra nada, en lugar de quitar agudos a medias.
    if freq >= 19999.0 { 1.0 } else { (1.0 - (-TAU * freq / rate).exp()) as f32 }
}

/// Filtro de segundo orden, estéreo. Coeficientes del «Audio EQ Cookbook» de R. Bristow-Johnson.
#[derive(Clone)]
pub struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [[f64; 2]; 2],
}

impl Biquad {
    pub fn new() -> Self {
        Biquad { b: [1.0, 0.0, 0.0], a: [0.0; 2], z: [[0.0; 2]; 2] }
    }

    fn put(&mut self, b: [f64; 3], a: [f64; 3]) {
        self.b = b.map(|x| x / a[0]);
        self.a = [a[1] / a[0], a[2] / a[0]];
    }

    fn angle(freq: f64, rate: f64) -> (f64, f64) {
        (2.0 * PI * freq.min(rate * 0.48) / rate).sin_cos()
    }

    pub fn low_pass(&mut self, freq: f64, rate: f64) {
        self.resonant_low_pass(freq, FRAC_1_SQRT_2, rate);
    }

    /// `q`: cuánto realza la frecuencia de corte. Con 0,707 no la realza.
    pub fn resonant_low_pass(&mut self, freq: f64, q: f64, rate: f64) {
        let (sin, cos) = Self::angle(freq, rate);
        let alpha = sin / (2.0 * q);
        self.put([(1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0], [1.0 + alpha, -2.0 * cos, 1.0 - alpha]);
    }

    pub fn peak(&mut self, freq: f64, gain: f64, rate: f64) {
        self.bell(freq, gain, 1.0, rate);
    }

    /// Campana de la anchura que se quiera. La ganancia no cambia lo que se nota de ancha.
    pub fn bell(&mut self, freq: f64, gain: f64, q: f64, rate: f64) {
        let (sin, cos) = Self::angle(freq, rate);
        let (a, alpha) = (from_db(gain / 2.0), sin / (2.0 * q));
        self.put([1.0 + alpha * a, -2.0 * cos, 1.0 - alpha * a], [1.0 + alpha / a, -2.0 * cos, 1.0 - alpha / a]);
    }

    pub fn high_pass(&mut self, freq: f64, q: f64, rate: f64) {
        let (sin, cos) = Self::angle(freq, rate);
        let alpha = sin / (2.0 * q);
        self.put([(1.0 + cos) / 2.0, -1.0 - cos, (1.0 + cos) / 2.0], [1.0 + alpha, -2.0 * cos, 1.0 - alpha]);
    }

    /// Quita esa frecuencia y deja lo demás.
    pub fn notch(&mut self, freq: f64, q: f64, rate: f64) {
        let (sin, cos) = Self::angle(freq, rate);
        let alpha = sin / (2.0 * q);
        self.put([1.0, -2.0 * cos, 1.0], [1.0 + alpha, -2.0 * cos, 1.0 - alpha]);
    }

    /// `high`: sube o baja lo que hay por encima de la frecuencia; si no, lo de debajo.
    pub fn shelf(&mut self, high: bool, freq: f64, gain: f64, rate: f64) {
        let (sin, cos) = Self::angle(freq, rate);
        let a = from_db(gain / 2.0);
        let root = 2.0 * a.sqrt() * sin * FRAC_1_SQRT_2;
        let s = if high { -1.0 } else { 1.0 };
        let (p, m) = (a + 1.0, a - 1.0);
        self.put(
            [a * (p - s * m * cos + root), s * 2.0 * a * (m - s * p * cos), a * (p - s * m * cos - root)],
            [p + s * m * cos + root, -s * 2.0 * (m + s * p * cos), p + s * m * cos - root],
        );
    }

    /// Con el segundo lado vacío, solo el primero.
    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let ([b0, b1, b2], [a1, a2]) = (self.b, self.a);
        let step = |x: &mut f32, z: &mut [f64; 2]| {
            let input = *x as f64;
            let y = b0 * input + z[0];
            z[0] = b1 * input - a1 * y + z[1];
            z[1] = b2 * input - a2 * y;
            *x = y as f32;
        };
        // Los dos lados en la misma vuelta: cada muestra espera a la anterior de su lado, y mientras tanto va el otro.
        let [mut zl, mut zr] = self.z;
        if r.is_empty() {
            l.iter_mut().for_each(|l| step(l, &mut zl));
        }
        for (l, r) in l.iter_mut().zip(r) {
            step(l, &mut zl);
            step(r, &mut zr);
        }
        self.z = [zl, zr];
    }

    pub fn reset(&mut self) {
        self.z = [[0.0; 2]; 2];
    }
}

/// Filtro de media banda en dos ramas de pasa-todos: dobla la frecuencia de muestreo o la parte por
/// la mitad con muy poco retraso. Rechaza unos 70 dB. Con `F4`, los dos lados a la vez.
#[derive(Clone, Copy)]
pub struct HalfBand<T = f32> {
    state: [[[T; 2]; 4]; 2],
}

impl<T: Number> Default for HalfBand<T> {
    fn default() -> Self {
        HalfBand { state: [[[T::of(0.0); 2]; 4]; 2] }
    }
}

const BRANCHES: [[f64; 4]; 2] = [
    [0.035_832_79, 0.272_040_14, 0.572_057_2, 0.827_124_8],
    [0.134_090_14, 0.424_324_87, 0.706_292_14, 0.941_503_1],
];

impl<T: Number> HalfBand<T> {
    #[inline(always)]
    fn branch(&mut self, i: usize, mut x: T) -> T {
        for (a, [x1, y1]) in BRANCHES[i].iter().zip(&mut self.state[i]) {
            let y = *x1 + T::of(*a) * (x - *y1);
            *x1 = x;
            *y1 = y;
            x = y;
        }
        x
    }

    #[inline(always)]
    pub fn up(&mut self, x: T) -> [T; 2] {
        [self.branch(0, x), self.branch(1, x)]
    }

    #[inline(always)]
    pub fn down(&mut self, [first, second]: [T; 2]) -> T {
        T::of(0.5) * (self.branch(0, second) + self.branch(1, first))
    }

    /// Todo lo que guarda, para comprobar que no quedan números denormales.
    #[cfg(test)]
    pub fn kept(&self) -> impl Iterator<Item = T> + '_ {
        self.state.iter().flatten().flatten().copied()
    }
}
