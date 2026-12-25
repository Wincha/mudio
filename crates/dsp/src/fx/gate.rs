//! Puerta de ruido: deja pasar lo que supera el umbral y baja lo demás. Escuchando otra pista, se abre cuando suena
//! esa: un fondo que solo se oye con cada golpe de charles, o un bajo que solo suena con el bombo.

use super::{Effect, Side};
use crate::math::from_db;

/// Para cerrarse, el nivel tiene que bajar esto por debajo del umbral, en dB: así no tiembla en el borde.
const HYSTERESIS: f64 = 4.0;
/// Lo que tarda el detector en olvidar un pico, en segundos: sin esto, cada paso por cero de un grave la cerraría.
const MEMORY: f64 = 0.01;

pub struct Gate {
    rate: f64,
    open_at: f32,
    close_at: f32,
    /// Cuánto se abre y se cierra en cada muestra.
    attack: f32,
    release: f32,
    /// Muestras que sigue abierta después de bajar del umbral.
    hold: usize,
    /// Lo que deja pasar cerrada.
    floor: f32,
    side: Side,
    level: f32,
    decay: f32,
    open: bool,
    held: usize,
    /// De 0, cerrada, a 1, abierta.
    openness: f32,
    /// La ganancia más baja desde que se preguntó.
    lowest: f32,
}

impl Gate {
    pub fn new(rate: f64) -> Self {
        let mut g = Gate {
            rate, open_at: 0.0, close_at: 0.0, attack: 1.0, release: 1.0, hold: 0, floor: 0.0, side: Side::new(), level: 0.0,
            decay: (-1.0 / (MEMORY * rate)).exp() as f32, open: false, held: 0, openness: 0.0, lowest: 1.0,
        };
        for (param, value) in [-40.0, 0.0005, 0.05, 0.1, -80.0].into_iter().enumerate() {
            g.set(param, value);
        }
        g
    }
}

impl Effect for Gate {
    fn set(&mut self, param: usize, value: f64) {
        let linear = |db: f64| from_db(db) as f32;
        let step = |seconds: f64| (1.0 / (seconds * self.rate).max(1.0)) as f32;
        match param {
            0 => {
                self.open_at = linear(value);
                self.close_at = linear(value - HYSTERESIS);
            }
            1 => self.attack = step(value),
            2 => self.hold = (value.max(0.0) * self.rate) as usize,
            3 => self.release = step(value),
            // Del todo cerrada desde -80 dB.
            4 => self.floor = if value <= -80.0 { 0.0 } else { linear(value.min(0.0)) },
            5 => self.side.track = value.round().max(0.0) as usize,
            _ => self.side.cut_below(value, self.rate),
        }
    }

    fn key(&self) -> usize {
        self.side.track
    }

    fn listen(&mut self, l: &[f32], r: &[f32]) {
        self.side.listen(l, r);
    }

    /// Del todo cerrada, el fondo de la escala: 80 dB.
    fn meter(&mut self) -> f32 {
        let gain = std::mem::replace(&mut self.lowest, 1.0);
        if gain >= 1.0 { 0.0 } else { (-20.0 * gain.max(1e-4).log10()).min(80.0) }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.side.begin(l, r);
        for i in 0..l.len() {
            self.level = self.side.level(i, l[i], r[i]).max(self.level * self.decay);
            if self.level >= self.open_at || (self.open && self.level >= self.close_at) {
                self.open = true;
                self.held = self.hold;
            } else if self.held > 0 {
                self.held -= 1;
            } else {
                self.open = false;
            }
            self.openness = if self.open { (self.openness + self.attack).min(1.0) } else { (self.openness - self.release).max(0.0) };
            if self.openness < 1.0 {
                let gain = self.floor + (1.0 - self.floor) * self.openness;
                self.lowest = self.lowest.min(gain);
                l[i] *= gain;
                r[i] *= gain;
            }
        }
        self.side.done();
        if self.level < 1e-15 {
            self.level = 0.0;
        }
    }

