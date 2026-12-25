//! Ondas de banda limitada, calculadas una vez y leídas de la memoria: al tocar no hacen aliasing
//! ni cuestan más que una interpolación.

use crate::simd::{F4, U4};
use std::f64::consts::{PI, TAU};
use std::sync::{Arc, Mutex, OnceLock};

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

/// Una vuelta de la onda, con una muestra repetida delante y dos detrás: siempre `(1 << (32 - shift)) + 3` muestras.
#[derive(Clone, Copy)]
pub struct Table<'a> {
    data: &'a [f32],
    shift: u32,
}

impl<'a> Table<'a> {
    fn new(data: &'a [f32]) -> Self {
        let size = data.len() - 3;
        assert!(size.is_power_of_two());
        Table { data, shift: 32 - size.ilog2() }
    }

    /// Cuatro fases a la vez. Sale lo mismo que con `read`.
    #[inline(always)]
    pub fn read4(&self, phases: U4) -> F4 {
        let rows = phases.shr(self.shift).array().map(|i| {
            debug_assert!(i as usize + 4 <= self.data.len());
            // SAFETY: `i` tiene como mucho `32 - shift` bits, y detrás quedan tres muestras más.
            F4::load(unsafe { &*self.data.as_ptr().add(i as usize).cast() })
        });
        let [a, b, c, d] = F4::turn(rows);
        let t = phases.shl(32 - self.shift).float() * F4::splat(1.0 / 4294967296.0);
        let half = F4::splat(0.5);
        let c1 = (c - a) * half;
        let c2 = a - b * F4::splat(2.5) + c * F4::splat(2.0) - d * half;
        let c3 = (d - a) * half + (b - c) * F4::splat(1.5);
        ((c3 * t + c2) * t + c1) * t + b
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
    /// Las mismas para todos los instrumentos: son iguales y tardan en hacerse.
    pub fn shared(rate: f64) -> Arc<Self> {
        static MADE: Mutex<Vec<(f64, Arc<Wavetables>)>> = Mutex::new(Vec::new());
        let mut made = MADE.lock().unwrap();
        if let Some((_, tables)) = made.iter().find(|(r, _)| *r == rate) {
            return tables.clone();
        }
        let tables = Arc::new(Self::new(rate));
        made.push((rate, tables.clone()));
        tables
    }

    fn new(rate: f64) -> Self {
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
        Table::new(&levels[level])
    }
}

/// Muestras de cada onda de una tabla, tal como llega.
pub const FRAME: usize = 2048;
/// Las más que puede tener una tabla.
pub const MAX_FRAMES: usize = 64;

/// Una tabla: varias ondas entre las que se pasa poco a poco, cada una en todas sus versiones. Prepararla lleva su
/// tiempo, así que va onda a onda mientras lo demás suena.
#[derive(Default)]
pub struct Frames {
    data: Vec<f32>,
    source: Vec<f32>,
    ready: usize,
}

const fn size_of_level(level: usize) -> usize {
    let size = (HARMONICS >> level) * OVERSAMPLE;
    if size > SMALLEST { size } else { SMALLEST }
}

/// Dónde empieza cada versión dentro de una onda, y al final, lo que ocupan todas.
const STARTS: [usize; LEVELS + 1] = {
    let mut starts = [0; LEVELS + 1];
    let mut level = 0;
    while level < LEVELS {
        starts[level + 1] = starts[level] + size_of_level(level) + 3;
        level += 1;
    }
    starts
};

/// Donde se hacen las cuentas de preparar una tabla.
pub struct Scratch {
    spectrum: [Vec<f64>; 2],
    wave: [Vec<f64>; 2],
}

impl Default for Scratch {
    fn default() -> Self {
        Scratch { spectrum: [vec![0.0; FRAME], vec![0.0; FRAME]], wave: [vec![0.0; size_of_level(0)], vec![0.0; size_of_level(0)]] }
    }
}

/// Una vuelta, con la última muestra repetida delante y las dos primeras detrás.
fn wrap(wave: &[f64], out: &mut [f32]) {
    let size = wave.len();
    out[0] = wave[size - 1] as f32;
    out[1..=size].iter_mut().zip(wave).for_each(|(out, x)| *out = *x as f32);
    out[size + 1..].iter_mut().zip(wave).for_each(|(out, x)| *out = *x as f32);
}

impl Frames {
    /// Empieza otra tabla, con la memoria de la que hubiera. Devuelve dónde escribirla.
    pub fn begin(&mut self, frames: usize) -> &mut [f32] {
        let frames = frames.clamp(1, MAX_FRAMES);
        self.ready = 0;
        self.source.resize(frames * FRAME, 0.0);
        self.data.resize(frames * STARTS[LEVELS], 0.0);
        &mut self.source
    }

