//! Phaser: filtros paso todo en cadena, con su frecuencia movida por un LFO entre dos. Sumado a la señal original
//! (la mezcla), cada pareja de etapas hace un hueco que sube y baja.

use super::Effect;
use std::f64::consts::{PI, TAU};

const MAX_STAGES: usize = 12;
/// Cada cuántas muestras se recalculan los filtros.
const CHUNK: usize = 16;

pub struct Phaser {
    rate: f64,
    speed: f64,
    phase: f64,
    depth: f64,
    from: f64,
    to: f64,
    stages: usize,
    feedback: f32,
    spread: f64,
    /// Lo que guarda cada etapa, y lo último que salió de cada lado.
    z: [[f32; MAX_STAGES]; 2],
    last: [f32; 2],
}

impl Phaser {
    pub fn new(rate: f64) -> Self {
        Phaser {
            rate, speed: 0.3 / rate, phase: 0.0, depth: 0.8, from: 200.0, to: 4000.0, stages: 6, feedback: 0.5, spread: 0.5,
            z: [[0.0; MAX_STAGES]; 2], last: [0.0; 2],
        }
    }

    /// El coeficiente de las etapas de un lado: su desfase es de 90 grados en la frecuencia que toca.
    fn coef(&self, side: usize) -> f32 {
        let lfo = (TAU * (self.phase + side as f64 * self.spread * 0.5)).sin();
        let freq = (self.from * (self.to / self.from).powf(0.5 + 0.5 * self.depth * lfo)).clamp(10.0, 0.45 * self.rate);
        let t = (PI * freq / self.rate).tan();
        ((t - 1.0) / (t + 1.0)) as f32
    }
}

impl Effect for Phaser {
    fn set(&mut self, param: usize, value: f64) {
        match param {
            0 => self.speed = value.max(0.0) / self.rate,
            1 => self.depth = value.clamp(0.0, 1.0),
            2 => self.from = value.max(10.0),
            3 => self.to = value.max(10.0),
            4 => self.stages = ((value.round() as usize) / 2 * 2).clamp(2, MAX_STAGES),
            5 => self.feedback = value.clamp(-0.95, 0.95) as f32,
            _ => self.spread = value.clamp(0.0, 1.0),
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let length = l.len();
            for (side, x) in [l, r].into_iter().enumerate() {
                let a = self.coef(side);
                let z = &mut self.z[side][..self.stages];
                let mut last = self.last[side];
                for x in x.iter_mut() {
                    let mut y = *x + last * self.feedback;
                    for z in z.iter_mut() {
                        let out = a * y + *z;
                        *z = y - a * out;
                        y = out;
                    }
                    last = y;
                    *x = y;
                }
                self.last[side] = last;
            }
            self.phase = (self.phase + self.speed * length as f64).fract();
        }
        // Los números diminutos hacen que el procesador vaya cien veces más lento.
        for z in self.z.iter_mut().flatten().chain(&mut self.last) {
            if z.abs() < 1e-15 {
                *z = 0.0;
            }
        }
    }

    fn reset(&mut self) {
        self.z = [[0.0; MAX_STAGES]; 2];
        self.last = [0.0; 2];
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    #[test]
    fn two_stages_leave_a_hole_where_they_turn_half_a_cycle() {
        // Quieto en 1 kHz (de 1 a 1 kHz, sin LFO) y sin resonancia.
        let run = |freq: f64, stages: f64| {
            let mut p = Phaser::new(RATE);
            for (i, v) in [0.3, 0.0, 1000.0, 1000.0, stages, 0.0, 0.0].into_iter().enumerate() {
                p.set(i, v);
            }
            let x: Vec<f32> = (0..48000).map(|i| (TAU * freq * i as f64 / RATE).sin() as f32).collect();
            let (mut l, mut r) = (x.clone(), x.clone());
            for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
                p.process(l, r);
            }
            let sum: Vec<f32> = x.iter().zip(&l).map(|(x, y)| x + y).collect();
            (rms(&l[24000..]) / rms(&x[24000..]), rms(&sum[24000..]) / rms(&x[24000..]))
        };
        // Solo, deja pasar todo; con la original, se anula en 1 kHz y no lejos de allí.
        let (alone, mixed) = run(1000.0, 2.0);
        assert!((alone - 1.0).abs() < 0.01, "{alone}");
        assert!(mixed < 0.01, "{mixed}");
        let (_, far) = run(100.0, 2.0);
        assert!(far > 1.5, "{far}");
        // Con cuatro etapas, en 1 kHz ya no hay hueco: dan la vuelta entera.
        let (_, four) = run(1000.0, 4.0);
        assert!(four > 1.9, "{four}");
    }

    #[test]
    fn the_sweep_moves_the_hole_and_the_sides_apart() {
        let mut p = Phaser::new(RATE);
        for (i, v) in [1.0, 1.0, 200.0, 4000.0, 6.0, 0.6, 1.0].into_iter().enumerate() {
            p.set(i, v);
        }
        let mut l: Vec<f32> = (0..48000).map(|i| (TAU * 700.0 * i as f64 / RATE).sin() as f32 * 0.5).collect();
        let mut r = l.clone();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            p.process(l, r);
        }
        assert!(l != r);
        assert!(l.iter().chain(&r).all(|x| x.is_finite() && x.abs() < 2.0));
    }
}
