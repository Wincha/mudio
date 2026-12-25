//! Cantar los trozos elegidos: cuándo va cada fonema, su tono y pegar los periodos uno a uno.

use std::f64::consts::PI;

use super::{Bank, LASTING, NOISY, SILENCE, SONOROUS, STOPS, TAP, Score, Style, VOWELS, has, hertz};
use crate::math::from_db;

/// Un fonema de lo que se canta: el del banco del que se llega y el del que se sale, que son el mismo si no hay unión.
struct Part {
    id: u8,
    syllable: usize,
    from: usize,
    to: usize,
    start: f64,
    length: f64,
    /// Lo que duraba al leerlo.
    read: f64,
}

/// Separación entre sílabas a partir de la cual se respira: es otra frase.
const BREATH: f64 = 0.12;

/// Un trozo que se pega: de dónde sale, lo que sube y baja a cada lado, y si va del revés.
struct Grain {
    from: f64,
    left: f64,
    right: f64,
    gain: f64,
    flip: bool,
}

impl Bank {
    /// Lo que ocupa la canción, en silencio y a la frecuencia del banco, desde el segundo 0.
    pub fn paper(&self, score: &Score) -> Vec<f32> {
        let end = score.syllables.iter().fold(0.0, |m: f64, s| m.max(s.end)) + 0.3;
        vec![0.0; (end * self.rate) as usize]
    }

    /// Canta encima la frase que empieza en la sílaba `from`. Devuelve dónde empieza la siguiente.
    pub fn sing(&self, score: &Score, style: &Style, from: usize, out: &mut [f32]) -> usize {
        let all = &score.syllables;
        if self.phones.len() < 2 || self.marks.len() < 4 || score.notes.is_empty() {
            return all.len();
        }
        let next = (from + 1..all.len()).find(|&i| all[i].start - all[i - 1].end > BREATH).unwrap_or(all.len());
        let parts = self.lay(score, from, next);
        if !parts.is_empty() {
            self.phrase(score, &parts, style, out);
        }
        next
    }

    /// Los fonemas de una frase, cada uno con su trozo, su sitio y lo que dura: la vocal cae en su nota, y lo que lleva
    /// delante, antes.
    fn lay(&self, score: &Score, from: usize, to: usize) -> Vec<Part> {
        let all = &score.syllables;
        let mut ids = vec![SILENCE];
        let mut of = vec![from];
        for (i, s) in all.iter().enumerate().take(to).skip(from) {
            ids.extend_from_slice(&score.phones[s.from..s.to]);
            of.resize(ids.len(), i);
        }
        if ids.len() == 1 {
            return Vec::new();
        }
        ids.push(SILENCE);
        of.push(to - 1);
        let notes: Vec<f64> = of.iter().map(|&i| note_at(&score.notes, all[i].start + 1e-6)).collect();
        let lengths: Vec<f64> = of.iter().map(|&i| all[i].end - all[i].start).collect();
        let chosen = self.choose(&ids, &notes, &lengths);
        let mut parts: Vec<Part> = (1..ids.len() - 1).map(|i| {
            let (from, to) = chosen[i];
            let read = 0.5 * (self.seconds(from) + self.seconds(to));
            let most = if has(LASTING, ids[i]) { 0.12 } else if has(STOPS, ids[i]) { 0.1 } else { 0.085 };
            // Al cantar, las sonoras se dicen más despacio que al leer. La erre suave es un golpe: no.
            let least = if has(SONOROUS | STOPS, ids[i]) && !has(NOISY, ids[i]) && ids[i] != TAP { 0.06 } else { 0.0 };
            Part { id: ids[i], syllable: of[i], from, to, start: 0.0, length: read.clamp(least, most), read }
        }).collect();

        // Lo que se sostiene de cada sílaba: su primera vocal; si no hay, lo que tenga voz.
        let cores: Vec<usize> = (from..to).filter_map(|s| {
            let mine = || (0..parts.len()).filter(|&i| parts[i].syllable == s);
            mine().find(|&i| has(VOWELS, parts[i].id)).or_else(|| mine().find(|&i| !has(NOISY, parts[i].id))).or_else(|| mine().next())
        }).collect();
        // Lo de delante de la primera cabe entre la frase de antes y ella.
        let first = all[parts[cores[0]].syllable].start;
        let floor = if from > 0 { all[from - 1].end } else { 0.0 };
        let lead: f64 = parts[..cores[0]].iter().map(|p| p.length).sum();
        let fits = if lead > first - floor { (first - floor).max(0.0) / lead } else { 1.0 };
        spread(&mut parts[..cores[0]], first - lead * fits, fits);
        for (k, &core) in cores.iter().enumerate() {
            let start = all[parts[core].syllable].start;
            let (next, stop) = match cores.get(k + 1) {
                Some(&n) => (n, all[parts[n].syllable].start),
                None => (parts.len(), all[parts[core].syllable].end),
            };
            let room = (stop - start).max(0.02);
            let rest: f64 = parts[core + 1..next].iter().map(|p| p.length).sum();
            let squeeze = if rest > 0.55 * room { 0.55 * room / rest } else { 1.0 };
            parts[core].start = start;
            parts[core].length = room - rest * squeeze;
            spread(&mut parts[core + 1..next], stop - rest * squeeze, squeeze);
        }
        parts
    }

