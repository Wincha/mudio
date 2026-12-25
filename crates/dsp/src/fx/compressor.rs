//! Compresor: baja lo que pasa del umbral según la proporción, con rodilla, ataque, caída y ganancia de salida.
//! Puede escuchar otra pista (cadena lateral): entonces lo que manda es esa, como el bombo que hace bombear un bajo.

use super::{Effect, Side};
use crate::math::from_db;

/// Por debajo, silencio: no se calcula la curva.
const FLOOR: f32 = 1e-6;

pub struct Compressor {
    rate: f64,
    threshold: f64,
    ratio: f64,
    knee: f64,
    makeup: f32,
    attack: f64,
    release: f64,
    side: Side,
    /// Cuánto se baja ahora, en dB, y lo más desde que se preguntó.
    reduction: f64,
    most: f64,
}

impl Compressor {
    pub fn new(rate: f64) -> Self {
        let mut c = Compressor {
            rate, threshold: -18.0, ratio: 4.0, knee: 6.0, makeup: 1.0, attack: 0.0, release: 0.0, side: Side::new(),
            reduction: 0.0, most: 0.0,
        };
        c.set(2, 0.01);
        c.set(3, 0.15);
        c
    }

    /// Cuánto hay que bajar una señal de ese nivel, en dB.
    fn wanted(&self, level: f32) -> f64 {
        if level < FLOOR {
            return 0.0;
        }
        let x = 20.0 * (level as f64).log10();
        let (t, w, slope) = (self.threshold, self.knee, 1.0 - 1.0 / self.ratio);
        let over = x - t;
        if 2.0 * over <= -w {
            0.0
        } else if 2.0 * over.abs() <= w {
            slope * (over + w / 2.0).powi(2) / (2.0 * w)
        } else {
            slope * over
        }
    }
}

impl Effect for Compressor {
    fn set(&mut self, param: usize, value: f64) {
        let coef = |seconds: f64| (-1.0 / (seconds.max(1e-5) * self.rate)).exp();
        match param {
            0 => self.threshold = value,
            1 => self.ratio = value.max(1.0),
            2 => self.attack = coef(value),
            3 => self.release = coef(value),
            4 => self.knee = value.max(0.0),
            5 => self.makeup = from_db(value) as f32,
            6 => self.side.track = value.round().max(0.0) as usize,
            _ => self.side.cut_below(value, self.rate),
        }
    }

    fn key(&self) -> usize {
        self.side.track
    }

    fn listen(&mut self, l: &[f32], r: &[f32]) {
        self.side.listen(l, r);
    }

    fn meter(&mut self) -> f32 {
        std::mem::take(&mut self.most) as f32
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.side.begin(l, r);
        for i in 0..l.len() {
            let level = self.side.level(i, l[i], r[i]);
            let wanted = self.wanted(level);
            // Sin nada que bajar no hace falta la cuenta.
            if wanted == 0.0 && self.reduction < 1e-6 {
                self.reduction = 0.0;
                l[i] *= self.makeup;
                r[i] *= self.makeup;
                continue;
            }
            let coef = if wanted > self.reduction { self.attack } else { self.release };
            self.reduction = wanted + (self.reduction - wanted) * coef;
            self.most = self.most.max(self.reduction);
            let gain = (from_db(-self.reduction) as f32) * self.makeup;
            l[i] *= gain;
            r[i] *= gain;
        }
        self.side.done();
    }

    fn reset(&mut self) {
        self.reduction = 0.0;
        self.side.done();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;
    /// Umbral, proporción, ataque, caída, rodilla, salida y pista.
    const BASE: [f64; 7] = [-18.0, 4.0, 0.001, 0.1, 0.0, 0.0, 0.0];

    fn compressor(params: &[f64]) -> Compressor {
        let mut c = Compressor::new(RATE);
        for (i, v) in params.iter().enumerate() {
            c.set(i, *v);
        }
        c
    }

    /// Pasa `input` en bloques de 128; con `key`, eso es lo que oye por la cadena lateral.
    fn run(c: &mut Compressor, input: impl Fn(usize) -> f32, key: Option<&dyn Fn(usize) -> f32>, frames: usize) -> Vec<f32> {
        let mut l: Vec<f32> = (0..frames).map(&input).collect();
        let mut r = l.clone();
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            if let Some(key) = key {
                let k: Vec<f32> = (b * 128..b * 128 + l.len()).map(key).collect();
                c.listen(&k, &k);
            }
            c.process(l, r);
        }
        assert_eq!(l, r);
        l
    }

    fn db(x: f32) -> f64 {
        20.0 * (x.abs() as f64).log10()
    }

