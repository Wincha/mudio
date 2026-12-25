//! Separar una canción ya mezclada en voz, batería, bajo y lo demás, sin nada entrenado: por cómo es cada cosa en el
//! espectro. Un golpe dura poco y lo ocupa entero; una nota es estrecha y dura; la voz es la melodía que más se oye en el
//! centro y su tono nunca está quieto. Se calcula una vez, fuera del audio y a trozos (`step`). Lo que no es de nadie va a
//! lo demás, así que las pistas juntas vuelven a dar lo de antes.
//!
//! Los números salen de medir con mezclas de las que se tenían las pistas sueltas.

use super::fourier::{Fourier, hann};
use std::collections::VecDeque;

type Bin = (f64, f64);
type Sides = Vec<Vec<f32>>;

/// En el orden de `STEMS` de `core/separate.ts`.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Stem {
    Voice,
    Drums,
    Bass,
    Other,
}

/// Trozos que se calculan en cada `step`.
const BATCH: usize = 64;
/// Lo que se mira alrededor de un punto para saber si es de una nota (en el tiempo) o de un golpe (en el espectro).
const AROUND: usize = 8;
/// Lo mismo en los graves, donde un bombo también es estrecho: lo que sobra de lo que ya sonaba.
const AROUND_LOW: usize = 22;
/// Segundos que tarda en olvidarse el último golpe: sin ninguno cerca, un grave corto es del bajo.
const FORGET: f64 = 0.77;
/// Dónde deja de ser bajo lo que suena.
const BASS: (f64, f64) = (120.0, 250.0);

/// De dónde a dónde puede cantar una voz, y en cuántas partes va cada octava.
const SUNG: (f64, f64) = (80.0, 1000.0);
const PARTS: f64 = 60.0;
const HARMONICS: usize = 12;
/// Hasta dónde se buscan sus armónicos, y hasta dónde se cogen.
const HEARD: f64 = 5000.0;
const TOP: f64 = 9000.0;
/// Centésimas que se mueve el tono de un trozo al siguiente en una voz. Menos es una máquina.
const MOVES: f64 = 0.8;

