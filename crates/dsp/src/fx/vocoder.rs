//! Vocoder: lo que suena en la pista (la voz) da forma a una portadora, banda a banda. La portadora llega por la
//! cadena lateral desde otra pista (un pad que toca los acordes) o, sin ella, es un sintetizador propio a una nota.

use super::{Effect, Side};
use crate::synth::next;
use std::f64::consts::PI;

pub const MOST_BANDS: usize = 32;
/// La suma de las bandas sale floja, y más cuantas más hay: con esto por la raíz de las bandas, una voz que las
/// abre todas sale unos 3 dB por debajo de lo que entra.
const LOUDNESS: f32 = 9.0;

/// Paso banda de segundo orden (el SVF de A. Simper) por cada lado de una banda; dos seguidos cortan mejor.
#[derive(Clone, Copy, Default)]
struct Band {
    z: [[f32; 2]; 2],
}

#[derive(Clone, Copy, Default)]
struct Coefs {
    a1: f32,
    a2: f32,
    a3: f32,
    k: f32,
}

impl Coefs {
    fn new(freq: f64, q: f64, rate: f64) -> Self {
        let g = (PI * freq.clamp(10.0, 0.45 * rate) / rate).tan() as f32;
        let k = (1.0 / q) as f32;
        let a1 = 1.0 / (1.0 + g * (g + k));
        Coefs { a1, a2: g * a1, a3: g * g * a1, k }
    }
}

impl Band {
    /// Las dos etapas, normalizadas: en el centro, ganancia 1.
    fn tick(&mut self, c: &Coefs, x: f32) -> f32 {
        let mut y = x;
        for z in &mut self.z {
            let v3 = y - z[1];
            let v1 = c.a1 * z[0] + c.a2 * v3;
            let v2 = z[1] + c.a2 * z[0] + c.a3 * v3;
            z[0] = 2.0 * v1 - z[0];
            z[1] = 2.0 * v2 - z[1];
            y = c.k * v1;
        }
        y
    }

    fn flush(&mut self) {
        for z in self.z.iter_mut().flatten() {
            if z.abs() < 1e-15 {
                *z = 0.0;
            }
        }
    }
}

pub struct Vocoder {
    rate: f64,
    bands: usize,
    from: f64,
    to: f64,
    shift: f64,
    resonance: f64,
    attack: f32,
    release: f32,
    noise: f32,
    note: f64,
    output: f32,
    side: Side,
    /// Hay que recalcular los filtros.
    stale: bool,
    listen: [Coefs; MOST_BANDS],
    play: [Coefs; MOST_BANDS],
    /// La voz (una) y la portadora (dos lados), por banda.
    voice: [Band; MOST_BANDS],
    carrier: [[Band; MOST_BANDS]; 2],
    levels: [f32; MOST_BANDS],
    /// El sintetizador propio: dónde va la sierra y el ruido.
    phase: f64,
    seed: u32,
}

impl Vocoder {
    pub fn new(rate: f64) -> Self {
        let mut v = Vocoder {
            rate, bands: 16, from: 120.0, to: 8000.0, shift: 0.0, resonance: 0.5, attack: 0.0, release: 0.0, noise: 0.1, note: 48.0,
            output: 1.0, side: Side::new(), stale: true, listen: [Coefs::default(); MOST_BANDS], play: [Coefs::default(); MOST_BANDS],
            voice: [Band::default(); MOST_BANDS], carrier: [[Band::default(); MOST_BANDS]; 2], levels: [0.0; MOST_BANDS], phase: 0.0,
            seed: 0x1234_5678,
        };
        v.set(5, 0.005);
        v.set(6, 0.05);
        v
    }

    /// Centros repartidos en proporción entre «desde» y «hasta»; la portadora, movida por el desplazamiento.
    fn design(&mut self) {
        let n = self.bands;
        let ratio = (self.to / self.from).max(1.01).powf(1.0 / (n - 1) as f64);
        // Con este Q las bandas se tocan; la resonancia las estrecha o las ensancha.
        let q = ratio.sqrt() / (ratio - 1.0) * (0.5 + 2.0 * self.resonance);
        let moved = 2f64.powf(self.shift / 12.0);
        for i in 0..n {
            let center = self.from * ratio.powi(i as i32);
            self.listen[i] = Coefs::new(center, q, self.rate);
            self.play[i] = Coefs::new(center * moved, q, self.rate);
        }
        self.stale = false;
    }

