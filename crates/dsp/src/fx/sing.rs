//! Cantar una letra con la voz de una persona, a partir de frases que leyó. Se calcula una vez, fuera del audio: se buscan en
//! las grabaciones los trozos más largos que digan cada parte de la letra, se unen en mitad de cada fonema y se cantan con
//! PSOLA, periodo a periodo, alargando solo el centro de las vocales. Lo que no se alarga suena como se leyó.
//!
//! Aquí, la voz y qué trozos se eligen; cómo se cantan, en `sing/render.rs`; el tono de las grabaciones, en `sing/pitch.rs`.

mod pitch;
mod render;

use super::fourier::{Fourier, hann};
use pitch::{Mark, Pitch};

/// Los fonemas van en el orden de `PHONEMES` de `speech.ts`, y detrás los que solo tiene un banco (`SINGER_PHONEMES`).
const KINDS: usize = 45;
const SILENCE: u8 = 0;
/// La erre suave.
const TAP: u8 = 12;

const fn set(ids: &[u8]) -> u64 {
    let mut bits = 0;
    let mut i = 0;
    while i < ids.len() {
        bits |= 1 << ids[i];
        i += 1;
    }
    bits
}
const VOWELS: u64 = set(&[1, 2, 3, 4, 5, 29, 30, 31, 32, 33, 34, 35, 36, 37, 44]);
/// Las que se cierran y estallan: se unen en el cierre.
const STOPS: u64 = set(&[15, 16, 17, 18, 19, 20, 21]);
/// Sin voz: ruido, que no tiene periodo.
const NOISY: u64 = set(&[SILENCE, 15, 16, 17, 21, 22, 23, 24, 25, 26, 42, 43]);
/// Las que se cantan casi como una vocal: unir en ellas se nota más.
const SONOROUS: u64 = set(&[6, 7, 8, 9, 10, 11, 12, 13, 14, 38, 40]);
/// Las que se cierran sin dejar de sonar: b, d, g, y, la erre suave y las que se les parecen.
const SOFT: u64 = set(&[12, 14, 18, 19, 20, 28, 41]);
/// Las que silban o vibran se dejan más largas.
const LASTING: u64 = set(&[13, 21, 23, 24, 26]);
const fn has(set: u64, id: u8) -> bool {
    set >> id & 1 == 1
}

/// Lo que puede hacer de otro si el banco no lo tiene, del más parecido al menos.
const LIKE: [&[u8]; KINDS] = [
    &[], &[34, 35, 29], &[30, 32], &[32, 14], &[31, 33], &[33, 4], &[3, 14, 32], &[5, 33], &[9], &[40, 8],
    &[9], &[12], &[13, 19, 41], &[12, 38], &[6, 39], &[18], &[19], &[20], &[28, 15], &[41, 16],
    &[17], &[26, 39], &[28, 24], &[27, 24], &[23, 22], &[42, 17], &[39, 21, 23], &[23], &[18, 22], &[34, 2, 30, 1],
    &[2, 35], &[4, 1], &[3, 2], &[5, 4], &[29, 1], &[30, 1], &[3, 5], &[2, 29], &[12, 13], &[26, 14],
    &[9], &[19, 24], &[25], &[42], &[38, 29],
];

const BANDS: usize = 26;
const WINDOW: usize = 1024;

/// Un fonema de las grabaciones, y cómo suena en su mitad. Los tiempos, en muestras.
struct Phone {
    id: u8,
    /// Empieza una frase: con el de antes no se une.
    first: bool,
    start: f64,
    end: f64,
    tone: [f32; BANDS],
    db: f64,
    hz: f64,
    /// De 0 a 1, lo limpia que es la voz: una ronca no tiene un tono que mover.
    clean: f64,
    /// Lo fuerte que es su frase.
    level: f64,
    /// Lo que se aparta de cómo suena ese fonema por lo corriente: mal dicho, o mal apuntado. Lo normal es alrededor de 1.
    odd: f64,
}

/// Una sílaba de la letra: cuándo se canta y sus fonemas, de `phones`.
#[derive(Clone, Copy, Debug)]
pub struct Syllable {
    pub start: f64,
    pub end: f64,
    pub gain: f64,
    pub from: usize,
    pub to: usize,
}

/// Lo que se canta. `notes`, el tono desde cada segundo: una sílaba puede llevar varias.
pub struct Score {
    pub phones: Vec<u8>,
    pub syllables: Vec<Syllable>,
    pub notes: Vec<(f64, f64)>,
}