    /// La deja vacía, sin soltar la memoria.
    pub fn clear(&mut self) {
        self.source.clear();
        self.ready = 0;
    }

    pub fn len(&self) -> usize {
        self.source.len() / FRAME
    }

    pub fn is_empty(&self) -> bool {
        self.source.is_empty()
    }

    pub fn is_ready(&self) -> bool {
        !self.is_empty() && self.ready == self.len()
    }

    /// Prepara dos ondas más. Van juntas en la misma transformada, una en cada parte: lo que sale de una es suyo.
    pub fn advance(&mut self, scratch: &mut Scratch) {
        if self.is_empty() || self.is_ready() {
            return;
        }
        let Scratch { spectrum, wave } = scratch;
        let [re, im] = spectrum.each_mut().map(|x| &mut x[..FRAME]);
        im.fill(0.0);
        for (part, from) in [&mut *re, &mut *im].into_iter().zip(self.source[self.ready * FRAME..].chunks_exact(FRAME)) {
            for (i, &x) in from.iter().enumerate() {
                part[reversed(i, FRAME)] = if x.is_finite() { x as f64 } else { 0.0 };
            }
        }
        transform(re, im);
        for level in 0..LEVELS {
            let size = size_of_level(level);
            let [wave_re, wave_im] = wave.each_mut().map(|x| &mut x[..size]);
            wave_re.fill(0.0);
            wave_im.fill(0.0);
            // Sin la continua, ni el de la mitad, que no tiene fase. Para volver con la misma transformada, cada armónico va en el
            // sitio de su opuesto.
            for k in 1..=(HARMONICS >> level).min(FRAME / 2 - 1) {
                for (from, to) in [(k, size - k), (FRAME - k, k)] {
                    let to = reversed(to, size);
                    wave_re[to] = re[from] / FRAME as f64;
                    wave_im[to] = im[from] / FRAME as f64;
                }
            }
            transform(wave_re, wave_im);
            for (wave, out) in [wave_re, wave_im].into_iter().zip(self.data[self.ready * STARTS[LEVELS]..].chunks_exact_mut(STARTS[LEVELS])) {
                wrap(wave, &mut out[STARTS[level]..STARTS[level + 1]]);
            }
        }
        self.ready = (self.ready + 2).min(self.len());
    }

    /// La versión con más armónicos que no pasen de `limit` a esa frecuencia.
    pub fn level(freq: f64, limit: f64) -> usize {
        (0..LEVELS - 1).find(|level| (HARMONICS >> level) as f64 * freq <= limit).unwrap_or(LEVELS - 1)
    }

    /// Una onda, en esa versión.
    pub fn get(&self, frame: usize, level: usize) -> Table<'_> {
        let start = frame * STARTS[LEVELS];
        Table::new(&self.data[start + STARTS[level]..start + STARTS[level + 1]])
    }
}

/// Suma `harmonics` senos con una transformada, que tarda cien veces menos que sumarlos.
fn build(harmonics: usize, amplitude: fn(usize) -> f64) -> Vec<f32> {
    let size = (harmonics * OVERSAMPLE).max(SMALLEST);
    let mut re = vec![0.0; size];
    let mut im = vec![0.0; size];
    for k in 1..=harmonics {
        // Con los bits al revés, que es como los quiere la transformada. La parte imaginaria es la suma de senos.
        re[reversed(k, size)] = amplitude(k);
    }
    transform(&mut re, &mut im);
    let mut out = vec![0.0; size + 3];
    wrap(&im, &mut out);
    out
}