    /// Sierra sin aliasing (poly-BLEP) a la nota, con ruido para las consonantes.
    fn synth(&mut self) -> f32 {
        let step = 440.0 * 2f64.powf((self.note - 69.0) / 12.0) / self.rate;
        let t = self.phase;
        let mut saw = 2.0 * t - 1.0;
        if t < step {
            let x = t / step;
            saw -= x + x - x * x - 1.0;
        } else if t > 1.0 - step {
            let x = (t - 1.0) / step;
            saw -= x * x + x + x + 1.0;
        }
        self.phase = (t + step).fract();
        let white = next(&mut self.seed) as f32 / u32::MAX as f32 * 2.0 - 1.0;
        saw as f32 * (1.0 - self.noise) + white * self.noise
    }
}

impl Effect for Vocoder {
    fn set(&mut self, param: usize, value: f64) {
        let coef = |seconds: f64| (-1.0 / (seconds.max(1e-4) * self.rate)).exp() as f32;
        match param {
            0 => self.bands = (value.round() as usize).clamp(4, MOST_BANDS),
            1 => self.from = value.max(20.0),
            2 => self.to = value.max(40.0),
            3 => self.shift = value.clamp(-24.0, 24.0),
            4 => self.resonance = value.clamp(0.0, 1.0),
            5 => self.attack = coef(value),
            6 => self.release = coef(value),
            7 => self.noise = value.clamp(0.0, 1.0) as f32,
            8 => self.note = value,
            9 => self.output = 10f64.powf(value / 20.0) as f32,
            _ => self.side.track = value.round().max(0.0) as usize,
        }
        if param <= 4 {
            self.stale = true;
        }
    }

    fn key(&self) -> usize {
        self.side.track
    }

    fn listen(&mut self, l: &[f32], r: &[f32]) {
        self.side.listen(l, r);
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        if self.stale {
            self.design();
        }
        let n = self.bands;
        let outside = self.side.track > 0;
        let gain = self.output * LOUDNESS * (n as f32).sqrt();
        for i in 0..l.len() {
            let voice = 0.5 * (l[i] + r[i]);
            // La portadora: la otra pista (en silencio si no ha sonado en este bloque) o la propia.
            let carrier = if !outside {
                let x = self.synth();
                [x, x]
            } else if i < self.side.heard {
                [self.side.key[0][i], self.side.key[1][i]]
            } else {
                [0.0, 0.0]
            };
            let mut out = [0.0f32; 2];
            for b in 0..n {
                let heard = self.voice[b].tick(&self.listen[b], voice).abs();
                let level = &mut self.levels[b];
                let coef = if heard > *level { self.attack } else { self.release };
                *level = heard + (*level - heard) * coef;
                for side in 0..2 {
                    out[side] += self.carrier[side][b].tick(&self.play[b], carrier[side]) * *level;
                }
            }
            l[i] = out[0] * gain;
            r[i] = out[1] * gain;
        }
        self.side.done();
        for band in self.voice.iter_mut().chain(self.carrier.iter_mut().flatten()) {
            band.flush();
        }
        for level in &mut self.levels {
            if *level < 1e-15 {
                *level = 0.0;
            }
        }
    }

