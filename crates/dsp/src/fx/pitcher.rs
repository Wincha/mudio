//! Corrector de tono en vivo: mide la nota que suena, busca la de la escala que tiene más cerca y lee la señal algo más
//! deprisa o más despacio para llegar a ella. Cuando se adelanta o se retrasa demasiado, salta un periodo entero, y el salto
//! no se oye porque ahí la onda es la misma. Para una sola voz: con un acorde no hay una nota que corregir.

use super::Effect;

/// En el orden de `SCALES` de `core/melody.ts`: un bit por semitono desde la tónica.
const SCALES: [u16; 17] = [
    0b1111_1111_1111, 0b1010_1011_0101, 0b0101_1010_1101, 0b1001_1010_1101, 0b1010_1010_1101, 0b0110_1010_1101, 0b0101_1010_1011, 0b1010_1101_0101,
    0b0110_1011_0101, 0b0101_0110_1011, 0b0010_1001_0101, 0b0100_1010_1001, 0b0100_1110_1001, 0b0101_1011_0011, 0b1001_1100_1101, 0b0100_1010_0011,
    0b0101_0101_0101,
];

/// Lo que se busca, en Hz: de un bajo a un silbido.
const LOWEST: f64 = 65.0;
const HIGHEST: f64 = 1100.0;
/// Se mide con una de cada tantas muestras: para saber la nota sobra, y cuesta dieciséis veces menos.
const SKIP: usize = 4;
/// Segundos que se miran para encontrar una nota, y cada cuánto.
const LOOK: f64 = 0.036;
const EVERY: f64 = 0.006;
/// Una vez encontrada basta con unos periodos: cuanto menos atrás se mira, antes se corrige.
const PERIODS: f64 = 3.0;
const SHORTEST_LOOK: f64 = 0.007;
/// Cuánto tiene que parecerse la onda a sí misma un periodo después para que sea una nota.
const CLEAR: f64 = 0.82;
const QUIET: f64 = 1e-4;
/// Semitonos que hay que alejarse de la nota elegida, más de lo que está la otra, para cambiar: así no tiembla entre dos.
const STICKY: f64 = 0.25;
/// Medidas seguidas sin nota para dejar de corregir.
const LOST: usize = 4;

pub struct Pitcher {
    rate: f64,
    key: i32,
    scale: usize,
    /// Segundos que tarda en llegar a la nota.
    speed: f64,
    amount: f64,
    shift: f64,
    fine: f64,
    lines: [Vec<f32>; 2],
    write: usize,
    /// Cuánto va por detrás la lectura, en muestras, y la que se está dejando durante un salto.
    behind: f64,
    leaving: Option<(f64, f64)>,
    /// Lo que se mide: la señal con menos muestras, sin lo agudo.
    slow: Vec<f32>,
    slow_at: usize,
    low: [f64; 2],
    ease: f64,
    count: usize,
    until: usize,
    window: Vec<f64>,
    likeness: Vec<f64>,
    /// En muestras; cero, sin nota.
    period: f64,
    lost: usize,
    /// La nota elegida.
    target: Option<f64>,
    /// Semitonos que se corrigen ahora, y los que tocan.
    now: f64,
    wanted: f64,
}

impl Pitcher {
    pub fn new(rate: f64) -> Self {
        let slow = rate / SKIP as f64;
        let longest = (slow / LOWEST).ceil() as usize + 2;
        let look = (LOOK * slow) as usize;
        let mut p = Pitcher {
            rate, key: 0, scale: 0, speed: 0.0, amount: 1.0, shift: 0.0, fine: 0.0,
            lines: std::array::from_fn(|_| vec![0.0; ((rate / LOWEST * 6.0) as usize).next_power_of_two()]),
            write: 0, behind: 0.0, leaving: None, slow: vec![0.0; (look + longest).next_power_of_two()], slow_at: 0, low: [0.0; 2],
            ease: 1.0 - (-std::f64::consts::TAU * 1800.0 / rate).exp(), count: 0, until: 0, window: vec![0.0; look + longest],
            likeness: vec![0.0; longest + 1], period: 0.0, lost: 0, target: None, now: 0.0, wanted: 0.0,
        };
        p.behind = p.rest();
        for (param, value) in [0.0, 0.0, 0.03, 1.0, 0.0, 0.0].into_iter().enumerate() {
            p.set(param, value);
        }
        p
    }