/// El sitio de `i`, con los bits al revés.
fn reversed(i: usize, size: usize) -> usize {
    i.reverse_bits() >> (usize::BITS - size.ilog2())
}

/// Los giros de cada vuelta de la transformada, seguidos: el doble que en la anterior. Se calculan una vez.
fn turns() -> &'static [[Vec<f64>; 2]] {
    static TURNS: OnceLock<Vec<[Vec<f64>; 2]>> = OnceLock::new();
    TURNS.get_or_init(|| {
        (0..(HARMONICS * OVERSAMPLE).ilog2()).map(|n| {
            let (sin, cos) = (0..1 << n).map(|k| (PI * k as f64 / (1 << n) as f64).sin_cos()).unzip();
            [cos, sin]
        }).collect()
    })
}

/// Transformada de Fourier, sin dividir. Quiere la entrada con los sitios al revés.
fn transform(re: &mut [f64], im: &mut [f64]) {
    for (n, [cos, sin]) in turns()[..re.len().ilog2() as usize].iter().enumerate() {
        let half = 1 << n;
        for (re, im) in re.chunks_exact_mut(2 * half).zip(im.chunks_exact_mut(2 * half)) {
            let ((re0, re1), (im0, im1)) = (re.split_at_mut(half), im.split_at_mut(half));
            // Con el mismo largo a la vista, el compilador hace varios a la vez.
            let (re0, re1, im0, im1, cos, sin) = (&mut re0[..half], &mut re1[..half], &mut im0[..half], &mut im1[..half], &cos[..half], &sin[..half]);
            for i in 0..half {
                let (xr, xi) = (re1[i] * cos[i] - im1[i] * sin[i], re1[i] * sin[i] + im1[i] * cos[i]);
                (re1[i], im1[i]) = (re0[i] - xr, im0[i] - xi);
                (re0[i], im0[i]) = (re0[i] + xr, im0[i] + xi);
            }
        }
    }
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
    fn a_frame_comes_back_as_it_was_and_loses_only_its_top() {
        let mut t = Frames::default();
        let wave = |i: usize| {
            let x = i as f64 / FRAME as f64;
            (0.3 + 0.6 * sine(x + 0.1) + 0.3 * sine(5.0 * x + 0.4) + 0.1 * sine(700.0 * x)) as f32
        };
        let source = t.begin(2);
        for i in 0..FRAME {
            source[FRAME + i] = wave(i);
        }
        assert!(!t.is_ready());
        t.advance(&mut Scratch::default());
        assert!(t.is_ready() && t.len() == 2);
        let at = |freq| Frames::level(freq, 30000.0);
        let full = t.get(1, at(20.0));
        let few = t.get(1, at(2000.0));
        for i in (0..FRAME).step_by(7) {
            let p = (i as u32) << 21;
            // Sin la continua.
            assert!((full.read(p) - (wave(i) - 0.3)).abs() < 2e-3, "{i}");
            assert!((few.read(p) - (wave(i) - 0.3 - 0.1 * sine(700.0 * i as f64 / FRAME as f64) as f32)).abs() < 2e-3, "{i}");
            // Ni se cuela nada de una en la otra, que se preparan juntas.
            assert!(t.get(0, at(20.0)).read(p).abs() < 1e-6);
        }
    }

    /// `cargo test --release -p dsp -- --ignored frame_speed --nocapture`
    #[test]
    #[ignore]
    fn frame_speed() {
        let mut t = Frames::default();
        t.begin(64).iter_mut().enumerate().for_each(|(i, x)| *x = (i % FRAME) as f32 / 1024.0 - 1.0);
        let start = std::time::Instant::now();
        let mut scratch = Scratch::default();
        (0..32).for_each(|_| t.advance(&mut scratch));
        println!("{:.0} µs por onda", start.elapsed().as_secs_f64() * 1e6 / 64.0);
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