impl Score {
    pub const fn new() -> Self {
        Score { phones: Vec::new(), syllables: Vec::new(), notes: Vec::new() }
    }
}

/// Cómo se canta: el vibrato en semitonos, sus vueltas por segundo y lo que tarda en llegar.
#[derive(Clone, Copy, Debug)]
pub struct Style {
    pub vibrato: f64,
    pub rate: f64,
    pub delay: f64,
}

/// La voz de una persona: lo que leyó, y cada fonema en su sitio.
pub struct Bank {
    x: Vec<f32>,
    rate: f64,
    phones: Vec<Phone>,
    marks: Vec<Mark>,
    /// Dónde está cada fonema seguido de otro.
    pairs: Vec<Vec<u32>>,
    /// Lo que dura cada fonema, por lo corriente.
    usual: [f64; KINDS],
}

/// Candidatos con los que se queda cada par de fonemas.
const KEPT: usize = 160;

fn semitones(ratio: f64) -> f64 {
    12.0 * ratio.log2()
}
fn hertz(note: f64) -> f64 {
    440.0 * ((note - 69.0) / 12.0).exp2()
}
/// El valor que deja por debajo esa parte de la lista.
fn part_of(all: &mut [f64], part: f64) -> f64 {
    let at = ((all.len() - 1) as f64 * part) as usize;
    *all.select_nth_unstable_by(at, f64::total_cmp).1
}

/// Un trozo que puede servir para un par de fonemas, lo que se nota llegar hasta él y desde cuál se llega.
struct Step {
    at: u32,
    cost: f64,
    back: u32,
}

impl Bank {
    /// `phones`: su número, si empieza frase, y dónde empieza y acaba, en muestras.
    pub fn new(x: Vec<f32>, rate: f64, phones: &[(u8, bool, f64, f64)]) -> Self {
        let marks = Pitch::of(&x, rate).marks(&x, rate);
        let mut bank = Bank { x, rate, phones: Vec::new(), marks, pairs: vec![Vec::new(); KINDS * KINDS], usual: [0.07; KINDS] };
        let fourier = Fourier::new(WINDOW);
        let window = hann(WINDOW);
        let mel = |hz: f64| (1.0 + hz / 700.0).ln();
        let bands: Vec<usize> =
            (0..WINDOW / 2).map(|k| ((mel(k as f64 * rate / WINDOW as f64) / mel(11000.0) * BANDS as f64) as usize).min(BANDS - 1)).collect();
        bank.phones = phones.iter().filter(|p| (p.0 as usize) < KINDS && p.3 > p.2).map(|&(id, first, start, end)| {
            let from = ((start + end) / 2.0) as isize - WINDOW as isize / 2;
            let mut spectrum: Vec<(f64, f64)> = window.iter().enumerate().map(|(i, w)| (w * bank.read(from + i as isize), 0.0)).collect();
            let power = (0..WINDOW as isize).map(|i| bank.read(from + i).powi(2)).sum::<f64>() / WINDOW as f64;
            fourier.run(&mut spectrum, false);
            let mut sums = [(0.0, 0.0); BANDS];
            for (k, &b) in bands.iter().enumerate().skip(2) {
                sums[b].0 += spectrum[k].0.powi(2) + spectrum[k].1.powi(2);
                sums[b].1 += 1.0;
            }
            let raw = sums.map(|(sum, n): (f64, f64)| if n > 0.0 { 10.0 * (sum / n + 1e-7).log10() } else { 0.0 });
            let mean = raw.iter().sum::<f64>() / BANDS as f64;
            let (hz, clean) = bank.voice_of(start, end);
            Phone { id, first, start, end, tone: raw.map(|v| (v - mean) as f32), db: 10.0 * (power + 1e-9).log10(), hz, clean, level: 0.0, odd: 0.0 }
        }).collect();
        bank.settle();
        bank
    }

