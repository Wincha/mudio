//! Compresor de tres bandas: cada una baja lo que pasa de su umbral y, si se quiere, sube lo que no llega a otro. Las bandas se
//! parten con filtros de 24 dB por octava que, sin nada que comprimir, vuelven a sumar lo que había.

use super::Effect;
use crate::synth::{Output, Svf};
use std::f64::consts::{PI, SQRT_2};

const BANDS: usize = 3;
// Los comunes y, detrás, los de cada banda, en el orden de `effects.ts`.
const CROSS_LOW: usize = 0;
const CROSS_HIGH: usize = 1;
const AMOUNT: usize = 2;
const SOLO: usize = 3;
const FIRST: usize = 4;
const THRESHOLD: usize = 0;
const RATIO: usize = 1;
const BELOW: usize = 2;
const LIFT: usize = 3;
const ATTACK: usize = 4;
const RELEASE: usize = 5;
const GAIN: usize = 6;
const PER_BAND: usize = 7;
const PARAMS: usize = FIRST + BANDS * PER_BAND;

/// Cada cuántas muestras se decide cuánto sube o baja cada banda.
const STEP: usize = 16;
/// Lo más largo que puede ser un trozo.
const CHUNK: usize = 128;
/// Rodilla, y lo más que se sube lo flojo, en dB.
const KNEE: f64 = 6.0;
const HIGHEST: f64 = 30.0;
/// Segundos que el nivel de cada banda aguanta entre dos picos: si no, bajaría en cada vuelta de la onda.
const HOLD: [f64; BANDS] = [0.15, 0.03, 0.01];

#[derive(Default)]
struct Band {
    level: f32,
    /// Lo que sube o baja ahora, en dB, y la ganancia al final del último tramo.
    change: f64,
    gain: Option<f32>,
}

pub struct Multiband {
    rate: f64,
    params: [f64; PARAMS],
    /// Partir en el primer corte; lo de arriba, en el segundo; y girar los graves lo mismo que gira ese.
    low: [Svf; 2],
    rest: [Svf; 2],
    mid: [Svf; 2],
    high: [Svf; 2],
    turn: Svf,
    corners: [f32; 2],
    bands: [Band; BANDS],
    most: f64,
}

/// Dos seguidos: 24 dB por octava, y las dos mitades suman sin huecos.
fn twice(filters: &mut [Svf; 2], [l, r]: [&mut [f32]; 2], g: f32, output: Output) {
    for f in filters {
        f.process([&mut *l, &mut *r], g, SQRT_2 as f32, output);
    }
}

impl Multiband {
    pub fn new(rate: f64) -> Self {
        let mut m = Multiband {
            rate, params: [0.0; PARAMS], low: Default::default(), rest: Default::default(), mid: Default::default(), high: Default::default(),
            turn: Svf::default(), corners: [0.0; 2], bands: Default::default(), most: 0.0,
        };
        for (param, value) in [(CROSS_LOW, 150.0), (CROSS_HIGH, 2500.0), (AMOUNT, 1.0)] {
            m.set(param, value);
        }
        for band in 0..BANDS {
            for (param, value) in [(THRESHOLD, -20.0), (RATIO, 1.0), (BELOW, -40.0), (LIFT, 1.0), (ATTACK, 0.01), (RELEASE, 0.15)] {
                m.set(FIRST + band * PER_BAND + param, value);
            }
        }
        m
    }
}

/// Cuánto sube (o baja, en negativo) una banda con ese nivel, en dB.
fn wanted(p: &[f64], level: f32) -> f64 {
    let x = 20.0 * (level.max(1e-6) as f64).log10();
    // Con rodilla, cuánto pasa de cero.
    let over = |x: f64| if x <= -KNEE / 2.0 { 0.0 } else if x < KNEE / 2.0 { (x + KNEE / 2.0).powi(2) / (2.0 * KNEE) } else { x };
    let down = over(x - p[THRESHOLD]) * (1.0 - 1.0 / p[RATIO].max(1.0));
    let up = over(p[BELOW] - x) * (1.0 - 1.0 / p[LIFT].max(1.0));
    // Lo que ya casi es silencio se queda como está: ahí solo hay ruido.
    up.min(HIGHEST) * ((x + 90.0) / 20.0).clamp(0.0, 1.0) - down
}

