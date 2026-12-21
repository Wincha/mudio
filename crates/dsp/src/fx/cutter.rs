//! Corte al compás: trocea lo que entra con la rejilla y, según un patrón de 16 trozos, deja pasar cada uno o pone
//! en su sitio silencio, el último trozo que pasó, ese al revés, o un glitch distinto en cada trozo (repetirlo, al
//! revés, a media o a doble velocidad, o silencio). Parada la canción, deja pasar todo.

use super::{Clock, Effect};

/// Lo más largo que puede ser un trozo.
const MAX_SECONDS: f64 = 2.0;
/// Lo que mide un trozo, en pasos: de 1/32 a 1/4.
const GRIDS: [f64; 4] = [0.5, 1.0, 2.0, 4.0];
/// Los patrones: cada bit es un trozo de los 16, empezando por el más alto. El último es al azar.
const PATTERNS: [u16; 7] = [
    0b1010_1010_1010_1010,
    0b0101_0101_0101_0101,
    0b1111_1111_0000_0000,
    0b1011_1011_1011_1011,
    0b1101_1011_0110_1101,
    0b1111_1111_1111_1010,
    0,
];
const RANDOM: usize = 6;
/// Lo que suena en un trozo cortado.
const SILENCE: usize = 0;
const REPEAT: usize = 1;
const REVERSE: usize = 2;
const GLITCH: usize = 3;
/// Lo que puede tocar el glitch, además de lo de arriba.
const HALF: usize = 4;
const DOUBLE: usize = 5;

/// Un número entre 0 y 1 para cada trozo, siempre el mismo: suena igual cada vez y al exportar.
fn hash(n: i64, salt: u64) -> f64 {
    let mut x = (n as u64).wrapping_add(salt).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^= x >> 31;
    (x >> 11) as f64 / (1u64 << 53) as f64
}

pub struct Cutter {
    rate: f64,
    clock: Clock,
    grid: f64,
    pattern: usize,
    density: f64,
    /// En muestras.
    fade: f64,
    depth: f32,
    fill: usize,
    /// El trozo en curso: su número, si suena, qué pone si no, por dónde va y si se oyó desde el principio.
    slice: Option<i64>,
    on: bool,
    action: usize,
    at: usize,
    whole: bool,
    /// Lo que se va grabando del trozo en curso, y el último que pasó entero.
    recording: [Vec<f32>; 2],
    last: [Vec<f32>; 2],
    last_length: usize,
    /// Cuánto pasa de lo que entra: 1 en los trozos que suenan.
    gain: f32,
}

impl Cutter {
    pub fn new(rate: f64) -> Self {
        let size = (MAX_SECONDS * rate) as usize;
        let mut c = Cutter {
            rate, clock: Clock::STOPPED, grid: 1.0, pattern: 0, density: 0.5, fade: 0.0, depth: 1.0, fill: SILENCE, slice: None, on: true,
            action: SILENCE, at: 0, whole: false, recording: [vec![0.0; size], vec![0.0; size]], last: [vec![0.0; size], vec![0.0; size]],
            last_length: 0, gain: 1.0,
        };
        c.set(3, 0.003);
        c
    }

    fn sounds(&self, slice: i64) -> bool {
        if self.pattern == RANDOM {
            hash(slice, 1) < self.density
        } else {
            PATTERNS[self.pattern] >> (15 - slice.rem_euclid(16)) & 1 == 1
        }
    }

    /// Empieza otro trozo. El que acaba, si sonó entero, pasa a ser el último.
    fn start(&mut self, slice: i64, at: usize) {
        if self.on && self.whole && self.at > 0 {
            std::mem::swap(&mut self.recording, &mut self.last);
            self.last_length = self.at.min(self.last[0].len());
        }
        self.slice = Some(slice);
        self.on = self.sounds(slice);
        self.action = if self.fill == GLITCH { [SILENCE, REPEAT, REVERSE, HALF, DOUBLE][(hash(slice, 2) * 5.0) as usize] } else { self.fill };
        self.at = at;
        self.whole = at <= 1;
    }

    /// Lo que suena en el sitio de un trozo cortado.
    fn filled(&self, side: usize, length: f64) -> f32 {
        let n = self.last_length;
        if n == 0 || self.action == SILENCE {
            return 0.0;
        }
        let at = self.at;
        let i = match self.action {
            REPEAT => at % n,
            REVERSE => n - 1 - at % n,
            HALF => (at / 2) % n,
            _ => (at * 2) % n,
        };
        // Fundido en los bordes del trozo, para que no chasque.
        let edge = (at as f64).min(length - at as f64).max(0.0) / self.fade.max(1.0);
        self.last[side][i] * edge.min(1.0) as f32
    }
}

impl Effect for Cutter {
    fn set(&mut self, param: usize, value: f64) {
        let index = |len: usize| (value.round().max(0.0) as usize).min(len - 1);
        match param {
            0 => self.grid = GRIDS[index(GRIDS.len())],
            1 => self.pattern = index(PATTERNS.len()),
            2 => self.density = value.clamp(0.0, 1.0),
            3 => self.fade = value.max(0.0) * self.rate,
            4 => self.depth = value.clamp(0.0, 1.0) as f32,
            _ => self.fill = index(4),
        }
    }

