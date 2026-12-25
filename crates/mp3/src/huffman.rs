//! Lo que ocupan los valores ya redondeados, y su escritura con los códigos de la norma.

use crate::analysis::GRANULE;
use crate::bits::Bits;
use crate::tables::{BOOKS, LINBITS, PAIRS, QUADS};

/// El valor más alto que se puede guardar.
pub const MOST: i32 = 8191 + 15;
const LANES: usize = 16;
/// Las bandas de un bloque corto, que es el que más tiene.
const MOST_BANDS: usize = 39;

/// Por el valor más alto de un tramo, los libros de `BOOKS` entre los que merece la pena elegir.
fn choices(top: i32) -> std::ops::Range<usize> {
    match top {
        0 => 0..0,
        1 => 0..1,
        2 => 1..3,
        3 => 3..5,
        4..=5 => 5..8,
        6..=7 => 8..11,
        8..=15 => 11..13,
        _ => 13..15,
    }
}

/// Cómo se reparten y con qué tablas se guardan las líneas de un bloque.
#[derive(Clone, Copy, Default, Debug)]
pub struct Plan {
    /// Parejas de valores grandes; detrás van grupos de cuatro de cero o uno, y el resto son ceros.
    pub pairs: usize,
    quads: usize,
    /// Dónde acaban los dos primeros tramos de los valores grandes.
    ends: [usize; 2],
    pub tables: [usize; 3],
    /// Bandas del primer tramo y del segundo, menos una.
    pub counts: [u32; 2],
    pub quad_table: usize,
    pub bits: usize,
}

pub struct Huffman {
    /// Lo que ocupa cada pareja en cada libro.
    lens: Box<[[u16; LANES]; 256]>,
}

impl Huffman {
    pub fn new() -> Self {
        let mut lens = Box::new([[0; LANES]; 256]);
        for (book, (side, codes)) in PAIRS.iter().enumerate() {
            for (i, code) in codes.iter().enumerate() {
                lens[i / side * 16 + i % side][book] = (code >> 20) as u16;
            }
        }
        Self { lens }
    }

    /// El reparto que menos ocupa. `edges` son los bordes de las bandas; con `fixed`, los tramos son los de los bloques
    /// que no son largos del todo: hasta la línea 36 y el resto.
    pub fn plan(&self, x: &[i32; GRANULE], edges: &[usize], fixed: bool) -> Plan {
        let end = x.iter().rposition(|v| *v != 0).map_or(0, |i| (i + 2) & !1);
        let mut big = end;
        while big >= 4 && x[big - 4..big].iter().all(|v| v.abs() <= 1) {
            big -= 4;
        }
        let quads = (end - big) / 4;
        let mut both = [0usize; 2];
        for q in x[big..end].chunks_exact(4) {
            let at = q.iter().fold(0, |n, v| n << 1 | usize::from(*v != 0));
            for (sum, book) in both.iter_mut().zip(&QUADS) {
                *sum += (book[at] >> 20) as usize + at.count_ones() as usize;
            }
        }
        let quad_table = usize::from(both[1] < both[0]);
        let mut plan = Plan { pairs: big / 2, quads, quad_table, bits: both[quad_table], ..Plan::default() };
        if big == 0 {
            return plan;
        }

        // Por banda, lo que ocuparía en cada libro, contado desde el principio.
        let bands = edges.iter().skip(1).position(|e| *e >= big).unwrap() + 1;
        let mut sums = [[0; LANES]; MOST_BANDS + 1];
        let mut most = [0; MOST_BANDS];
        let mut far = [0; MOST_BANDS + 1];
        let mut stops = [0; MOST_BANDS + 1];
        for (n, band) in edges.windows(2).take(bands).enumerate() {
            let stop = band[1].min(big);
            let (mut sum, mut top, mut over, mut signs) = ([0u16; LANES], 0, 0, 0);
            for v in &x[band[0]..stop] {
                top = top.max(v.abs());
                over += u32::from(v.abs() > 14);
                signs += u32::from(*v != 0);
            }
            for pair in x[band[0]..stop].chunks_exact(2) {
                let at = (pair[0].abs().min(15) * 16 + pair[1].abs().min(15)) as usize;
                for (s, l) in sum.iter_mut().zip(&self.lens[at & 255]) {
                    *s += l;
                }
            }
            sums[n + 1] = core::array::from_fn(|i| sums[n][i] + sum[i] as u32 + signs);
            far[n + 1] = far[n] + over;
            most[n] = top;
            stops[n + 1] = stop;
        }
        let region = |from: usize, to: usize| -> (u32, usize) {
            let top = most[from..to].iter().copied().max().unwrap_or(0);
            let mut best = (u32::MAX, 0);
            for i in choices(top) {
                let mut table = BOOKS[i];
                let mut bits = sums[to][i] - sums[from][i];
                if top > 15 {
                    while top - 15 >= 1 << LINBITS[table] {
                        table += 1;
                    }
                    bits += (far[to] - far[from]) * LINBITS[table];
                }
                if bits < best.0 {
                    best = (bits, table);
                }
            }
            if top == 0 { (0, 0) } else { best }
        };
        if fixed {
            let first = stops.iter().position(|s| *s >= 36.min(big)).unwrap();
            let (a, b) = (region(0, first), region(first, bands));
            plan.ends = [stops[first], big];
            plan.tables = [a.1, b.1, 0];
            plan.bits += (a.0 + b.0) as usize;
            return plan;
        }
        let mut rest = [(0, 0); MOST_BANDS + 1];
        for (from, rest) in rest[..bands].iter_mut().enumerate() {
            *rest = region(from, bands);
        }
        let mut best = u32::MAX;
        for one in 1..=16.min(bands) {
            let a = region(0, one);
            for two in 1..=8 {
                let to = (one + two).min(bands);
                let b = region(one, to);
                let bits = a.0 + b.0 + rest[to].0;
                if bits < best {
                    best = bits;
                    plan.ends = [stops[one], stops[to]];
                    plan.tables = [a.1, b.1, rest[to].1];
                    plan.counts = [one as u32 - 1, two as u32 - 1];
                }
                if to == bands {
                    break;
                }
            }
        }
        plan.bits += best as usize;
        plan
    }

    pub fn write(&self, x: &[i32; GRANULE], plan: &Plan, out: &mut Bits) {
        let big = plan.pairs * 2;
        for (i, pair) in x[..big].chunks_exact(2).enumerate() {
            let table = plan.tables[plan.ends.iter().filter(|e| i * 2 >= **e).count()];
            if table == 0 {
                continue;
            }
            let book = BOOKS.iter().rposition(|b| *b <= table).unwrap();
            let (side, codes) = PAIRS[book];
            let (a, b) = (pair[0].unsigned_abs(), pair[1].unsigned_abs());
            let code = codes[a.min(15) as usize * side + b.min(15) as usize];
            out.put(code & 0xfffff, code >> 20);
            for (value, v) in [(a, pair[0]), (b, pair[1])] {
                if value > 14 && LINBITS[table] > 0 {
                    out.put(value - 15, LINBITS[table]);
                }
                if v != 0 {
                    out.put(u32::from(v < 0), 1);
                }
            }
        }
        for q in x[big..big + plan.quads * 4].chunks_exact(4) {
            let at = q.iter().fold(0, |n, v| n << 1 | usize::from(*v != 0));
            let code = QUADS[plan.quad_table][at];
            out.put(code & 0xfffff, code >> 20);
            for v in q.iter().filter(|v| **v != 0) {
                out.put(u32::from(*v < 0), 1);
            }
        }
    }
}
