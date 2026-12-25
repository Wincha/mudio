//! De muestras a 576 líneas de espectro: las 32 bandas de la norma, una MDCT en cada una y, en los bloques largos, el
//! arreglo de lo que se cuela de una banda a la de al lado.

use crate::tables::WINDOW;
use std::f32::consts::PI;

/// Muestras de cada mitad de una trama, y sus líneas de espectro.
pub const GRANULE: usize = 576;
/// Muestras de cada banda en una mitad.
pub const SLOTS: usize = 18;

/// Lo que da el filtro de 32 bandas en una mitad: por instante y banda.
pub type Bands = [[f32; 32]; SLOTS];

/// Forma de la ventana de un bloque, con los números que se guardan.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Shape {
    #[default]
    Long = 0,
    /// Largo que se junta con uno corto que viene, o que venía.
    Start = 1,
    Short = 2,
    Stop = 3,
}

pub struct Filter {
    window: [f32; 512],
    /// Por muestra ya plegada, lo que pone en cada banda. Estas tablas van así, y no al revés, para calcular varias a la vez.
    turn: [[f32; 32]; 32],
    /// Por forma (sin la corta) y muestra: la ventana y el coseno de cada línea.
    long: [[[f32; 18]; 36]; 4],
    short: [[f32; 6]; 12],
    cross: [(f32, f32); 8],
}

/// La suma de las filas, cada una multiplicada por su muestra.
fn mix<const N: usize>(rows: &[[f32; N]], x: &[f32]) -> [f32; N] {
    let mut out = [0.0; N];
    for (row, x) in rows.iter().zip(x) {
        for (o, r) in out.iter_mut().zip(row) {
            *o += r * x;
        }
    }
    out
}

impl Filter {
    pub fn new() -> Self {
        let window = core::array::from_fn(|i| WINDOW[if i > 256 { 512 - i } else { i }] as f32 / (32.0 * 65536.0));
        let turn = core::array::from_fn(|j| core::array::from_fn(|k| (((2 * k + 1) * j % 128) as f32 * PI / 64.0).cos()));
        let half = |k: usize| ((k as f32 + 0.5) * PI / 36.0).sin();
        let brief = |k: usize| ((k as f32 + 0.5) * PI / 12.0).sin();
        let start = |k: usize| match k {
            0..18 => half(k),
            18..24 => 1.0,
            24..30 => brief(k - 18),
            _ => 0.0,
        };
        let long = core::array::from_fn(|shape| {
            core::array::from_fn(|k| {
                core::array::from_fn(|i| {
                    let w = match shape {
                        1 => start(k),
                        3 => start(35 - k),
                        _ => half(k),
                    };
                    w * (((2 * k + 19) * (2 * i + 1) % 144) as f32 * PI / 72.0).cos() / 9.0
                })
            })
        });
        let short = core::array::from_fn(|k| {
            core::array::from_fn(|i| brief(k) * (((2 * k + 7) * (2 * i + 1) % 48) as f32 * PI / 24.0).cos() / 3.0)
        });
        let cross = [0.6f32, 0.535, 0.33, 0.185, 0.095, 0.041, 0.0142, 0.0037].map(|c| {
            let r = (1.0 + c * c).sqrt();
            (1.0 / r, -c / r)
        });
        Self { window, turn, long, short, cross }
    }

    /// Las 32 bandas de `GRANULE` muestras. `pcm` lleva delante las 480 anteriores.
    pub fn split(&self, pcm: &[f32], out: &mut Bands) {
        for (slot, row) in out.iter_mut().enumerate() {
            let mut x: [f32; 512] = pcm[slot * 32..slot * 32 + 512].try_into().unwrap();
            x.reverse();
            let mut y = [0.0f32; 64];
            for (part, (x, window)) in x.chunks_exact(64).zip(self.window.chunks_exact(64)).enumerate() {
                let sign = if part % 2 == 1 { -1.0 } else { 1.0 };
                for ((y, x), w) in y.iter_mut().zip(x).zip(window) {
                    *y += sign * w * x;
                }
            }
            let mut fold = [0.0f32; 32];
            fold[0] = y[16];
            for j in 1..=16 {
                fold[j] = y[16 + j] + y[16 - j];
            }
            for j in 17..32 {
                fold[j] = y[16 + j] - y[80 - j];
            }
            *row = mix(&self.turn, &fold);
        }
    }

    /// Las líneas de una mitad, con la anterior. En un bloque corto, las tres ventanas van alternas: 0, 1, 2, 0, 1, 2…
    pub fn lines(&self, before: &Bands, now: &Bands, shape: Shape, out: &mut [f32; GRANULE]) {
        for band in 0..32 {
            // Las bandas impares salen del revés: se les da la vuelta cambiando el signo de una muestra sí y otra no.
            let turn = |slot: usize, x: f32| if band % 2 == 1 && slot % 2 == 1 { -x } else { x };
            let x: [f32; 36] =
                core::array::from_fn(|k| if k < 18 { turn(k, before[k][band]) } else { turn(k - 18, now[k - 18][band]) });
            let out = &mut out[band * 18..band * 18 + 18];
            if shape == Shape::Short {
                for w in 0..3 {
                    for (i, x) in mix(&self.short, &x[6 + 6 * w..18 + 6 * w]).into_iter().enumerate() {
                        out[3 * i + w] = x;
                    }
                }
            } else {
                out.copy_from_slice(&mix(&self.long[shape as usize], &x));
            }
        }
        if shape != Shape::Short {
            for edge in (18..GRANULE).step_by(18) {
                for (i, (cs, ca)) in self.cross.iter().enumerate() {
                    let (low, high) = (out[edge - 1 - i], out[edge + i]);
                    out[edge - 1 - i] = low * cs + high * ca;
                    out[edge + i] = high * cs - low * ca;
                }
            }
        }
    }
}