    /// Lo que va por detrás sin nada que corregir: sitio para adelantarse un periodo de los largos.
    fn rest(&self) -> f64 {
        self.rate * 0.012
    }

    /// La nota de la escala más cercana.
    fn nearest(&self, note: f64) -> f64 {
        let scale = SCALES[self.scale];
        let base = note.round() as i32;
        (base - 6..=base + 6).filter(|n| scale >> (n - self.key).rem_euclid(12) & 1 == 1)
            .map(f64::from).min_by(|a, b| (a - note).abs().total_cmp(&(b - note).abs())).unwrap_or(note)
    }

    /// El periodo de lo último que ha sonado: cerca del de antes si lo había o, si ya no está, donde sea.
    fn measure(&mut self) -> Option<f64> {
        let slow = self.rate / SKIP as f64;
        let widest = self.likeness.len() - 1;
        if self.period > 0.0 {
            let period = self.period / SKIP as f64;
            let longest = ((period * 1.6) as usize + 3).min(widest);
            let look = ((period * PERIODS).max(SHORTEST_LOOK * slow) as usize).min(self.window.len() - widest);
            if let Some(found) = self.search(look, longest) {
                return Some(found);
            }
        }
        self.search(self.window.len() - widest, widest)
    }

    /// Busca un periodo de hasta `longest` mirando `look`, los dos en muestras de las lentas, con el método de McLeod.
    /// Lo devuelve en muestras de verdad.
    fn search(&mut self, look: usize, longest: usize) -> Option<f64> {
        let n = look + longest;
        let mask = self.slow.len() - 1;
        for (i, x) in self.window[..n].iter_mut().enumerate() {
            *x = self.slow[(self.slow_at + self.slow.len() - n + i) & mask] as f64;
        }
        let energy: f64 = self.window[..n].iter().map(|x| x * x).sum();
        if (energy / n as f64).sqrt() < QUIET {
            return None;
        }
        let slow = self.rate / SKIP as f64;
        let shortest = (slow / HIGHEST).floor() as usize;
        // La parte que no se mueve es siempre la misma, y la otra gana una muestra y pierde otra.
        let still: f64 = self.window[..look].iter().map(|x| x * x).sum();
        let mut moving = still;
        for lag in 0..=longest {
            let dot: f64 = self.window[..look].iter().zip(&self.window[lag..lag + look]).map(|(a, b)| a * b).sum();
            self.likeness[lag] = 2.0 * dot / (still + moving + 1e-12);
            if lag < longest {
                moving += self.window[lag + look].powi(2) - self.window[lag].powi(2);
            }
        }
        // El primer pico que llega casi al más alto: el siguiente ya es otra octava.
        let l = &self.likeness;
        let start = (1..longest).find(|&i| l[i] <= 0.0).unwrap_or(longest).max(shortest);
        let is_peak = |i: usize| l[i] > l[i - 1] && l[i] >= l[i + 1];
        let top = (start..longest).filter(|&i| is_peak(i)).map(|i| l[i]).fold(0.0, f64::max);
        if top < CLEAR {
            return None;
        }
        let at = (start..longest).find(|&i| is_peak(i) && l[i] >= 0.93 * top)?;
        let (a, b, c) = (l[at - 1], l[at], l[at + 1]);
        let bend = a - 2.0 * b + c;
        let part = if bend < 0.0 { 0.5 * (a - c) / bend } else { 0.0 };
        Some((at as f64 + part) * SKIP as f64)
    }

