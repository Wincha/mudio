use super::{Effect, Smooth};
use crate::math::from_db;

const ATTACK: usize = 0;
const SUSTAIN: usize = 1;
const TIME: usize = 2;
const OUTPUT: usize = 3;
/// Lo más que sube o baja, en dB.
const MOST: f32 = 18.0;
/// Por debajo de esto es silencio: ahí no hay golpe ni cola que cambiar.
const QUIET: f32 = 1e-5;

/// Modelador de golpes: más o menos ataque y más o menos cola, sin umbral. Lo que cambia sale de comparar dos seguidores del
/// nivel, uno rápido y otro lento: en un golpe el rápido va por delante, y en la cola el lento se queda arriba.
pub struct Transient {
    rate: f64,
    params: [Smooth; 4],
    /// Sigue el nivel de cerca, y los otros dos tardan en subir y en bajar.
    level: f32,
    rises: f32,
    falls: f32,
    gain: f32,
    started: bool,
}

impl Transient {
    pub fn new(rate: f64) -> Self {
        Transient { rate, params: [0.0, 0.0, 0.02, 0.0].map(Smooth::new), level: 0.0, rises: 0.0, falls: 0.0, gain: 1.0, started: false }
    }
}

impl Effect for Transient {
    fn set(&mut self, param: usize, value: f64) {
        if let Some(p) = self.params.get_mut(param) {
            p.set(value, !self.started);
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        for p in &mut self.params {
            p.step(0.2);
        }
        let near = |seconds: f64| (1.0 - (-1.0 / (seconds * self.rate)).exp()) as f32;
        let time = self.params[TIME].now;
        let (up, down, slow_up, slow_down) = (near(0.0008), near(0.03), near(time), near(0.25));
        let (attack, sustain) = (self.params[ATTACK].now as f32, self.params[SUSTAIN].now as f32);
        let output = from_db(self.params[OUTPUT].now) as f32;
        // Baja enseguida: si no, lo que se le sube a una cola le llegaría al golpe siguiente.
        let (opens, closes) = (near(0.002), near(0.0002));
        for (l, r) in l.iter_mut().zip(r) {
            let x = l.abs().max(r.abs());
            self.level += (x - self.level) * if x > self.level { up } else { down };
            self.rises += (self.level - self.rises) * if self.level > self.rises { slow_up } else { down };
            self.falls += (self.level - self.falls) * if self.level > self.falls { up } else { slow_down };
            let level = self.level.max(QUIET);
            // Cuántos dB va por delante del que tarda en subir, y cuántos por detrás del que tarda en bajar.
            let hit = 8.686 * (level / self.rises.max(QUIET)).ln();
            let tail = 8.686 * (self.falls.max(QUIET) / level.max(x)).ln();
            let db = (attack * hit.max(0.0) + sustain * tail.max(0.0)).clamp(-MOST, MOST);
            let to = (db * 0.115_129_25).exp();
            self.gain += (to - self.gain) * if to > self.gain { opens } else { closes };
            let gain = self.gain * output;
            *l *= gain;
            *r *= gain;
        }
    }

    fn reset(&mut self) {
        (self.level, self.rises, self.falls, self.gain) = (0.0, 0.0, 0.0, 1.0);
        self.started = false;
    }
}