    /// Lo que depende de todos: los pares, lo que dura cada fonema y el nivel de cada frase.
    fn settle(&mut self) {
        let mut lengths: Vec<Vec<f64>> = vec![Vec::new(); KINDS];
        for (i, p) in self.phones.iter().enumerate() {
            lengths[p.id as usize].push((p.end - p.start) / self.rate);
            if let Some(next) = self.phones.get(i + 1).filter(|n| !n.first) {
                self.pairs[p.id as usize * KINDS + next.id as usize].push(i as u32);
            }
        }
        for (all, usual) in lengths.iter_mut().zip(&mut self.usual) {
            if !all.is_empty() {
                *usual = part_of(all, 0.5);
            }
        }
        self.weigh();
        let mut from = 0;
        while from < self.phones.len() {
            let to = (from + 1..self.phones.len()).find(|&i| self.phones[i].first).unwrap_or(self.phones.len());
            let mut loud: Vec<f64> = self.phones[from..to].iter().filter(|p| has(VOWELS, p.id)).map(|p| p.db).collect();
            let level = if loud.is_empty() { -20.0 } else { part_of(&mut loud, 0.6) };
            self.phones[from..to].iter_mut().for_each(|p| p.level = level);
            from = to;
        }
    }

    /// Cuánto se aparta cada uno de los de su clase, en cada banda y según lo que esa banda cambia de uno a otro. El modelo son
    /// los que se dijeron despacio: al leer deprisa, una «a» no llega a abrirse, y sostenida suena a otra vocal.
    fn weigh(&mut self) {
        for id in 1..KINDS as u8 {
            let mine: Vec<usize> = (0..self.phones.len()).filter(|&i| self.phones[i].id == id).collect();
            if mine.len() < 4 {
                continue;
            }
            let mut lengths: Vec<f64> = mine.iter().map(|&i| self.seconds(i)).collect();
            let slow = part_of(&mut lengths, 0.65);
            let clear: Vec<usize> = mine.iter().copied().filter(|&i| self.seconds(i) >= slow).collect();
            let tone: [(f64, f64); BANDS] = std::array::from_fn(|b| {
                let mut all: Vec<f64> = clear.iter().map(|&i| self.phones[i].tone[b] as f64).collect();
                let middle = part_of(&mut all, 0.5);
                all.iter_mut().for_each(|v| *v = (*v - middle).abs());
                (middle, (1.5 * part_of(&mut all, 0.5)).max(1.0))
            });
            for i in mine {
                let p = &mut self.phones[i];
                p.odd = (p.tone.iter().zip(&tone).map(|(v, (middle, wide))| ((*v as f64 - middle) / wide).powi(2)).sum::<f64>() / BANDS as f64).sqrt();
            }
        }
    }

    fn read(&self, i: isize) -> f64 {
        if i >= 0 && (i as usize) < self.x.len() { self.x[i as usize] as f64 } else { 0.0 }
    }
    fn seconds(&self, phone: usize) -> f64 {
        (self.phones[phone].end - self.phones[phone].start) / self.rate
    }

    /// El tono de un fonema y lo limpio que es, por los periodos de su centro.
    fn voice_of(&self, start: f64, end: f64) -> (f64, f64) {
        let edge = 0.2 * (end - start);
        let inside = &self.marks[self.mark_after(start + edge)..self.mark_after(end - edge)];
        if inside.len() < 3 {
            return (0.0, 0.0);
        }
        let mut periods: Vec<f64> = inside.iter().map(|m| m.period).collect();
        let jumps = periods.windows(2).filter(|p| (p[1] / p[0]).log2().abs() > 0.12).count() as f64;
        let rough = inside.iter().filter(|m| !m.voiced).count() as f64;
        (self.rate / part_of(&mut periods, 0.5), (1.0 - (rough + 0.5 * jumps) / inside.len() as f64).max(0.0))
    }

    fn mark_after(&self, at: f64) -> usize {
        self.marks.partition_point(|m| m.at < at)
    }

    /// Cuánto se nota unir esos dos en su mitad.
    fn seam(a: &Phone, b: &Phone) -> f64 {
        (a.tone.iter().zip(&b.tone).map(|(a, b)| ((a - b) as f64).powi(2)).sum::<f64>() / BANDS as f64).sqrt()
    }