    fn phrase(&self, score: &Score, parts: &[Part], style: &Style, out: &mut [f32]) {
        let from = parts[0].start;
        let last = &parts[parts.len() - 1];
        let to = last.start + last.length;
        let sung = score.syllables[parts.iter().find(|p| has(VOWELS, p.id)).unwrap_or(last).syllable].start;
        let tune = Tune::new(&score.notes, from, sung, to, style);
        let mut wet = vec![0.0f64; ((to - from) * self.rate) as usize + 2];
        let (mut t, mut i, mut turn) = (from, 0, false);
        while t < to {
            while i + 1 < parts.len() && t >= parts[i + 1].start {
                i += 1;
            }
            let p = &parts[i];
            let place = placed(p, t);
            let (low, high) = if has(STOPS, p.id) { (0.15, 0.4) } else { (0.3, 0.7) };
            let second = if p.from == p.to { 0.0 } else { ((place - low) / (high - low)).clamp(0.0, 1.0) };
            let period = self.rate / hertz(tune.at(t));
            let at = (t - from) * self.rate;
            let gain = score.syllables[p.syllable].gain;
            turn = !turn;
            let mut step = 0.0f64;
            for (phone, share) in [(p.from, 1.0 - second), (p.to, second)] {
                if share > 0.0 {
                    step = step.max(self.put(p, phone, place, at, period, gain * share, turn, &mut wet));
                }
            }
            t += step.max(24.0) / self.rate;
        }
        // Lo que se sostiene se apaga; lo que estalla o silba, acaba.
        let fade = if has(NOISY, last.id) { 0.02 } else { 0.14f64.min(0.3 * last.length).max(0.02) } * self.rate;
        let base = (from * self.rate).round().max(0.0) as usize;
        let frames = wet.len() as f64;
        for ((k, v), out) in wet.iter().enumerate().zip(&mut out[base..]) {
            *out += (v * (0.5 * PI * ((frames - 1.0 - k as f64) / fade).min(1.0)).sin()) as f32;
        }
    }

    /// Pega en `at` lo que suena en ese sitio del fonema. Devuelve lo que falta hasta lo siguiente.
    #[allow(clippy::too_many_arguments)]
    fn put(&self, part: &Part, phone: usize, place: f64, at: f64, period: f64, gain: f64, turn: bool, out: &mut [f64]) -> f64 {
        let phone = &self.phones[phone];
        let source = phone.start + place * (phone.end - phone.start);
        let core = has(VOWELS, part.id);
        // Todas las frases, igual de fuertes, y las vocales, además, entre ellas.
        let mut db = -20.0 - phone.level;
        if core {
            db += 0.6 * (phone.level - phone.db).clamp(-6.0, 8.0);
        }
        let gain = gain * from_db(db);
        let j = self.mark_after(source).clamp(2, self.marks.len() - 2);
        let (old, before, after) = (self.marks[j - 2], self.marks[j - 1], self.marks[j]);
        let near = after.at - source < 2.0 * after.period && source - before.at < 2.0 * before.period;
        if !has(NOISY, part.id) && near && (after.voiced || (core && (0.2..0.8).contains(&place))) {
            // Entre los dos periodos de alrededor: repitiendo uno solo sonaría a zumbido.
            let share = ((source - before.at) / (after.at - before.at)).clamp(0.0, 1.0);
            let level = gain * (period / after.period).sqrt();
            let both = before.voiced && before.at - old.at < 2.0 * before.period;
            if both && share < 0.999 {
                self.paste(&Grain { from: before.at, left: before.at - old.at, right: before.period, gain: level * (1.0 - share), flip: false }, at, out);
            }
            let left = (after.at - before.at).min(2.0 * after.period);
            self.paste(&Grain { from: after.at, left, right: after.period, gain: if both { level * share } else { level }, flip: false }, at, out);
            return period;
        }
        // Ruido: a trozos pequeños y, si se alarga, uno del derecho y otro del revés, que no se note que se repite.
        let half = 0.004 * self.rate;
        self.paste(&Grain { from: source, left: half, right: half, gain, flip: turn && part.length > 1.3 * part.read }, at, out);
        half
    }