impl Effect for Multiband {
    fn set(&mut self, param: usize, value: f64) {
        self.params[param] = value;
        if param <= CROSS_HIGH {
            // El de arriba, siempre por encima.
            let [a, b] = [self.params[CROSS_LOW], self.params[CROSS_HIGH].max(self.params[CROSS_LOW] * 1.5)];
            self.corners = [a, b].map(|f| (PI * f.min(self.rate * 0.45) / self.rate).tan() as f32);
        }
    }

    fn meter(&mut self) -> f32 {
        std::mem::take(&mut self.most) as f32
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let [first, second] = self.corners;
        let solo = self.params[SOLO] as usize;
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let n = l.len();
            let mut split = [[[0.0f32; CHUNK]; 2]; BANDS];
            let [low, mid, high] = &mut split;
            for band in [&mut *low, &mut *mid] {
                band[0][..n].copy_from_slice(l);
                band[1][..n].copy_from_slice(r);
            }
            fn sides(band: &mut [[f32; CHUNK]; 2], n: usize) -> [&mut [f32]; 2] {
                let [l, r] = band;
                [&mut l[..n], &mut r[..n]]
            }
            twice(&mut self.low, sides(low, n), first, Output::Low);
            twice(&mut self.rest, sides(mid, n), first, Output::High);
            *high = *mid;
            twice(&mut self.mid, sides(mid, n), second, Output::Low);
            twice(&mut self.high, sides(high, n), second, Output::High);
            // El segundo corte gira la fase de lo que parte: los graves, que no pasan por él, giran igual.
            let before = *low;
            self.turn.process(sides(low, n), second, SQRT_2 as f32, Output::Notch);
            for (side, before) in low.iter_mut().zip(before) {
                side.iter_mut().zip(before).for_each(|(x, was)| *x = 2.0 * *x - was);
            }

            l.fill(0.0);
            r.fill(0.0);
            for (i, (band, wave)) in self.bands.iter_mut().zip(&split).enumerate() {
                let p = &self.params[FIRST + i * PER_BAND..][..PER_BAND];
                let hold = (-1.0 / (HOLD[i] * self.rate)).exp() as f32;
                let heard = solo == 0 || solo == i + 1;
                for at in (0..n).step_by(STEP) {
                    let end = (at + STEP).min(n);
                    for (a, b) in wave[0][at..end].iter().zip(&wave[1][at..end]) {
                        band.level = a.abs().max(b.abs()).max(band.level * hold);
                    }
                    let to = wanted(p, band.level) * self.params[AMOUNT];
                    let time = if to < band.change { p[ATTACK] } else { p[RELEASE] };
                    band.change = to + (band.change - to) * (-((end - at) as f64) / (time.max(1e-5) * self.rate)).exp();
                    self.most = self.most.max(-band.change);
                    let gain = 10f64.powf((band.change + p[GAIN]) / 20.0) as f32;
                    let from = band.gain.replace(gain).unwrap_or(gain);
                    if !heard {
                        continue;
                    }
                    let grow = (gain - from) / (end - at) as f32;
                    for (out, wave) in [&mut *l, &mut *r].into_iter().zip(wave) {
                        for (k, (y, x)) in out[at..end].iter_mut().zip(&wave[at..end]).enumerate() {
                            *y += x * (from + grow * (k + 1) as f32);
                        }
                    }
                }
                if band.level < 1e-9 {
                    band.level = 0.0;
                }
            }
        }
    }

    fn reset(&mut self) {
        let params = self.params;
        *self = Multiband::new(self.rate);
        for (i, value) in params.into_iter().enumerate() {
            self.set(i, value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const RATE: f64 = 48000.0;

    fn of(changes: &[(usize, f64)]) -> Multiband {
        let mut m = Multiband::new(RATE);
        for &(i, x) in changes {
            m.set(i, x);
        }
        m
    }
    const fn band(n: usize, param: usize) -> usize {
        FIRST + n * PER_BAND + param
    }
    /// Medio segundo de un seno, ya asentado: lo que sale entre lo que entra, en dB.
    fn change(m: &mut Multiband, freq: f64, level: f64) -> f64 {
        let mut l: Vec<f32> = (0..72000).map(|i| (level * (TAU * freq * i as f64 / RATE).sin()) as f32).collect();
        let mut r = l.clone();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            m.process(l, r);
        }
        assert_eq!(l, r);
        let rms = (l[48000..].iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / 24000.0).sqrt();
        20.0 * (rms * SQRT_2 / level).log10()
    }

    #[test]
    fn untouched_it_adds_up_to_what_was_there() {
        for freq in [30.0, 100.0, 150.0, 220.0, 700.0, 1800.0, 2500.0, 3500.0, 9000.0, 16000.0] {
            let d = change(&mut of(&[]), freq, 0.5);
            assert!(d.abs() < 0.03, "{freq}: {d}");
        }
    }

    #[test]
    fn each_band_minds_its_own() {
        // Solo los graves comprimen: a -6 dB, 14 por encima, con 4:1 bajan 10,5.
        let bass = [(band(0, RATIO), 4.0)];
        assert!((change(&mut of(&bass), 50.0, 0.5012) + 10.5).abs() < 0.5, "{}", change(&mut of(&bass), 50.0, 0.5012));
        assert!(change(&mut of(&bass), 1000.0, 0.5).abs() < 0.05 && change(&mut of(&bass), 8000.0, 0.5).abs() < 0.05);
        // Y la ganancia de cada una es suya.
        let up = [(band(2, GAIN), 6.0)];
        assert!((change(&mut of(&up), 10000.0, 0.1) - 6.0).abs() < 0.1 && change(&mut of(&up), 300.0, 0.1).abs() < 0.05);
    }

    #[test]
    fn what_is_quiet_comes_up_but_not_the_silence() {
        let lift = [(band(1, LIFT), 4.0)];
        // A -60 dB, 20 por debajo: con 4:1 sube 15.
        assert!((change(&mut of(&lift), 700.0, 0.001) - 15.0).abs() < 0.2);
        assert!(change(&mut of(&lift), 700.0, 0.1).abs() < 0.05);
        assert!(change(&mut of(&lift), 700.0, 1e-5) < 0.5);
    }

    #[test]
    fn the_amount_scales_it_and_the_solo_leaves_one() {
        assert!((change(&mut of(&[(band(0, RATIO), 4.0), (AMOUNT, 0.5)]), 50.0, 0.5012) + 5.25).abs() < 0.2);
        assert!(change(&mut of(&[(SOLO, 1.0)]), 50.0, 0.5).abs() < 0.2);
        assert!(change(&mut of(&[(SOLO, 1.0)]), 2000.0, 0.5) < -50.0);
        assert!(change(&mut of(&[(SOLO, 3.0)]), 50.0, 0.5) < -80.0);
    }

    #[test]
    fn it_takes_its_time_and_shows_the_most_it_went_down() {
        let mut m = of(&[(band(1, RATIO), 4.0), (band(1, ATTACK), 0.1)]);
        let mut out = Vec::new();
        for b in 0..100 {
            let mut l: Vec<f32> = (0..128).map(|i| (0.5012 * (TAU * 700.0 * (b * 128 + i) as f64 / RATE).sin()) as f32).collect();
            let mut r = l.clone();
            m.process(&mut l, &mut r);
            out.push(l.iter().fold(0.0f32, |a, x| a.max(x.abs())));
        }
        assert!(out[3] > 0.4 && out[99] < 0.25);
        assert!((5.0..10.6).contains(&m.meter()) && m.meter() == 0.0);
    }

    #[test]
    fn crossed_corners_and_silence_do_no_harm() {
        let mut m = of(&[(CROSS_LOW, 1000.0), (CROSS_HIGH, 1000.0), (band(0, LIFT), 10.0), (band(2, LIFT), 10.0)]);
        let (mut l, mut r) = (vec![0.0; 9600], vec![0.0; 9600]);
        m.process(&mut l, &mut r);
        assert!(l.iter().all(|x| *x == 0.0));
        assert!(change(&mut m, 1000.0, 0.5).abs() < 0.05);
        m.reset();
        assert!(m.bands[0].gain.is_none());
    }

    #[test]
    #[ignore]
    fn cost() {
        let mut m = of(&[(band(0, RATIO), 4.0), (band(1, RATIO), 4.0), (band(2, RATIO), 4.0)]);
        let mut l: Vec<f32> = (0..480_000).map(|i| ((i * 7919) % 2000) as f32 / 2000.0 - 0.5).collect();
        let mut r = l.clone();
        let start = std::time::Instant::now();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            m.process(l, r);
        }
        eprintln!("multibanda: {:.2} % de un núcleo", start.elapsed().as_secs_f64() * 10.0);
    }
}