    fn follow(&mut self) {
        match self.measure() {
            Some(period) => {
                self.lost = 0;
                self.period = period;
                let note = 69.0 + 12.0 * (self.rate / period / 440.0).log2() - self.fine / 100.0;
                let near = self.nearest(note);
                let keep = self.target.filter(|t| (t - note).abs() < (near - note).abs() + STICKY && SCALES[self.scale] >> (*t as i32 - self.key).rem_euclid(12) & 1 == 1);
                let to = keep.unwrap_or(near);
                self.target = Some(to);
                self.wanted = (to - note) * self.amount + self.shift;
            }
            None => {
                self.lost += 1;
                // Un ruido o una consonante no se corrigen, pero tampoco se suelta la nota por un instante.
                if self.lost >= LOST {
                    self.period = 0.0;
                    self.target = None;
                    self.wanted = self.shift;
                }
            }
        }
    }

    fn read(line: &[f32], write: usize, behind: f64) -> f32 {
        let mask = line.len() - 1;
        let at = write as f64 + line.len() as f64 - behind;
        let i = at.floor() as usize;
        let t = (at - i as f64) as f32;
        let x = |k: usize| line[(i + k + line.len() - 1) & mask];
        let (a, b, c, d) = (x(0), x(1), x(2), x(3));
        // Una curva por los cuatro puntos de alrededor.
        let (m, n) = ((c - a) * 0.5, (d - b) * 0.5);
        let (p, q) = (2.0 * (b - c) + m + n, 3.0 * (c - b) - 2.0 * m - n);
        ((p * t + q) * t + m) * t + b
    }
}

impl Effect for Pitcher {
    /// Mientras corrige se adelanta y se atrasa alrededor de aquí.
    fn latency(&self) -> usize {
        self.rest().round() as usize
    }