    fn clock(&mut self, clock: Clock) {
        self.clock = clock;
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let Clock { step, step_frames } = self.clock;
        let ramp = 1.0 / self.fade.max(1.0) as f32;
        if !step.is_finite() || step_frames <= 0.0 {
            self.slice = None;
            if self.gain == 1.0 {
                return;
            }
            for (l, r) in l.iter_mut().zip(r.iter_mut()) {
                self.gain = (self.gain + ramp).min(1.0);
                *l *= self.gain;
                *r *= self.gain;
            }
            return;
        }
        let length = self.grid * step_frames;
        let room = self.recording[0].len();
        for i in 0..l.len() {
            let now = step + i as f64 / step_frames;
            let slice = (now / self.grid).floor() as i64;
            if self.slice != Some(slice) {
                let at = ((now - slice as f64 * self.grid) * step_frames).round() as usize;
                self.start(slice, at);
            }
            let target = if self.on { 1.0 } else { 1.0 - self.depth };
            self.gain = if self.gain < target { (self.gain + ramp).min(target) } else { (self.gain - ramp).max(target) };
            let (x, y) = (l[i], r[i]);
            if self.on && self.whole && self.at < room {
                self.recording[0][self.at] = x;
                self.recording[1][self.at] = y;
            }
            let rest = 1.0 - self.gain;
            l[i] = x * self.gain + if rest > 0.0 { self.filled(0, length) * rest } else { 0.0 };
            r[i] = y * self.gain + if rest > 0.0 { self.filled(1, length) * rest } else { 0.0 };
            self.at += 1;
        }
    }

    fn reset(&mut self) {
        self.slice = None;
        self.last_length = 0;
        self.gain = 1.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;
    const STEP: f64 = 6000.0;
    /// Rejilla 1/16, uno sí y uno no, densidad, fundido de 1 ms, del todo y silencio.
    const BASE: [f64; 6] = [1.0, 0.0, 0.5, 0.001, 1.0, 0.0];

    fn run(params: &[f64], input: impl Fn(usize) -> f32, from: Option<f64>, frames: usize) -> Vec<f32> {
        let mut c = Cutter::new(RATE);
        for (i, v) in params.iter().enumerate() {
            c.set(i, *v);
        }
        let mut l: Vec<f32> = (0..frames).map(&input).collect();
        let mut r = l.clone();
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            c.clock(from.map_or(Clock::STOPPED, |from| Clock { step: from + (b * 128) as f64 / STEP, step_frames: STEP }));
            c.process(l, r);
        }
        assert_eq!(l, r);
        l
    }

    fn with(changes: &[(usize, f64)]) -> [f64; 6] {
        let mut p = BASE;
        for (i, v) in changes {
            p[*i] = *v;
        }
        p
    }

    fn ramp(i: usize) -> f32 {
        i as f32 / 48000.0
    }

    #[test]
    fn the_pattern_cuts_slices_to_the_grid() {
        let out = run(&BASE, |_| 0.5, Some(0.0), 24000);
        assert_eq!([out[3000], out[9000], out[15000], out[21000]], [0.5, 0.0, 0.5, 0.0]);
        // A medias, deja pasar la mitad; y a contratiempo, al revés.
        let half = run(&with(&[(4, 0.5)]), |_| 0.5, Some(0.0), 24000);
        assert_eq!(half[9000], 0.25);
        let off = run(&with(&[(1, 1.0)]), |_| 0.5, Some(0.0), 24000);
        assert_eq!([off[3000], off[9000]], [0.0, 0.5]);
        // Con trozos de 1/8, cada dos pasos.
        let eighths = run(&with(&[(0, 2.0)]), |_| 0.5, Some(0.0), 24000);
        assert_eq!([eighths[9000], eighths[15000]], [0.5, 0.0]);
    }

    #[test]
    fn a_cut_slice_can_repeat_or_reverse_the_last_one() {
        let repeat = run(&with(&[(5, 1.0)]), ramp, Some(0.0), 24000);
        assert_eq!(repeat[6000 + 3000], ramp(3000));
        let reverse = run(&with(&[(5, 2.0)]), ramp, Some(0.0), 24000);
        assert_eq!(reverse[6000 + 3000], ramp(6000 - 1 - 3000));
        // Si la canción empezó a mitad de trozo, no hay uno entero que repetir.
        let late = run(&with(&[(5, 1.0)]), ramp, Some(0.5), 24000);
        assert_eq!(late[3000 + 3000], 0.0);
    }

    #[test]
    fn the_glitch_picks_something_for_each_slice_and_always_the_same() {
        let glitch = with(&[(5, 3.0)]);
        let a = run(&glitch, ramp, Some(0.0), 64 * 6000);
        assert_eq!(a, run(&glitch, ramp, Some(0.0), 64 * 6000));
        let repeat = run(&with(&[(5, 1.0)]), ramp, Some(0.0), 64 * 6000);
        let differs = (0..32).filter(|k| a[(2 * k + 1) * 6000 + 3000] != repeat[(2 * k + 1) * 6000 + 3000]).count();
        assert!((10..32).contains(&differs), "{differs}");
    }

    #[test]
    fn random_cuts_follow_the_density() {
        let none = run(&with(&[(1, 6.0), (2, 0.0)]), |_| 0.5, Some(0.0), 48000);
        assert!(none[1000..].iter().all(|x| *x == 0.0));
        let all = run(&with(&[(1, 6.0), (2, 1.0)]), |_| 0.5, Some(0.0), 48000);
        assert!(all.iter().all(|x| *x == 0.5));
    }

    #[test]
    fn it_fades_instead_of_jumping_and_lets_everything_through_when_stopped() {
        let out = run(&with(&[(3, 0.003)]), |_| 0.5, Some(0.0), 24000);
        let jump = out.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        assert!(jump <= 0.5 / 144.0 * 1.01, "{jump}");
        assert!(run(&BASE, ramp, None, 24000).iter().enumerate().all(|(i, x)| *x == ramp(i)));
    }
}
