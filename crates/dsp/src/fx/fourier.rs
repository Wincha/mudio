//! La transformada, con el número que haga falta: `f32` en lo que suena, `f64` en lo que se calcula aparte, y `F4` para hacer cuatro
//! a la vez.

use std::f64::consts::TAU;
use std::ops::{Add, Mul, Sub};

use crate::simd::F4;

pub trait Number: Copy + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> {
    fn of(x: f64) -> Self;
}
impl Number for f32 {
    #[inline(always)]
    fn of(x: f64) -> f32 {
        x as f32
    }
}
impl Number for f64 {
    #[inline(always)]
    fn of(x: f64) -> f64 {
        x
    }
}
impl Number for F4 {
    #[inline(always)]
    fn of(x: f64) -> F4 {
        F4::splat(x as f32)
    }
}

pub fn hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| 0.5 - 0.5 * (TAU * i as f64 / n as f64).cos()).collect()
}

/// FFT de base 2 en su sitio, siempre de `n`. La de vuelta no divide.
pub struct Fourier<T> {
    turns: Vec<(T, T)>,
}

impl<T: Number> Fourier<T> {
    pub fn new(n: usize) -> Self {
        Fourier { turns: (0..n / 2).map(|k| (-TAU * k as f64 / n as f64).sin_cos()).map(|(s, c)| (T::of(c), T::of(s))).collect() }
    }

    pub fn run(&self, x: &mut [(T, T)], back: bool) {
        let n = x.len();
        debug_assert_eq!(n, 2 * self.turns.len());
        let mut j = 0;
        for i in 1..n {
            let mut bit = n >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j ^= bit;
            if i < j {
                x.swap(i, j);
            }
        }
        let sign = T::of(if back { -1.0 } else { 1.0 });
        let mut size = 2;
        while size <= n {
            let (half, step) = (size / 2, n / size);
            for block in x.chunks_exact_mut(size) {
                let (a, b) = block.split_at_mut(half);
                for ((a, b), &(c, s)) in a.iter_mut().zip(b).zip(self.turns.iter().step_by(step)) {
                    let s = s * sign;
                    let t = (b.0 * c - b.1 * s, b.0 * s + b.1 * c);
                    *b = (a.0 - t.0, a.1 - t.1);
                    *a = (a.0 + t.0, a.1 + t.1);
                }
            }
            size *= 2;
        }
    }
}