    #[test]
    fn above_the_threshold_it_goes_down_by_the_ratio() {
        // A -6 dB, 12 por encima del umbral: con 4:1 salen 3, así que baja 9.
        let out = run(&mut compressor(&BASE), |_| 0.5, None, 48000);
        assert!((db(out[47999]) - (-18.0 + (db(0.5) + 18.0) / 4.0)).abs() < 0.001, "{}", db(out[47999]));
        // Por debajo, tal cual; con salida, más alto.
        let quiet = run(&mut compressor(&BASE), |_| 0.05, None, 4800);
        assert_eq!(quiet[4799], 0.05);
        let up = run(&mut compressor(&[-18.0, 4.0, 0.001, 0.1, 0.0, 6.0, 0.0]), |_| 0.05, None, 4800);
        assert!((db(up[4799]) - (db(0.05) + 6.0)).abs() < 0.01);
        // Con 1:1 no hace nada.
        let flat = run(&mut compressor(&[-18.0, 1.0, 0.001, 0.1, 0.0, 0.0, 0.0]), |_| 0.5, None, 4800);
        assert_eq!(flat[4799], 0.5);
    }

    #[test]
    fn the_knee_starts_before_the_threshold() {
        let at = |knee: f64, level: f32| db(run(&mut compressor(&[-18.0, 4.0, 0.001, 0.1, knee, 0.0, 0.0]), |_| level, None, 9600)[9599]) - db(level);
        let threshold = 10f32.powf(-18.0 / 20.0);
        assert!(at(0.0, threshold).abs() < 0.01);
        // Con 6 dB de rodilla, en el umbral ya baja (1 - 1/4) · 3² / 12 dB.
        assert!((at(6.0, threshold) - -0.5625).abs() < 0.01, "{}", at(6.0, threshold));
        // Y fuera de la rodilla, como sin ella.
        assert!((at(6.0, 0.5) - at(0.0, 0.5)).abs() < 0.01);
    }

    #[test]
    fn attack_and_release_take_their_time() {
        // De silencio a -6 dB, que con 4:1 baja tres cuartos de lo que pasa del umbral: con 10 ms de ataque, a los
        // 10 ms lleva casi dos tercios.
        let full = 0.75 * (db(0.5) + 18.0);
        let mut c = compressor(&[-18.0, 4.0, 0.01, 0.1, 0.0, 0.0, 0.0]);
        let out = run(&mut c, |i| if i < 4800 { 0.0 } else { 0.5 }, None, 4800 + 48000);
        let reduction = |i: usize| db(0.5) - db(out[i]);
        assert!((reduction(4800 + 480) - full * (1.0 - (-1f64).exp())).abs() < 0.02, "{}", reduction(4800 + 480));
        assert!((reduction(4800 + 24000) - full).abs() < 0.001, "{}", reduction(4800 + 24000));
        // Al bajar, la caída de 100 ms tarda en soltar.
        let out = run(&mut c, |_| 0.05, None, 9600);
        let held = db(0.05) - db(out[4799]);
        assert!((held - full * (-1f64).exp()).abs() < 0.02, "{held}");
    }

    #[test]
    fn the_meter_shows_the_most_it_went_down_since_it_was_read() {
        let mut c = compressor(&BASE);
        run(&mut c, |i| if i < 24000 { 0.5 } else { 0.25 }, None, 48000);
        // Lo más fue con 0,5, aunque ahora baje menos.
        let meter = c.meter() as f64;
        assert!((meter - 0.75 * (db(0.5) + 18.0)).abs() < 0.01, "{meter}");
        assert_eq!(c.meter(), 0.0);
    }

    #[test]
    fn with_a_side_chain_the_other_track_decides() {
        // Un bajo flojo, que solo no se toca, baja cuando suena el bombo.
        let key = |i: usize| if (i / 12000) % 2 == 0 { 0.9 } else { 0.0 };
        let mut c = compressor(&[-30.0, 10.0, 0.001, 0.01, 0.0, 0.0, 1.0]);
        let out = run(&mut c, |_| 0.1, Some(&key), 48000);
        assert!(db(out[11000]) < db(0.1) - 20.0, "{}", db(out[11000]));
        assert!((out[23999] - 0.1).abs() < 0.001, "{}", out[23999]);
        // Si la pista que escucha no suena en el bloque, no baja.
        let mut c = compressor(&[-30.0, 10.0, 0.001, 0.05, 0.0, 0.0, 1.0]);
        assert_eq!(run(&mut c, |_| 0.9, None, 4800)[4799], 0.9);
    }
}