    fn set(&mut self, param: usize, value: f64) {
        match param {
            0 => self.key = value.round() as i32,
            1 => self.scale = (value.round().max(0.0) as usize).min(SCALES.len() - 1),
            2 => self.speed = value.max(0.0),
            3 => self.amount = value,
            4 => self.shift = value,
            _ => self.fine = value,
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let mask = self.lines[0].len() - 1;
        let every = (EVERY * self.rate) as usize;
        let ease = if self.speed > 0.0 { 1.0 - (-1.0 / (self.speed * self.rate)).exp() } else { 1.0 };
        let rest = self.rest();
        for (l, r) in l.iter_mut().zip(r) {
            self.lines[0][self.write] = *l;
            self.lines[1][self.write] = *r;
            let mid = (*l + *r) as f64 * 0.5 + 1e-18;
            self.low[0] += (mid - self.low[0]) * self.ease;
            self.low[1] += (self.low[0] - self.low[1]) * self.ease;
            self.count += 1;
            if self.count == SKIP {
                self.count = 0;
                self.slow[self.slow_at] = self.low[1] as f32;
                self.slow_at = (self.slow_at + 1) & (self.slow.len() - 1);
            }
            if self.until == 0 {
                self.follow();
                self.until = every;
            }
            self.until -= 1;

            self.now += (self.wanted - self.now) * ease;
            let speed = (self.now / 12.0).exp2();
            self.behind += 1.0 - speed;
            // Un periodo de los que hay. Sin nota, uno cualquiera: es ruido, y no se nota.
            let period = if self.period > 0.0 { self.period } else { self.rate * 0.01 };
            match &mut self.leaving {
                Some((old, left)) => {
                    *old += 1.0 - speed;
                    *left -= 1.0;
                    if *left <= 0.0 {
                        self.leaving = None;
                    }
                }
                None => {
                    // Margen para acabar el salto antes de quedarse sin nada que leer.
                    let near = 4.0 + period * 0.6 * (speed - 1.0).max(0.0);
                    let to = if self.behind < near {
                        // Los periodos que hagan falta para volver a su sitio.
                        Some(self.behind + period * ((rest - self.behind) / period).ceil().max(1.0))
                    } else if self.behind > rest + period {
                        Some(self.behind - period * ((self.behind - rest) / period).floor().max(1.0))
                    } else {
                        None
                    };
                    if let Some(to) = to {
                        self.leaving = Some((self.behind, (period * 0.5).max(16.0)));
                        self.behind = to;
                    }
                }
            }
            let share = self.leaving.map(|(old, left)| (old, (left / (period * 0.5).max(16.0)).clamp(0.0, 1.0) as f32));
            for (line, out) in self.lines.iter().zip([l, r]) {
                let new = Self::read(line, self.write, self.behind.max(3.0));
                *out = match share {
                    Some((old, share)) => new + (Self::read(line, self.write, old.max(3.0)) - new) * share,
                    None => new,
                };
            }
            self.write = (self.write + 1) & mask;
        }
        for x in &mut self.low {
            if x.abs() < 1e-15 {
                *x = 0.0;
            }
        }
    }

    fn reset(&mut self) {
        self.lines.iter_mut().for_each(|x| x.fill(0.0));
        self.slow.fill(0.0);
        self.low = [0.0; 2];
        (self.behind, self.leaving, self.period, self.target, self.lost) = (self.rest(), None, 0.0, None, 0);
        (self.now, self.wanted) = (self.shift, self.shift);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const RATE: f64 = 48000.0;
    /// Tónica, escala, velocidad, cantidad, transporte y afinado.
    const HARD: [f64; 6] = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0];

    fn run(params: [f64; 6], input: impl Fn(f64) -> f64, seconds: f64) -> Vec<f32> {
        let mut p = Pitcher::new(RATE);
        for (i, v) in params.into_iter().enumerate() {
            p.set(i, v);
        }
        let mut l: Vec<f32> = (0..(seconds * RATE) as usize).map(|i| input(i as f64 / RATE) as f32).collect();
        let mut r = l.clone();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            p.process(l, r);
        }
        assert_eq!(l, r);
        l
    }
    /// Como una voz: con sus armónicos.
    fn voice(hz: f64) -> impl Fn(f64) -> f64 {
        move |t| (1..8).map(|k| (TAU * hz * k as f64 * t).sin() * 0.3 / k as f64).sum()
    }
    /// El tono medido, en Hz, por los cruces de un filtro que solo deja el fundamental.
    fn hz(x: &[f32]) -> f64 {
        let (mut low, mut last, mut first, mut end, mut n) = ([0.0f64; 4], 0.0, None, 0.0, 0);
        for (i, v) in x.iter().enumerate() {
            let mut y = *v as f64;
            for z in &mut low {
                *z += (y - *z) * 0.02;
                y = *z;
            }
            if i > 4800 && last < 0.0 && y >= 0.0 {
                let at = i as f64 - y / (y - last);
                if first.is_none() { first = Some(at) } else { n += 1 }
                end = at;
            }
            last = y;
        }
        n as f64 * RATE / (end - first.unwrap())
    }
    fn close(a: f64, b: f64) -> bool {
        (1200.0 * (a / b).log2()).abs() < 4.0
    }

    #[test]
    fn lleva_cada_nota_a_la_mas_cercana() {
        // Un La alto por 40 centésimas, un Do grave bajo, y un Mi agudo.
        for (given, right) in [(450.3, 440.0), (127.5, 130.81), (672.0, 659.26), (87.0, 87.31), (215.0, 220.0)] {
            let out = run(HARD, voice(given), 1.0);
            let got = hz(&out[24000..]);
            assert!(close(got, right), "{given}: {got}, tenía que dar {right}");
        }
    }

