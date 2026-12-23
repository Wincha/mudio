//! La transformada de lo que se calcula fuera del audio, con precisión doble.

use std::f64::consts::TAU;

pub fn hann(n: usize) -> Vec<f64> {
    (0..n).map(|i| 0.5 - 0.5 * (TAU * i as f64 / n as f64).cos()).collect()
}

/// FFT de base 2 en su sitio. `sign` -1 va al espectro; 1 vuelve, sin dividir.
pub struct Fourier {
    n: usize,
    turns: Vec<(f64, f64)>,
}

impl Fourier {
    pub fn new(n: usize) -> Self {
        Fourier { n, turns: (0..n / 2).map(|k| (-TAU * k as f64 / n as f64).sin_cos()).map(|(s, c)| (c, s)).collect() }
    }

    pub fn run(&self, x: &mut [(f64, f64)], back: bool) {
        let n = self.n;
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
        let mut size = 2;
        while size <= n {
            let (half, step) = (size / 2, n / size);
            for block in x.chunks_mut(size) {
                let (a, b) = block.split_at_mut(half);
                for (k, (a, b)) in a.iter_mut().zip(b).enumerate() {
                    let (c, s) = self.turns[k * step];
                    let s = if back { -s } else { s };
                    let t = (b.0 * c - b.1 * s, b.0 * s + b.1 * c);
                    *b = (a.0 - t.0, a.1 - t.1);
                    *a = (a.0 + t.0, a.1 + t.1);
                }
            }
            size *= 2;
        }
    }
}