/// De 0 a 1 entre dos frecuencias.
fn ramp(hz: f64, (from, to): (f64, f64)) -> f64 {
    let t = ((hz.max(1.0) / from).ln() / (to / from).ln()).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Lo iguales que son los dos lados: 1, en el centro.
fn centre(l: Bin, r: Bin) -> f64 {
    let both = l.0 * l.0 + l.1 * l.1 + r.0 * r.0 + r.1 * r.1;
    if both < 1e-18 { 1.0 } else { (2.0 * (l.0 * r.0 + l.1 * r.1) / both).max(0.0) }
}

fn quantile(x: &mut [f32], q: f64) -> f32 {
    let at = ((x.len() as f64 * q) as usize).min(x.len() - 1);
    *x.select_nth_unstable_by(at, |a, b| a.total_cmp(b)).1
}

/// Un trozo de los dos lados a la vez: la transformada de `izquierdo + i·derecho`, y lo que suena en cada punto.
struct Slice {
    both: Vec<Bin>,
    size: Vec<f32>,
}

impl Slice {
    fn sides(&self, k: usize) -> (Bin, Bin) {
        let n = self.both.len();
        let (a, b) = (self.both[k], self.both[(n - k) % n]);
        (((a.0 + b.0) / 2.0, (a.1 - b.1) / 2.0), ((a.1 + b.1) / 2.0, (b.0 - a.0) / 2.0))
    }
}

/// Va por la canción en trozos de `n`, cada uno a un cuarto del anterior.
struct Stft {
    n: usize,
    hop: usize,
    /// Hercios de un punto al siguiente.
    hz: f64,
    fourier: Fourier<f64>,
    window: Vec<f64>,
}

impl Stft {
    fn new(n: usize, rate: f64) -> Self {
        Stft { n, hop: n / 4, hz: rate / n as f64, fourier: Fourier::new(n), window: hann(n) }
    }
    fn slices(&self, frames: usize) -> usize {
        frames / self.hop + 4
    }
    /// Primera muestra del trozo. Los primeros empiezan antes que la canción.
    fn from(&self, t: usize) -> isize {
        ((t + 1) * self.hop) as isize - self.n as isize
    }
    fn read(&self, x: &Sides, t: usize) -> Slice {
        let (l, r) = (&x[0], &x[x.len() - 1]);
        let from = self.from(t);
        let mut both: Vec<Bin> = self.window.iter().enumerate().map(|(i, w)| {
            let k = from + i as isize;
            if k >= 0 && (k as usize) < l.len() { (l[k as usize] as f64 * w, r[k as usize] as f64 * w) } else { (0.0, 0.0) }
        }).collect();
        self.fourier.run(&mut both, false);
        let mut slice = Slice { both, size: Vec::new() };
        slice.size = (0..=self.n / 2).map(|k| {
            let (l, r) = slice.sides(k);
            ((l.0 * l.0 + l.1 * l.1 + r.0 * r.0 + r.1 * r.1) / 2.0).sqrt() as f32
        }).collect();
        slice
    }
    /// Suma a `to` la parte del trozo que dice `mask`.
    fn write(&self, slice: &Slice, mask: &[f64], t: usize, to: &mut Sides) {
        let n = self.n;
        let mut both: Vec<Bin> = slice.both.iter().enumerate().map(|(k, x)| {
            let gain = mask[k.min(n - k)];
            (x.0 * gain, x.1 * gain)
        }).collect();
        self.fourier.run(&mut both, true);
        let from = self.from(t);
        for (i, (x, w)) in both.iter().zip(&self.window).enumerate() {
            let k = from + i as isize;
            if k >= 0 && (k as usize) < to[0].len() {
                // Con cuatro trozos encima, las ventanas al cuadrado suman 1,5.
                let w = w / (n as f64 * 1.5);
                to[0][k as usize] += (x.0 * w) as f32;
                if let Some(right) = to.get_mut(1) {
                    right[k as usize] += (x.1 * w) as f32;
                }
            }
        }
    }
}

/// La batería: lo que en el espectro es más ancho que largo y, en los graves, lo que sobresale de lo que ya sonaba.
struct Drums {
    stft: Stft,
    near: VecDeque<Slice>,
    /// El primero de `near`.
    first: usize,
    hit: f64,
}

impl Drums {
    fn slice(&mut self, x: &Sides, t: usize, to: &mut Sides) {
        let all = self.stft.slices(x[0].len());
        while self.first + self.near.len() < (t + AROUND_LOW + 1).min(all) {
            self.near.push_back(self.stft.read(x, self.first + self.near.len()));
        }
        while self.first + AROUND_LOW < t {
            self.near.pop_front();
            self.first += 1;
        }
        let (near, at) = (&self.near, t - self.first);
        let now = &near[at].size;
        let bins = now.len();
        let hz = self.stft.hz;
        let mut some = Vec::with_capacity(AROUND_LOW * 2 + 1);
        let mut around = |k: usize, by: usize, q: f64| {
            some.clear();
            some.extend(near.range(at.saturating_sub(by)..(at + by + 1).min(near.len())).map(|s| s.size[k]));
            quantile(&mut some, q) as f64
        };
        let mut wide = Vec::with_capacity(AROUND * 2 + 1);
        let notes: Vec<f64> = (0..bins).map(|k| around(k, AROUND, 0.5)).collect();
        let hits: Vec<f64> = (0..bins).map(|k| {
            wide.clear();
            wide.extend_from_slice(&now[k.saturating_sub(AROUND)..(k + AROUND + 1).min(bins)]);
            quantile(&mut wide, 0.5) as f64
        }).collect();

        // Un golpe se nota en los medios: crece de repente, y a lo ancho.
        let (mut grown, mut total) = (0.0, 1e-12);
        for k in (200.0 / hz) as usize..((6000.0 / hz) as usize).min(bins) {
            let was = if at > 1 { near[at - 2].size[k] } else { 0.0 };
            if hits[k] > notes[k] {
                grown += (now[k] - was).max(0.0) as f64;
            }
            total += now[k] as f64;
        }
        let strong = ((grown / total - 0.05) * 5.0).clamp(0.0, 1.0);
        self.hit = strong.max(self.hit * (-(self.stft.hop as f64) / (hz * self.stft.n as f64) / FORGET).exp());

        let mask: Vec<f64> = (0..bins).map(|k| {
            let high = ramp(k as f64 * hz, (150.0, 400.0));
            let (long, tall) = (notes[k] * notes[k], (hits[k] * 0.7).powi(2));
            let mut mask = high * tall / (long + tall + 1e-30);
            if high < 1.0 && now[k] > 0.0 {
                let still = around(k, AROUND_LOW, 0.6) / now[k] as f64;
                mask += (1.0 - high) * self.hit * (1.0 - still * still).max(0.0);
            }
            mask
        }).collect();
        self.stft.write(&near[at], &mask, t, to);
    }
}

/// Lo que se apunta de cada trozo para encontrar la melodía.
#[derive(Default)]
struct Melody {
    /// Por trozo, lo que suena en el centro hasta `HEARD`, con los graves rebajados.
    heard: Vec<Vec<f32>>,
    /// Por trozo, cuánto suena cada nota posible con sus armónicos.
    strength: Vec<Vec<f32>>,
}

impl Melody {
    fn notes() -> usize {
        ((SUNG.1 / SUNG.0).log2() * PARTS) as usize
    }
    fn hz(note: usize) -> f64 {
        SUNG.0 * (note as f64 / PARTS).exp2()
    }

    fn listen(&mut self, slice: &Slice, hz: f64) {
        let bins = ((HEARD / hz) as usize + 3).min(slice.size.len());
        let heard: Vec<f32> = (0..bins).map(|k| {
            let (l, r) = slice.sides(k);
            let at = k as f64 * hz;
            (slice.size[k] as f64 * centre(l, r) * at / (at + 1200.0)) as f32
        }).collect();
        // Los picos cuentan más que sus lados.
        let peaks: Vec<f64> = (0..bins).map(|k| {
            if k < 2 || k + 2 >= bins {
                return 0.0;
            }
            let peak = heard[k] >= heard[k - 1] && heard[k] >= heard[k + 1];
            heard[k] as f64 * if peak { 1.0 } else { 0.8 }
        }).collect();
        let strength = (0..Self::notes()).map(|note| {
            let step = Self::hz(note) / hz;
            let (mut sum, mut weight) = (0.0, 1.0);
            for h in 1..=HARMONICS {
                let at = step * h as f64;
                let k = at as usize;
                if k + 1 >= bins {
                    break;
                }
                let part = at - k as f64;
                // Si entre un armónico y otro suena lo mismo, no es esa nota: es una más aguda, o ruido.
                let between = peaks[(at - step / 2.0) as usize];
                sum += weight * (peaks[k] * (1.0 - part) + peaks[k + 1] * part - 0.5 * between);
                weight *= 0.8;
            }
            sum.max(0.0) as f32
        }).collect();
        self.heard.push(heard);
        self.strength.push(strength);
    }

    /// La nota de cada trozo, en hercios, o cero donde no canta nadie. `every`, segundos de un trozo al siguiente.
    fn line(&self, hz: f64, every: f64) -> Vec<f64> {
        let notes = Self::notes();
        let slices = self.strength.len();
        let usual = self.strength.iter().map(|s| s.iter().fold(0.0f32, |a, b| a.max(*b)) as f64).sum::<f64>() / slices as f64;
        if usual < 1e-9 {
            return vec![0.0; slices];
        }
        // El camino que más suena: seguir cerca no cuesta casi nada; saltar, sí.
        let reach = (PARTS * every * 8.0).ceil() as usize + 2;
        let mut best = vec![0.0f64; notes];
        let mut came: Vec<Vec<u16>> = Vec::with_capacity(slices);
        for strength in &self.strength {
            let (leap, most) = best.iter().enumerate().fold((0, f64::MIN), |m, (i, v)| if *v > m.1 { (i, *v) } else { m });
            let mut from = vec![0u16; notes];
            let next = (0..notes).map(|note| {
                let mut top = (most - usual * 1.5, leap);
                for (was, v) in best.iter().enumerate().take((note + reach + 1).min(notes)).skip(note.saturating_sub(reach)) {
                    let v = v - usual * 0.02 * note.abs_diff(was) as f64;
                    if v > top.0 {
                        top = (v, was);
                    }
                }
                from[note] = top.1 as u16;
                top.0 + strength[note] as f64
            }).collect();
            best = next;
            came.push(from);
        }
        let mut note = (0..notes).max_by(|&a, &b| best[a].total_cmp(&best[b])).unwrap_or(0);
        let mut line = vec![0.0; slices];
        for t in (0..slices).rev() {
            if self.strength[t][note] as f64 > usual * 0.4 {
                line[t] = Self::hz(note);
            }
            note = came[t][note] as usize;
        }
        self.keep_sung(&mut line, hz, every);
        line
    }

    /// Calla las frases en las que el tono no se mueve nada: son de un instrumento.
    fn keep_sung(&self, line: &mut [f64], hz: f64, every: f64) {
        let mut parts = Vec::new();
        let mut start = 0;
        for t in 1..=line.len() {
            let (was, now) = (line[t - 1], line.get(t).copied().unwrap_or(0.0));
            if now > 0.0 && was > 0.0 && (now / was).log2().abs() <= 0.06 {
                continue;
            }
            if was > 0.0 {
                let fine: Vec<f64> = (start..t).map(|t| finer(&self.heard[t], hz, line[t])).collect();
                parts.push((start, t, movement(&fine)));
            }
            start = t;
        }
        // Con las de alrededor, que una nota suelta puede salir recta.
        let near = 2.0 / every;
        for &(a, b, _) in &parts {
            let (mut sum, mut weight) = (0.0, 0.0);
            for &(c, d, moves) in &parts {
                let gap = (c as f64 - b as f64).max(a as f64 - d as f64).max(0.0);
                if let (Some(moves), true) = (moves, gap < near) {
                    let w = (d - c) as f64 * (1.0 - gap / near);
                    sum += w * moves.min(12.0);
                    weight += w;
                }
            }
            if sum <= weight * MOVES {
                line[a..b].fill(0.0);
            }
        }
    }
}

/// El tono de verdad, por dónde caen sus armónicos.
fn finer(heard: &[f32], hz: f64, note: f64) -> f64 {
    let (mut sum, mut weight) = (0.0, 0.0);
    for h in 1..=10 {
        let at = note * h as f64 / hz;
        let (middle, reach) = (at.round() as usize, ((at * 0.02).ceil() as usize).max(1));
        if middle + reach + 2 >= heard.len() || middle < reach + 2 {
            break;
        }
        let k = (middle - reach..=middle + reach).max_by(|&a, &b| heard[a].total_cmp(&heard[b])).unwrap_or(middle);
        if heard[k] <= heard[k - 1] || heard[k] < heard[k + 1] {
            continue;
        }
        let [a, b, c] = [heard[k - 1], heard[k], heard[k + 1]].map(|v| (v as f64 + 1e-12).ln());
        let w = heard[k] as f64 * h as f64;
        sum += w * (k as f64 + 0.5 * (a - c) / (a - 2.0 * b + c)) * hz / h as f64;
        weight += w;
    }
    if weight > 0.0 { sum / weight } else { note }
}

/// Lo que cambia el tono de un trozo al siguiente, en centésimas: lo normal en la nota, sin sus extremos.
fn movement(line: &[f64]) -> Option<f64> {
    if line.len() < 5 {
        return None;
    }
    let cents: Vec<f64> = line[1..line.len() - 1].iter().map(|hz| 1200.0 * hz.log2()).collect();
    let mut by: Vec<f64> = cents.windows(3).map(|w| (w[2] - w[0]).abs() / 2.0).collect();
    by.sort_by(f64::total_cmp);
    Some(by[by.len() / 2])
}

enum Work {
    Drums(Drums),
    Listen(Melody),
    Split(Vec<f64>),
    Done,
}

pub struct Separator {
    /// Voz, batería, bajo y lo demás. Lo último empieza siendo todo.
    stems: [Sides; 4],
    wanted: usize,
    rate: f64,
    long: Stft,
    work: Work,
    at: usize,
}

impl Separator {
    /// `wanted`, un bit por `Stem`: lo que no se pide se queda en lo demás.
    pub fn new(ch: Sides, rate: f64, wanted: usize) -> Self {
        let silence = || vec![vec![0.0f32; ch[0].len()]; ch.len()];
        let stems = [silence(), silence(), silence(), Vec::new()];
        // Lo que dura un trozo, igual a cualquier frecuencia.
        let size = |n: f64| (n * (rate / 48000.0).log2().round().exp2()) as usize;
        let short = Stft::new(size(2048.0).max(256), rate);
        let work = Work::Drums(Drums { stft: short, near: VecDeque::new(), first: 0, hit: 0.0 });
        let mut s = Separator { stems, wanted, rate, long: Stft::new(size(4096.0).max(512), rate), work, at: 0 };
        s.stems[Stem::Other as usize] = ch;
        s
    }

    pub fn stem(&self, stem: usize) -> &Sides {
        &self.stems[stem]
    }

    /// Un trozo más. Devuelve lo que se lleva hecho, de 0 a 1.
    pub fn step(&mut self) -> f64 {
        let frames = self.stems[Stem::Other as usize][0].len();
        let [voice, drums, bass, other] = &mut self.stems;
        let slices = match &self.work {
            Work::Drums(d) => d.stft.slices(frames),
            Work::Done => return 1.0,
            _ => self.long.slices(frames),
        };
        let to = (self.at + BATCH).min(slices);
        match &mut self.work {
            Work::Drums(d) => (self.at..to).for_each(|t| d.slice(other, t, drums)),
            Work::Listen(melody) => (self.at..to).for_each(|t| melody.listen(&self.long.read(other, t), self.long.hz)),
            Work::Split(line) => (self.at..to).for_each(|t| {
                let slice = self.long.read(other, t);
                let (sung, low) = split(&slice, self.long.hz, line[t]);
                self.long.write(&slice, &sung, t, voice);
                self.long.write(&slice, &low, t, bass);
            }),
            Work::Done => {}
        }
        self.at = to;
        let part = to as f64 / slices as f64;
        let done = match self.work {
            Work::Drums(_) => 0.55 * part,
            Work::Listen(_) => 0.55 + 0.15 * part,
            _ => 0.7 + 0.29 * part,
        };
        if to == slices {
            self.next();
        }
        if matches!(self.work, Work::Done) { 1.0 } else { done }
    }

    fn next(&mut self) {
        self.at = 0;
        let [voice, drums, bass, other] = &mut self.stems;
        self.work = match std::mem::replace(&mut self.work, Work::Done) {
            Work::Drums(_) => {
                add(other, drums, -1.0);
                Work::Listen(Melody::default())
            }
            Work::Listen(melody) => Work::Split(melody.line(self.long.hz, self.long.hop as f64 / self.rate)),
            _ => {
                add(other, voice, -1.0);
                add(other, bass, -1.0);
                for (stem, x) in [(Stem::Voice, voice), (Stem::Drums, drums), (Stem::Bass, bass)] {
                    if self.wanted & (1 << stem as usize) == 0 {
                        add(other, x, 1.0);
                    }
                }
                Work::Done
            }
        };
    }
}

fn add(to: &mut Sides, x: &Sides, gain: f32) {
    for (to, x) in to.iter_mut().zip(x) {
        to.iter_mut().zip(x).for_each(|(to, x)| *to += x * gain);
    }
}

/// Lo de la voz, que son los armónicos de su nota en el centro, y lo del bajo.
fn split(slice: &Slice, hz: f64, note: f64) -> (Vec<f64>, Vec<f64>) {
    (0..slice.size.len()).map(|k| {
        let at = k as f64 * hz;
        let mut sung = 0.0;
        if note > 0.0 && at > note * 0.6 && at < TOP {
            let off = at - (at / note).round().max(1.0) * note;
            let (l, r) = slice.sides(k);
            sung = (-(off / (25.0 + at * 0.004)).powi(2)).exp() * centre(l, r).powf(1.5);
        }
        (sung, (1.0 - sung) * (1.0 - ramp(at, BASS)))
    }).unzip()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const SR: f64 = 44100.0;
    const ALL: usize = 0b1111;

    fn run(ch: Sides, rate: f64, wanted: usize) -> Separator {
        let mut s = Separator::new(ch, rate, wanted);
        let mut last = 0.0;
        loop {
            let done = s.step();
            assert!(done >= last && done <= 1.0);
            last = done;
            if done == 1.0 {
                return s;
            }
        }
    }
    fn make(seconds: f64, f: impl Fn(f64) -> f64) -> Vec<f32> {
        (0..(seconds * SR) as usize).map(|i| f(i as f64 / SR) as f32).collect()
    }
    /// Una voz: armónicos y vibrato, en frases de segundo y medio con medio de silencio.
    fn voice() -> Vec<f32> {
        make(6.0, |t| {
            let on = (t % 2.0 / 0.03).min((1.5 - t % 2.0) / 0.03).clamp(0.0, 1.0);
            let phase = TAU * (330.0 * t + 0.22 * (TAU * 5.5 * t).sin());
            on * (1..12).map(|h| (phase * h as f64).sin() * 0.2 / h as f64).sum::<f64>()
        })
    }
    /// Golpes de ruido cada medio segundo.
    fn drums() -> Vec<f32> {
        let mut seed = 1u32;
        let noise: Vec<f64> = (0..(6.0 * SR) as usize).map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed as f64 / u32::MAX as f64 * 2.0 - 1.0
        }).collect();
        make(6.0, |t| (-(t % 0.5) * 60.0).exp() * noise[(t * SR) as usize % noise.len()] * 0.5)
    }
    fn bass() -> Vec<f32> {
        make(6.0, |t| 0.25 * (TAU * 65.4 * t).sin())
    }
    /// Un acorde quieto, distinto en cada lado.
    fn keys(side: f64) -> Vec<f32> {
        make(6.0, |t| [523.25, 659.26, 784.0].iter().map(|hz| 0.04 * (TAU * hz * t + side * hz).sin()).sum())
    }
    fn mix(all: &[Vec<f32>]) -> Vec<f32> {
        (0..all[0].len()).map(|i| all.iter().map(|x| x[i]).sum()).collect()
    }
    /// Cuánto se parece a lo que era, en decibelios.
    fn like(real: &[f32], got: &[f32]) -> f64 {
        let power = |x: &mut dyn Iterator<Item = f64>| x.map(|v| v * v).sum::<f64>();
        10.0 * (power(&mut real.iter().map(|v| *v as f64)) / power(&mut real.iter().zip(got).map(|(a, b)| (a - b) as f64))).log10()
    }

    #[test]
    fn cada_cosa_acaba_en_su_pista() {
        let parts = [[voice(), voice()], [drums(), drums()], [bass(), bass()], [keys(0.0), keys(1.0)]];
        let sides: Sides = (0..2).map(|c| mix(&parts.each_ref().map(|p| p[c].clone()))).collect();
        let s = run(sides.clone(), SR, ALL);
        for (i, (part, least)) in parts.iter().zip([10.0, 5.0, 10.0, 4.0]).enumerate() {
            let (before, after) = (like(&part[0], &sides[0]), like(&part[0], &s.stem(i)[0]));
            assert!(after > least && after > before + 4.0, "{i}: de {before:.1} a {after:.1}");
        }
    }

    #[test]
    fn juntas_vuelven_a_dar_lo_mismo_y_lo_que_no_se_pide_se_queda_en_lo_demas() {
        let x = mix(&[voice(), drums(), bass(), keys(0.0)]);
        for wanted in [ALL, 0b1001, 0b1010, 0b1100] {
            // Con un solo lado también.
            let s = run(vec![x.clone()], SR, wanted);
            let kept: Vec<Vec<f32>> = (0..4).filter(|i| wanted & (1 << i) != 0).map(|i| s.stem(i)[0].clone()).collect();
            assert_eq!(kept[0].len(), x.len());
            assert!(mix(&kept).iter().zip(&x).all(|(a, b)| (a - b).abs() < 1e-5), "{wanted:b}");
        }
    }

    #[test]
    fn lo_que_no_se_mueve_no_es_una_voz() {
        let flat = make(4.0, |t| (1..12).map(|h| (TAU * 330.0 * t * h as f64).sin() * 0.2 / h as f64).sum());
        let s = run(vec![flat.clone()], SR, ALL);
        assert!(s.stem(Stem::Voice as usize)[0].iter().all(|v| *v == 0.0));
        assert!(like(&flat, &s.stem(Stem::Other as usize)[0]) > 10.0);
    }

    #[test]
    fn a_otra_frecuencia_en_silencio_y_muy_corto_no_se_rompe() {
        for (frames, rate) in [(0, 44100.0), (1, 44100.0), (300, 48000.0), (9000, 8000.0), (30000, 96000.0)] {
            let quiet = run(vec![vec![0.0; frames]; 2], rate, ALL);
            let loud = run(vec![vec![0.9; frames]; 2], rate, ALL);
            for i in 0..4 {
                assert!(quiet.stem(i).iter().flatten().all(|v| *v == 0.0));
                assert!(loud.stem(i).iter().flatten().all(|v| v.is_finite() && v.abs() < 3.0), "{frames} {rate} {i}");
                assert_eq!(loud.stem(i)[1].len(), frames);
            }
        }
    }
}
