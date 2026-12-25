//! Redondeo de las líneas: cada banda con el paso más ancho que deje el ruido donde se quiere.

use crate::analysis::{GRANULE, Shape};
use crate::bits::Bits;
use crate::huffman::{Huffman, MOST, Plan};
use crate::tables::{FACTOR_BITS, LONG, SHORT};

/// Redondear hacia abajo un poco más de la cuenta compensa la curva de 4/3.
const ROUND: f32 = 0.4054;
/// Pasos posibles: el ganancia general va de 0 a 255.
const GAINS: usize = 256;
/// Una banda donde todo cabe debajo de lo que se tolera: no se guarda.
const NOTHING: i32 = i32::MAX;

/// Lo común a todos los bloques de un archivo.
pub struct Rules {
    pub huffman: Huffman,
    pub long: Vec<usize>,
    /// En los cortos, cada banda son tres seguidas, una por ventana.
    pub short: Vec<usize>,
    /// Valor guardado → valor (a la 4/3).
    grown: Vec<f32>,
    /// Por ganancia, lo que se multiplica al leer y lo que se multiplica (lo elevado a 3/4) al guardar.
    steps: Vec<(f32, f32)>,
}

impl Rules {
    pub fn new(rate: usize) -> Self {
        let mut short = vec![0];
        for band in SHORT[rate].windows(2) {
            for _ in 0..3 {
                short.push(short.last().unwrap() + band[1] - band[0]);
            }
        }
        Self {
            huffman: Huffman::new(),
            long: LONG[rate].to_vec(),
            short,
            grown: (0..=MOST).map(|i| (i as f32).powf(4.0 / 3.0)).collect(),
            steps: (0..GAINS)
                .map(|g| {
                    let g = (g as f32 - 210.0) / 4.0;
                    (g.exp2(), (-0.75 * g).exp2())
                })
                .collect(),
        }
    }

    pub fn edges(&self, shape: Shape) -> &[usize] {
        if shape == Shape::Short { &self.short } else { &self.long }
    }
}

/// Una mitad de un canal, y lo que se sabe de ella mientras se busca cómo guardarla.
pub struct Block {
    pub shape: Shape,
    /// En el orden en el que se guardan.
    x: [f32; GRANULE],
    /// Sin signo y a la 3/4.
    rooted: [f32; GRANULE],
    /// Por banda: el ruido que cabe, y toda su energía.
    allowed: Vec<f32>,
    energy: Vec<f32>,
    /// Por banda y ganancia, el ruido que deja, según se va necesitando.
    noise: Vec<[f32; GAINS]>,
    /// La última ganancia buena de cada banda: la búsqueda siguiente empieza ahí.
    last: Vec<i32>,
    /// Con menos, el valor más alto no cabría.
    least: i32,
}

#[derive(Clone)]
pub struct Coded {
    pub shape: Shape,
    pub values: [i32; GRANULE],
    pub plan: Plan,
    pub gain: i32,
    /// Los factores de cada banda, en su orden, y cómo se guardan.
    factors: Vec<u32>,
    pub packing: usize,
    /// Los factores valen el doble.
    pub coarse: bool,
    pub windows: [i32; 3],
    /// Todo lo que ocupa: factores y valores.
    pub bits: usize,
}