    fn paste(&self, grain: &Grain, to: f64, out: &mut [f64]) {
        /// Muestras a cada lado con las que se lee entre dos.
        const TAPS: isize = 6;
        let (a, b) = ((to - grain.left).ceil().max(0.0) as isize, (to + grain.right).floor() as isize);
        let way = if grain.flip { -1 } else { 1 };
        // El sitio entre dos muestras es el mismo para todo el trozo.
        let first = grain.from + way as f64 * (a as f64 - to);
        let whole = first.floor();
        let part = first - whole;
        let taps: [f64; 2 * TAPS as usize] = std::array::from_fn(|i| {
            let d = part - (i as isize + 1 - TAPS) as f64;
            if d.abs() < 1e-9 { 1.0 } else { (PI * d).sin() / (PI * d) * (0.5 + 0.5 * (PI * d / (TAPS as f64 + 0.5)).cos()) }
        });
        for place in a..=b.min(out.len() as isize - 1) {
            let d = place as f64 - to;
            let window = 0.5 + 0.5 * (PI * d / if d < 0.0 { grain.left } else { grain.right }).cos();
            let source = whole as isize + way * (place - a) + 1 - TAPS;
            let v: f64 = taps.iter().zip(source..).map(|(w, k)| w * self.read(k)).sum();
            out[place as usize] += grain.gain * window * v;
        }
    }
}

/// Uno detrás de otro desde ahí, cada uno con lo que dura por `by`.
fn spread(parts: &mut [Part], from: f64, by: f64) {
    let mut at = from;
    for p in parts {
        p.length *= by;
        p.start = at;
        at += p.length;
    }
}

fn note_at(notes: &[(f64, f64)], t: f64) -> f64 {
    notes[notes.partition_point(|n| n.0 <= t).saturating_sub(1)].1
}

/// Por dónde va un fonema, de 0 a 1: la vocal se detiene en su centro lo que haga falta, y entra y sale como se leyó.
fn placed(p: &Part, t: f64) -> f64 {
    const HOLD: (f64, f64) = (0.35, 0.65);
    let x = (t - p.start).max(0.0);
    if !has(VOWELS, p.id) || p.length <= 1.05 * p.read {
        return (x / p.length.max(1e-6)).min(1.0);
    }
    let (rise, fall) = (HOLD.0 * p.read, (1.0 - HOLD.1) * p.read);
    if x < rise {
        x / p.read
    } else if x > p.length - fall {
        (1.0 - (p.length - x) / p.read).min(1.0)
    } else {
        HOLD.0 + (HOLD.1 - HOLD.0) * (x - rise) / (p.length - rise - fall)
    }
}

/// El tono de una frase en cada momento, en semitonos.
struct Tune<'a> {
    notes: &'a [(f64, f64)],
    from: f64,
    to: f64,
    style: &'a Style,
}

/// Lo que tarda en ir de una nota a otra, y lo que se adelanta.
const GLIDE: f64 = 0.08;
const EARLY: f64 = 0.05;
/// Una nota más corta que esto no llega a vibrar.
const STEADY: f64 = 0.5;

impl<'a> Tune<'a> {
    /// `sung`, donde empieza su primera nota: las consonantes de delante ya van en ella.
    fn new(notes: &'a [(f64, f64)], from: f64, sung: f64, to: f64, style: &'a Style) -> Self {
        let first = notes.partition_point(|n| n.0 <= sung + 1e-6).saturating_sub(1);
        let last = notes.partition_point(|n| n.0 < to).max(first + 1);
        Tune { notes: &notes[first..last], from, to, style }
    }

    fn at(&self, t: f64) -> f64 {
        // Se entra un poco por debajo, como cualquiera que cante.
        let mut note = self.notes[0].1 - 1.2 * (1.0 - (t - self.from) / 0.12).max(0.0).powi(2);
        let mut now = 0;
        for (i, pair) in self.notes.windows(2).enumerate() {
            let x = ((t - pair[1].0 + EARLY) / GLIDE).clamp(0.0, 1.0);
            note += (pair[1].1 - pair[0].1) * x * x * (3.0 - 2.0 * x);
            if pair[1].0 <= t {
                now = i + 1;
            }
        }
        let start = self.notes[now].0;
        let end = self.notes.get(now + 1).map_or(self.to, |n| n.0);
        let on = t - start - self.style.delay;
        if end - start > STEADY && on > 0.0 {
            note += (on / 0.5).min(1.0) * self.style.vibrato * (2.0 * PI * self.style.rate * on).sin();
        }
        // Nadie sostiene una nota quieta del todo.
        note + 0.06 * (7.1 * t).sin() + 0.05 * (17.3 * t + 1.0).sin()
    }
}