    fn reset(&mut self) {
        self.voice = [Band::default(); MOST_BANDS];
        self.carrier = [[Band::default(); MOST_BANDS]; 2];
        self.levels = [0.0; MOST_BANDS];
        self.side.done();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const RATE: f64 = 48000.0;
    /// Bandas, desde, hasta, desplazamiento, resonancia, ataque, caída, ruido, nota, salida y portadora.
    const BASE: [f64; 11] = [16.0, 120.0, 8000.0, 0.0, 0.5, 0.005, 0.05, 0.0, 57.0, 0.0, 0.0];

    fn vocoder(params: &[f64]) -> Vocoder {
        let mut v = Vocoder::new(RATE);
        for (i, x) in params.iter().enumerate() {
            v.set(i, *x);
        }
        v
    }

    /// Pasa `voice` en bloques de 128; con `carrier`, la portadora llega por la cadena lateral.
    fn run(v: &mut Vocoder, voice: impl Fn(usize) -> f32, carrier: Option<&dyn Fn(usize) -> f32>, frames: usize) -> Vec<f32> {
        let mut l: Vec<f32> = (0..frames).map(&voice).collect();
        let mut r = l.clone();
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            if let Some(carrier) = carrier {
                let c: Vec<f32> = (b * 128..b * 128 + l.len()).map(carrier).collect();
                v.listen(&c, &c);
            }
            v.process(l, r);
        }
        assert_eq!(l, r);
        l
    }

    /// Cuánto hay de esa frecuencia en los últimos 4800 (un número entero de vueltas para las que se miran).
    fn amplitude(x: &[f32], freq: f64) -> f64 {
        let x = &x[x.len() - 4800..];
        let (mut s, mut c) = (0.0, 0.0);
        for (i, v) in x.iter().enumerate() {
            let phase = TAU * freq * i as f64 / RATE;
            s += *v as f64 * phase.sin();
            c += *v as f64 * phase.cos();
        }
        2.0 * (s * s + c * c).sqrt() / x.len() as f64
    }

    fn noise() -> impl Fn(usize) -> f32 {
        |i| {
            let mut seed = (i as u32).wrapping_mul(2_654_435_761) | 1;
            next(&mut seed);
            next(&mut seed) as f32 / u32::MAX as f32 - 0.5
        }
    }

    #[test]
    fn without_voice_it_is_silent() {
        let out = run(&mut vocoder(&BASE), |_| 0.0, None, 9600);
        assert!(out.iter().all(|x| *x == 0.0));
    }

    #[test]
    fn its_own_synth_plays_the_note_shaped_by_the_voice() {
        // Con una voz que abre todas las bandas, sale la sierra de A3 (220 Hz): sus armónicos, y nada entre ellos.
        let out = run(&mut vocoder(&BASE), noise(), None, 48000);
        for harmonic in [440.0, 660.0, 880.0] {
            assert!(amplitude(&out, harmonic) > 10.0 * amplitude(&out, harmonic + 110.0), "{harmonic}");
        }
        assert!(out.iter().all(|x| x.is_finite() && x.abs() < 4.0));
    }

    #[test]
    fn each_band_follows_the_voice_and_the_shift_moves_it() {
        // La voz solo tiene 1 kHz: de la portadora (ruido), sale lo de alrededor de 1 kHz.
        let tone = |i: usize| 0.5 * (TAU * 1000.0 * i as f64 / RATE).sin() as f32;
        let mut params = BASE;
        params[10] = 1.0;
        let carrier = noise();
        let out = run(&mut vocoder(&params), tone, Some(&carrier), 48000);
        let around = |out: &[f32], freq: f64| (0..20).map(|k| amplitude(out, freq * (0.9 + 0.01 * k as f64))).sum::<f64>();
        assert!(around(&out, 1000.0) > 4.0 * around(&out, 2000.0), "{} {}", around(&out, 1000.0), around(&out, 2000.0));
        // Una octava arriba, sale alrededor de 2 kHz.
        params[3] = 12.0;
        let out = run(&mut vocoder(&params), tone, Some(&carrier), 48000);
        assert!(around(&out, 2000.0) > 4.0 * around(&out, 1000.0), "{} {}", around(&out, 2000.0), around(&out, 1000.0));
    }

    #[test]
    fn with_a_carrier_track_that_is_silent_nothing_comes_out() {
        let mut params = BASE;
        params[10] = 3.0;
        assert!(run(&mut vocoder(&params), noise(), None, 9600).iter().all(|x| *x == 0.0));
    }
}