    /// Lo mal que le va a esa parte de la letra ese fonema del banco.
    fn unfit(&self, id: u8, note: f64, length: f64, phone: usize) -> f64 {
        if id == SILENCE {
            return 0.0;
        }
        let (p, seconds) = (&self.phones[phone], self.seconds(phone));
        let odd = 5.0 * (p.odd - 0.9).max(0.0);
        if !has(VOWELS, id) {
            // Leídas deprisa, las suaves casi no se cierran, y despacio dejan de oírse.
            let open = if has(SOFT, id) { 0.5 * (p.db - p.level + 9.0).max(0.0) } else { 0.0 };
            return odd + open + 2.5 * (seconds / self.usual[p.id as usize]).log2().abs() + if seconds < 0.03 { 3.0 } else { 0.0 };
        }
        if p.hz < 60.0 {
            return 30.0;
        }
        // Una corta alargada suena quieta; una lejos de su tono, a otra persona; y una ronca se desafina.
        let short = ((0.6 * length).min(0.18) - seconds).max(0.0);
        odd + 0.4 * semitones(p.hz / hertz(note)).abs() + 200.0 * short + 10.0 * (0.93 - p.clean).max(0.0) + 0.4 * (-26.0 - p.db).max(0.0)
    }

    /// Los trozos que dicen un fonema y el siguiente. Si hay pocos, también los que se parecen.
    fn saying(&self, a: u8, b: u8) -> Vec<Step> {
        let mut found = Vec::new();
        let mut add = |x: u8, y: u8, cost: f64| found.extend(self.pairs[x as usize * KINDS + y as usize].iter().map(|&at| Step { at, cost, back: 0 }));
        add(a, b, 0.0);
        let enough = |n: usize| self.pairs[a as usize * KINDS + b as usize].len() >= n;
        if !enough(8) {
            LIKE[a as usize].iter().zip(0..).for_each(|(&x, k)| add(x, b, 7.0 + 2.0 * k as f64));
            LIKE[b as usize].iter().zip(0..).for_each(|(&y, k)| add(a, y, 7.0 + 2.0 * k as f64));
        }
        if !enough(1) {
            // Al menos una de las dos mitades, junto a algo de la misma clase.
            for x in 0..KINDS as u8 {
                if has(VOWELS, x) == has(VOWELS, a) {
                    add(x, b, 20.0);
                }
                if has(VOWELS, x) == has(VOWELS, b) {
                    add(a, x, 20.0);
                }
            }
        }
        if found.is_empty() {
            found.extend((0..self.phones.len() - 1).step_by(7).map(|at| Step { at: at as u32, cost: 60.0, back: 0 }));
        }
        found
    }

    /// Los trozos con los que se canta una frase: para cada fonema, el del que se llega y el del que se sale. Entre todos los
    /// caminos, el que menos se nota; seguir en la misma grabación no cuesta nada.
    fn choose(&self, ids: &[u8], notes: &[f64], lengths: &[f64]) -> Vec<(usize, usize)> {
        let mut steps: Vec<Vec<Step>> = Vec::with_capacity(ids.len());
        for i in 0..ids.len() - 1 {
            let mut found = self.saying(ids[i], ids[i + 1]);
            for s in &mut found {
                let at = s.at as usize;
                s.cost += 0.5 * (self.unfit(ids[i], notes[i], lengths[i], at) + self.unfit(ids[i + 1], notes[i + 1], lengths[i + 1], at + 1));
            }
            // Los mejores, y los que siguen a alguno de los de antes.
            let mut follows: Vec<u32> = steps.last().map_or(Vec::new(), |p| p.iter().map(|s| s.at + 1).collect());
            follows.sort_unstable();
            found.sort_by(|p, q| p.cost.total_cmp(&q.cost));
            let mut n = 0;
            found.retain(|s| {
                n += 1;
                n <= KEPT || follows.binary_search(&s.at).is_ok()
            });
            if let Some(before) = steps.last() {
                found.iter_mut().for_each(|s| self.reach(ids[i], before, s));
            }
            steps.push(found);
        }
        let last = &steps[steps.len() - 1];
        let mut at = (0..last.len()).min_by(|&p, &q| last[p].cost.total_cmp(&last[q].cost)).unwrap_or(0);
        let mut path = vec![0; steps.len()];
        for (step, place) in steps.iter().zip(&mut path).rev() {
            *place = step[at].at as usize;
            at = step[at].back as usize;
        }
        (0..ids.len()).map(|i| {
            let from = if i > 0 { path[i - 1] + 1 } else { path[0] };
            (from, if i < path.len() { path[i] } else { from })
        }).collect()
    }