    fn reset(&mut self) {
        (self.level, self.open, self.held, self.openness) = (0.0, false, 0, 0.0);
        self.side.done();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;
    /// Umbral, ataque, espera, caída, rango y pista.
    const BASE: [f64; 6] = [-20.0, 0.0001, 0.0, 0.01, -80.0, 0.0];

    fn gate(params: &[f64]) -> Gate {
        let mut g = Gate::new(RATE);
        for (i, v) in params.iter().enumerate() {
            g.set(i, *v);
        }
        g
    }

    /// Pasa `input` en bloques de 128; con `key`, eso es lo que oye por la cadena lateral.
    fn run(params: &[f64], input: impl Fn(usize) -> f32, key: Option<&dyn Fn(usize) -> f32>, frames: usize) -> Vec<f32> {
        run_on(&mut gate(params), input, key, frames)
    }

    fn run_on(g: &mut Gate, input: impl Fn(usize) -> f32, key: Option<&dyn Fn(usize) -> f32>, frames: usize) -> Vec<f32> {
        let mut l: Vec<f32> = (0..frames).map(&input).collect();
        let mut r = l.clone();
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            if let Some(key) = key {
                let k: Vec<f32> = (b * 128..b * 128 + l.len()).map(key).collect();
                g.listen(&k, &k);
            }
            g.process(l, r);
        }
        assert_eq!(l, r);
        l
    }

    /// Fuerte hasta `at` y flojo después.
    fn fall(at: usize, loud: f32, quiet: f32) -> impl Fn(usize) -> f32 {
        move |i| if i < at { loud } else { quiet }
    }

    #[test]
    fn it_opens_above_the_threshold_and_closes_below() {
        let out = run(&BASE, fall(4800, 0.5, 0.02), None, 9600);
        assert!(out[..4800].iter().skip(10).all(|x| *x == 0.5));
        // El detector tarda unos 21 ms en bajar de 0,5 a -24 dB, y la caída, 10 ms más.
        assert!(out[4800..5700].iter().all(|x| *x == 0.02));
        assert!(out[7000..].iter().all(|x| *x == 0.0));
        // Lo flojo solo no la abre nunca.
        assert!(run(&BASE, |_| 0.02, None, 4800).iter().all(|x| *x == 0.0));
    }

    #[test]
    fn the_hold_keeps_it_open_and_the_range_lets_some_through() {
        let out = run(&[-20.0, 0.0001, 0.05, 0.01, -12.0, 0.0], fall(4800, 0.5, 0.02), None, 9600);
        // 21 ms del detector y 50 de espera: hasta la muestra 8194 sigue abierta, y 480 después, cerrada.
        assert_eq!(out[8100], 0.02);
        let floor = 10f32.powf(-12.0 / 20.0);
        assert!((out[9200] - 0.02 * floor).abs() < 1e-7, "{}", out[9200]);
    }

    #[test]
    fn the_meter_shows_how_closed_it_went() {
        let mut g = gate(&[-20.0, 0.0001, 0.0, 0.01, -12.0, 0.0]);
        run_on(&mut g, |_| 0.01, None, 4800);
        let closed = g.meter();
        assert!((closed - 12.0).abs() < 1e-4, "{closed}");
        // Abierta del todo, nada; al abrirse, algo.
        run_on(&mut g, |_| 0.5, None, 4800);
        assert!(g.meter() > 0.0);
        run_on(&mut g, |_| 0.5, None, 4800);
        assert_eq!(g.meter(), 0.0);
        // Del todo cerrada, el fondo de la escala.
        let mut g = gate(&BASE);
        run_on(&mut g, |_| 0.01, None, 4800);
        assert_eq!(g.meter(), 80.0);
    }

    #[test]
    fn between_both_thresholds_it_stays_as_it_was() {
        // -22 dB: abierta sigue abierta, cerrada sigue cerrada.
        let out = run(&BASE, fall(2400, 0.5, 0.08), None, 48000);
        assert_eq!(out[47999], 0.08);
        assert!(run(&BASE, |_| 0.08, None, 4800).iter().all(|x| *x == 0.0));
    }

    #[test]
    fn with_a_side_chain_the_other_track_opens_it() {
        // El fondo, flojo, solo suena mientras suena la otra pista.
        let key = |i: usize| if (i / 12000) % 2 == 0 { 0.9 } else { 0.0 };
        let out = run(&[-20.0, 0.0001, 0.0, 0.01, -80.0, 1.0], |_| 0.05, Some(&key), 48000);
        assert_eq!(out[6000], 0.05);
        assert_eq!(out[20000], 0.0);
        assert_eq!(out[30000], 0.05);
        // Si la otra pista no suena en el bloque, cerrada.
        assert!(run(&[-20.0, 0.0001, 0.0, 0.01, -80.0, 1.0], |_| 0.9, None, 4800).iter().all(|x| *x == 0.0));
    }
}