impl Block {
    /// `lines`, con las tres ventanas alternas si es corto, y el ruido que cabe en cada una.
    pub fn new(rules: &Rules, shape: Shape, lines: &[f32; GRANULE], allowed: &[f32; GRANULE]) -> Self {
        let edges = rules.edges(shape);
        let mut x = [0.0; GRANULE];
        let mut room = [0.0; GRANULE];
        if shape == Shape::Short {
            let mut at = 0;
            for band in edges.windows(2).step_by(3) {
                let (from, size) = (band[0] / 3, band[1] - band[0]);
                for w in 0..3 {
                    for i in 0..size {
                        x[at] = lines[3 * (from + i) + w];
                        room[at] = allowed[3 * (from + i) + w];
                        at += 1;
                    }
                }
            }
        } else {
            x = *lines;
            room = *allowed;
        }
        let rooted = x.map(|x| (x.abs() * x.abs().sqrt()).sqrt());
        let bands = edges.len() - 1;
        let sum = |of: &dyn Fn(usize) -> f32| edges.windows(2).map(|e| (e[0]..e[1]).map(of).sum()).collect::<Vec<f32>>();
        let top = rooted.iter().copied().fold(0.0, f32::max);
        let least = if top > 0.0 { (210.0 + 16.0 / 3.0 * (top / (MOST as f32 - 1.0)).log2()).ceil() as i32 } else { 0 };
        let allowed = sum(&|i| room[i]);
        let energy = sum(&|i| x[i] * x[i]);
        // El ruido de un paso `s` en una línea `x` es s^(3/2)·√x·4/27.
        let last = edges
            .windows(2)
            .zip(&allowed)
            .map(|(e, a)| {
                let roots: f32 = x[e[0]..e[1]].iter().map(|x| x.abs().sqrt()).sum();
                (210.0 + 8.0 / 3.0 * (a / (roots * 4.0 / 27.0 + 1e-20)).log2()).clamp(0.0, 255.0) as i32
            })
            .collect();
        Self { shape, x, rooted, allowed, energy, noise: vec![[f32::NAN; GAINS]; bands], last, least: least.max(0) }
    }

    fn noise(&mut self, rules: &Rules, band: usize, gain: i32) -> f32 {
        let held = self.noise[band][gain as usize];
        if !held.is_nan() {
            return held;
        }
        let edges = rules.edges(self.shape);
        let (up, down) = rules.steps[gain as usize];
        let mut sum = 0.0;
        for i in edges[band]..edges[band + 1] {
            let value = (self.rooted[i] * down + ROUND) as usize;
            let off = self.x[i].abs() - rules.grown[value.min(MOST as usize)] * up;
            sum += off * off;
        }
        self.noise[band][gain as usize] = sum;
        sum
    }

    /// La ganancia más alta que deja en la banda, como mucho, `slack` veces el ruido que cabe.
    fn gain(&mut self, rules: &Rules, band: usize, slack: f32) -> i32 {
        let room = self.allowed[band] * slack;
        if self.energy[band] <= room {
            return NOTHING;
        }
        let mut gain = self.last[band].max(self.least);
        // Cada paso son 2,26 dB de ruido: de un salto se llega cerca.
        for _ in 0..2 {
            let jump = (4.0 / 3.0 * (room / self.noise(rules, band, gain)).log2()).clamp(-99.0, 99.0) as i32;
            if jump == 0 {
                break;
            }
            gain = (gain + jump).clamp(self.least, 255);
        }
        while gain < 255 && self.noise(rules, band, gain) <= room {
            gain += 1;
        }
        while gain > self.least && self.noise(rules, band, gain) > room {
            gain -= 1;
        }
        self.last[band] = gain;
        gain
    }