    #[test]
    fn solo_va_a_notas_de_la_escala() {
        // Un Sol sostenido casi clavado, en Do mayor, tiene que ir al Sol o al La.
        let out = run([0.0, 1.0, 0.0, 1.0, 0.0, 0.0], voice(418.0), 1.0);
        assert!(close(hz(&out[24000..]), 440.0), "{}", hz(&out[24000..]));
        // En La mayor es suyo.
        let out = run([9.0, 1.0, 0.0, 1.0, 0.0, 0.0], voice(418.0), 1.0);
        assert!(close(hz(&out[24000..]), 415.3), "{}", hz(&out[24000..]));
    }

    #[test]
    fn a_medias_corrige_la_mitad_y_transporta_lo_que_se_le_pida() {
        let out = run([0.0, 0.0, 0.0, 0.5, 0.0, 0.0], voice(450.0), 1.0);
        assert!(close(hz(&out[24000..]), (450.0f64 * 440.0).sqrt()));
        let out = run([0.0, 0.0, 0.0, 1.0, 7.0, 0.0], voice(222.0), 1.0);
        assert!(close(hz(&out[24000..]), 329.63), "{}", hz(&out[24000..]));
        let out = run([0.0, 0.0, 0.0, 1.0, -12.0, 0.0], voice(222.0), 1.0);
        assert!(close(hz(&out[24000..]), 110.0), "{}", hz(&out[24000..]));
    }

    #[test]
    fn despacio_deja_el_vibrato_y_deprisa_lo_quita() {
        // Medio semitono a cada lado del La, seis veces por segundo.
        let wobble = |t: f64| {
            let phase = TAU * 440.0 * t + 440.0 * (0.4f64 / 12.0 * 2f64.ln()) / 6.0 * (1.0 - (TAU * 6.0 * t).cos());
            (1..6).map(|k| (phase * k as f64).sin() * 0.3 / k as f64).sum::<f64>()
        };
        let swing = |speed: f64| {
            let out = run([0.0, 0.0, speed, 1.0, 0.0, 0.0], wobble, 2.0);
            let parts: Vec<f64> = (12..24).map(|k| hz(&out[k * 3600 - 4800..k * 3600 + 1800])).collect();
            1200.0 * (parts.iter().fold(0.0, |a: f64, &b| a.max(b)) / parts.iter().fold(f64::MAX, |a, &b| a.min(b))).log2()
        };
        let (robot, natural) = (swing(0.0), swing(0.3));
        assert!(natural > 2.0 * robot, "{robot} {natural}");
    }

    #[test]
    fn los_saltos_no_chasquean_y_lo_afinado_no_se_toca() {
        let input = voice(450.0);
        let clean: Vec<f32> = (0..48000).map(|i| input(i as f64 / RATE) as f32).collect();
        let jump = |x: &[f32]| x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        let out = run(HARD, voice(450.0), 1.0);
        assert!(jump(&out[9600..]) < 1.3 * jump(&clean), "{} {}", jump(&out[9600..]), jump(&clean));
        // Un La afinado sale igual, solo que más tarde.
        let out = run(HARD, voice(440.0), 1.0);
        let level = |x: &[f32]| (x.iter().map(|v| (v * v) as f64).sum::<f64>() / x.len() as f64).sqrt();
        assert!((level(&out[24000..]) / level(&clean[24000..]) - 1.0).abs() < 0.02);
    }

    #[test]
    fn el_silencio_es_silencio_y_el_ruido_pasa_sin_dispararse() {
        assert!(run(HARD, |_| 0.0, 0.3).iter().all(|x| *x == 0.0));
        let out = run([0.0, 1.0, 0.0, 1.0, 12.0, 50.0], |t| ((t * 91234.567).sin() * 43758.5453).fract(), 1.0);
        assert!(out.iter().all(|x| x.is_finite() && x.abs() < 2.0));
        // Y un tono que barre todo tampoco.
        let out = run(HARD, |t| 0.5 * (TAU * (40.0 * t + 1500.0 * t * t)).sin(), 1.5);
        assert!(out.iter().all(|x| x.is_finite() && x.abs() < 1.0));
    }
}