    /// La mejor manera de llegar a ese trozo, unido al de antes en el fonema `id`.
    fn reach(&self, id: u8, before: &[Step], step: &mut Step) {
        let fixed = if has(VOWELS, id) { 5.0 } else if has(SONOROUS, id) { 6.0 } else { 3.5 };
        let next = &self.phones[step.at as usize];
        let (mut best, mut back) = (f64::MAX, 0);
        for (k, o) in before.iter().enumerate() {
            let mut cost = o.cost;
            if o.at + 1 != step.at {
                cost += fixed;
                // Medir la unión es lo caro: solo si aún puede ganar.
                if cost < best && id != SILENCE {
                    let last = &self.phones[o.at as usize + 1];
                    cost += 0.9 * Self::seam(last, next);
                    if has(VOWELS, id) && last.hz > 0.0 && next.hz > 0.0 {
                        cost += 4.0 * (last.hz / next.hz).log2().abs();
                    }
                }
            }
            if cost < best {
                (best, back) = (cost, k as u32);
            }
        }
        step.cost += best;
        step.back = back;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::PI;

    const SR: f64 = 32000.0;
    const A: u8 = 1;
    const M: u8 = 8;
    const S: u8 = 23;

    /// Una vocal de esas resonancias con esa nota: un golpe por periodo.
    fn vowel(seconds: f64, hz: f64, formants: [f64; 2]) -> Vec<f32> {
        let mut poles = formants.map(|f| (f, 0.0, 0.0));
        let mut phase = 0.0;
        (0..(seconds * SR) as usize).map(|_| {
            phase += hz / SR;
            let hit = if phase >= 1.0 { phase -= 1.0; 1.0 } else { 0.0 };
            poles.iter_mut().map(|(f, a, b)| {
                let r = (-PI * 90.0 / SR).exp();
                let v = hit + 2.0 * r * (2.0 * PI * *f / SR).cos() * *a - r * r * *b;
                *b = *a;
                *a = v;
                v * 0.05
            }).sum::<f64>() as f32
        }).collect()
    }
    fn hiss(seconds: f64) -> Vec<f32> {
        let mut seed = 1u32;
        (0..(seconds * SR) as usize).map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed as f64 / u32::MAX as f64 - 0.5) as f32 * 0.1
        }).collect()
    }
    /// Alguien que leyó «sama» un par de veces, a dos alturas.
    fn bank() -> Bank {
        let mut x: Vec<f32> = Vec::new();
        let mut phones = Vec::new();
        for hz in [110.0, 125.0] {
            for (i, (id, sound)) in [
                (SILENCE, vec![0.0; 6400]), (S, hiss(0.1)), (A, vowel(0.16, hz, [700.0, 1200.0])), (M, vowel(0.08, hz, [250.0, 1000.0])),
                (A, vowel(0.2, hz, [700.0, 1200.0])), (SILENCE, vec![0.0; 6400]),
            ].into_iter().enumerate() {
                let start = x.len() as f64;
                x.extend(sound);
                phones.push((id, i == 0, start, x.len() as f64));
            }
        }
        Bank::new(x, SR, &phones)
    }
    fn score(notes: &[(f64, f64)], syllables: &[(f64, f64, &[u8])]) -> Score {
        let mut out = Score { notes: notes.to_vec(), ..Score::new() };
        for &(start, end, ids) in syllables {
            let from = out.phones.len();
            out.phones.extend_from_slice(ids);
            out.syllables.push(Syllable { start, end, gain: 1.0, from, to: out.phones.len() });
        }
        out
    }
    fn sing(bank: &Bank, score: &Score, style: &Style) -> Vec<f32> {
        let mut out = bank.paper(score);
        let mut at = 0;
        while at < score.syllables.len() {
            at = bank.sing(score, style, at, &mut out);
        }
        out
    }
    const PLAIN: Style = Style { vibrato: 0.0, rate: 5.4, delay: 0.35 };

    fn heard(x: &[f32], at: f64) -> f64 {
        semitones(SR / Pitch::of(x, SR).at(at * SR) / 440.0) + 69.0
    }
    fn rms(x: &[f32], from: f64, to: f64) -> f64 {
        let x = &x[(from * SR) as usize..(to * SR) as usize];
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    #[test]
    fn encuentra_los_periodos_de_las_grabaciones() {
        let bank = bank();
        let vowels: Vec<&Phone> = bank.phones.iter().filter(|p| p.id == A).collect();
        for (p, hz) in vowels.iter().zip([110.0, 110.0, 125.0, 125.0]) {
            assert!((p.hz / hz - 1.0).abs() < 0.02, "{} {hz}", p.hz);
            assert!(p.clean > 0.9, "{}", p.clean);
        }
        // Una marca por periodo, ni dos ni media.
        let p = vowels[1];
        let n = bank.mark_after(p.end - 400.0) - bank.mark_after(p.start + 400.0);
        let due = (p.end - p.start - 800.0) / SR * 110.0;
        assert!((n as f64 - due).abs() <= 1.0, "{n} {due}");
    }

    #[test]
    fn canta_cada_silaba_en_su_nota_y_en_su_sitio() {
        let song = score(&[(0.5, 48.0), (1.0, 52.0)], &[(0.5, 1.0, &[S, A]), (1.0, 2.0, &[M, A])]);
        let x = sing(&bank(), &song, &PLAIN);
        for (at, note) in [(0.75, 48.0), (1.4, 52.0), (1.7, 52.0)] {
            assert!((heard(&x, at) - note).abs() < 0.4, "{at}: {}", heard(&x, at));
        }
        // La consonante se adelanta: la vocal cae en el tiempo. Antes de ella y después del final, nada.
        assert!(rms(&x, 0.0, 0.35) < 1e-4);
        assert!(rms(&x, 0.42, 0.48) > 1e-3);
        assert!(rms(&x, 0.52, 0.6) > 2.0 * rms(&x, 0.42, 0.48));
        assert!(rms(&x, 2.05, 2.25) < 1e-4);
    }

    #[test]
    fn una_nota_larga_se_sostiene_igual_de_fuerte_y_vibra_si_se_le_pide() {
        let song = score(&[(0.2, 47.0)], &[(0.2, 3.2, &[S, A])]);
        let bank = bank();
        let x = sing(&bank, &song, &PLAIN);
        let levels: Vec<f64> = (0..10).map(|i| rms(&x, 0.5 + 0.2 * i as f64, 0.7 + 0.2 * i as f64)).collect();
        let (low, high) = levels.iter().fold((f64::MAX, 0.0f64), |(a, b), v| (a.min(*v), b.max(*v)));
        assert!(high / low < 1.3, "{levels:?}");
        let wide = |x: &[f32]| {
            let all: Vec<f64> = (0..60).map(|i| heard(x, 1.5 + 0.02 * i as f64)).collect();
            all.iter().fold(f64::MIN, |m, v| m.max(*v)) - all.iter().fold(f64::MAX, |m, v| m.min(*v))
        };
        let moved = wide(&sing(&bank, &song, &Style { vibrato: 1.0, ..PLAIN }));
        assert!(wide(&x) < 0.6 && moved > 1.3, "{} {moved}", wide(&x));
    }

    #[test]
    fn varias_notas_en_una_silaba_no_la_repiten() {
        let song = score(&[(0.3, 45.0), (0.9, 49.0)], &[(0.3, 1.5, &[S, A])]);
        let x = sing(&bank(), &song, &PLAIN);
        assert!((heard(&x, 0.7) - 45.0).abs() < 0.4 && (heard(&x, 1.2) - 49.0).abs() < 0.4);
        // Al cambiar de nota sigue sonando la vocal.
        assert!(rms(&x, 0.86, 0.94) > 0.6 * rms(&x, 0.6, 0.8));
    }

    #[test]
    fn lo_que_no_esta_en_el_banco_se_dice_con_lo_mas_parecido() {
        // Ni «f» ni «o»: suena algo, en su nota, y no falla.
        let song = score(&[(0.3, 45.0)], &[(0.3, 1.0, &[22, 4])]);
        let x = sing(&bank(), &song, &PLAIN);
        assert!(rms(&x, 0.4, 0.8) > 1e-3 && (heard(&x, 0.6) - 45.0).abs() < 0.4);
        // Y sin letra, o con un banco vacío, silencio.
        assert!(sing(&bank(), &Score::new(), &PLAIN).iter().all(|v| *v == 0.0));
        assert!(sing(&Bank::new(vec![0.0; 100], SR, &[]), &song, &PLAIN).iter().all(|v| *v == 0.0));
    }

    #[test]
    fn respira_donde_hay_un_hueco() {
        let song = score(&[(0.3, 45.0), (1.5, 45.0)], &[(0.3, 0.8, &[S, A]), (1.5, 2.0, &[M, A])]);
        let x = sing(&bank(), &song, &PLAIN);
        assert!(rms(&x, 0.85, 1.35) < 1e-4);
    }
}