    /// Guarda el bloque dejando `slack` veces el ruido que cabe.
    pub fn code(&mut self, rules: &Rules, slack: f32) -> Coded {
        let edges = rules.edges(self.shape);
        let bands = edges.len() - 1;
        let goals: Vec<i32> = (0..bands).map(|b| self.gain(rules, b, slack)).collect();
        let short = self.shape == Shape::Short;
        // En un bloque largo, todas las bandas son de la misma ventana. La última no tiene factor.
        let window = |b: usize| if short { b % 3 } else { 0 };
        let factored = if short { 36 } else { 21 };
        let low = if short { 18 } else { 11 };
        let mut tops = [i32::MIN; 3];
        for (b, goal) in goals.iter().enumerate().filter(|(_, g)| **g != NOTHING) {
            tops[window(b)] = tops[window(b)].max(*goal);
        }
        for b in factored..bands {
            if goals[b] != NOTHING {
                tops[window(b)] = goals[b];
            }
        }
        let top = tops.into_iter().max().unwrap();
        let mut out = Coded {
            shape: self.shape, values: [0; GRANULE], plan: Plan::default(), gain: 210, factors: vec![0; factored],
            packing: 0, coarse: false, windows: [0; 3], bits: 0,
        };
        if top == i32::MIN {
            return out;
        }
        let mut best = f32::MAX;
        for coarse in [false, true] {
            let step = if coarse { 4 } else { 2 };
            let mut gain = top;
            let mut windows = [0; 3];
            let mut factors = vec![0; factored];
            // Si a alguna no le llega el factor, se baja todo lo que le falte.
            loop {
                if short {
                    windows = core::array::from_fn(|w| {
                        let capped = goals[36 + w] != NOTHING;
                        let under = if tops[w] == i32::MIN { 0 } else { gain - tops[w] };
                        (if capped { (under + 7) / 8 } else { under / 8 }).clamp(0, 7)
                    });
                }
                let mut missing = 0;
                for (b, factor) in factors.iter_mut().enumerate() {
                    if goals[b] == NOTHING {
                        continue;
                    }
                    let need = (gain - 8 * windows[window(b)] - goals[b]).max(0);
                    let most = if b < low { 15 } else { 7 };
                    let n = (need + step - 1) / step;
                    missing = missing.max((n - most) * step);
                    *factor = n.min(most) as u32;
                }
                if missing == 0 || gain <= self.least {
                    break;
                }
                gain = (gain - missing).max(self.least);
            }
            let need = |f: &[u32]| 32 - f.iter().copied().max().unwrap_or(0).leading_zeros();
            let (a, b) = (need(&factors[..low]), need(&factors[low..]));
            let (packing, size) = FACTOR_BITS
                .iter()
                .enumerate()
                .filter(|(_, p)| p.0 >= a && p.1 >= b)
                .map(|(i, p)| (i, low * p.0 as usize + (factored - low) * p.1 as usize))
                .min_by_key(|p| p.1)
                .unwrap();
            // Lo que se pasa cada banda de fina, en bits.
            let waste: f32 = (0..bands)
                .filter(|b| goals[*b] != NOTHING)
                .map(|b| {
                    let real = gain - 8 * windows[window(b)] - step * factors.get(b).map_or(0, |f| *f as i32);
                    (goals[b] - real).max(0) as f32 * (edges[b + 1] - edges[b]) as f32 * 3.0 / 16.0
                })
                .sum();
            let cost = waste + size as f32;
            if cost < best {
                best = cost;
                (out.gain, out.windows, out.coarse, out.packing, out.bits) = (gain, windows, coarse, packing, size);
                out.factors = factors;
            }
        }
        for b in (0..bands).filter(|b| goals[*b] != NOTHING) {
            let step = if out.coarse { 4 } else { 2 };
            let gain = out.gain - 8 * out.windows[window(b)] - step * out.factors.get(b).map_or(0, |f| *f as i32);
            let down = if gain >= 0 { rules.steps[gain as usize].1 } else { (-0.1875 * (gain as f32 - 210.0)).exp2() };
            for i in edges[b]..edges[b + 1] {
                let value = ((self.rooted[i] * down + ROUND) as i32).min(MOST);
                out.values[i] = if self.x[i] < 0.0 { -value } else { value };
            }
        }
        out.plan = rules.huffman.plan(&out.values, edges, self.shape != Shape::Long);
        out.bits += out.plan.bits;
        out
    }
}

impl Coded {
    pub fn write(&self, rules: &Rules, out: &mut Bits) {
        let low = if self.shape == Shape::Short { 18 } else { 11 };
        let sizes = FACTOR_BITS[self.packing];
        for (i, factor) in self.factors.iter().enumerate() {
            let size = if i < low { sizes.0 } else { sizes.1 };
            if size > 0 {
                out.put(*factor, size);
            }
        }
        rules.huffman.write(&self.values, &self.plan, out);
    }

    /// Lo que se cuenta de este bloque delante de todo.
    pub fn describe(&self, out: &mut Bits) {
        out.put(self.bits as u32, 12);
        out.put(self.plan.pairs as u32, 9);
        out.put(self.gain as u32, 8);
        out.put(self.packing as u32, 4);
        let long = self.shape == Shape::Long;
        out.put(u32::from(!long), 1);
        if long {
            for table in self.plan.tables {
                out.put(table as u32, 5);
            }
            out.put(self.plan.counts[0], 4);
            out.put(self.plan.counts[1], 3);
        } else {
            out.put(self.shape as u32, 2);
            out.put(0, 1);
            for table in &self.plan.tables[..2] {
                out.put(*table as u32, 5);
            }
            for w in self.windows {
                out.put(w as u32, 3);
            }
        }
        out.put(0, 1);
        out.put(u32::from(self.coarse), 1);
        out.put(self.plan.quad_table as u32, 1);
    }
}
