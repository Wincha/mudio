//! Chorus y flanger: la señal un poco retrasada, con el retraso movido por un LFO. El chorus junta varias voces;
//! el flanger, una sola y más corta, que vuelve a entrar en la línea (resonancia).

use super::{Effect, Smooth};
use std::f64::consts::TAU;

/// Tiempo en que un mando llega a su sitio, en segundos: moverlo no suena a saltos.
const GLIDE: f64 = 0.02;
/// Lo más corto que se acerca el flanger.
const SHORTEST: f64 = 0.0001;

/// Línea de retardo estéreo que se lee entre dos muestras.
struct Line {
    data: [Vec<f32>; 2],
    mask: usize,
    /// Donde va la muestra de ahora.
    pos: usize,
}

impl Line {
    fn new(seconds: f64, rate: f64) -> Self {
        let size = ((seconds * rate) as usize + 4).next_power_of_two();
        Line { data: [vec![0.0; size], vec![0.0; size]], mask: size - 1, pos: 0 }
    }

    /// Lo que entró hace `delay` muestras (al menos una).
    fn read(&self, side: usize, delay: f64) -> f32 {
        let at = (self.pos + self.data[0].len()) as f64 - delay.max(1.0);
        let i = at.floor();
        let frac = (at - i) as f32;
        let i = i as usize;
        let d = &self.data[side];
        let a = d[i & self.mask];
        a + (d[(i + 1) & self.mask] - a) * frac
    }

    fn write(&mut self, l: f32, r: f32) {
        self.data[0][self.pos] = l;
        self.data[1][self.pos] = r;
        self.pos = (self.pos + 1) & self.mask;
    }

    fn clear(&mut self) {
        self.data.iter_mut().for_each(|d| d.fill(0.0));
    }
}

/// Lo común: el LFO, cuánto se separan los lados y los mandos que se mueven poco a poco.
struct Sweep {
    rate: f64,
    /// Vueltas por muestra.
    speed: f64,
    phase: f64,
    spread: f64,
    started: bool,
    glide: f64,
}

impl Sweep {
    fn new(rate: f64, hertz: f64) -> Self {
        Sweep { rate, speed: hertz / rate, phase: 0.0, spread: 0.0, started: false, glide: 1.0 - (-1.0 / (GLIDE * rate)).exp() }
    }

    /// Antes de que suene nada, los mandos llegan de golpe.
    fn set(&self, smooth: &mut Smooth, value: f64) {
        smooth.set(value, !self.started);
    }

    /// El LFO de un lado, de -1 a 1, con `offset` vueltas de más.
    fn at(&self, side: usize, offset: f64) -> f64 {
        (TAU * (self.phase + offset + side as f64 * self.spread * 0.5)).sin()
    }

    fn advance(&mut self) {
        self.phase = (self.phase + self.speed).fract();
    }
}

pub struct Chorus {
    sweep: Sweep,
    line: Line,
    /// En muestras.
    depth: Smooth,
    delay: Smooth,
    voices: usize,
}

impl Chorus {
    pub fn new(rate: f64) -> Self {
        let mut c = Chorus { sweep: Sweep::new(rate, 0.8), line: Line::new(0.05, rate), depth: Smooth::new(0.0), delay: Smooth::new(0.0), voices: 2 };
        c.set(1, 0.003);
        c.set(2, 0.012);
        c.set(4, 0.5);
        c
    }
}

impl Effect for Chorus {
    fn set(&mut self, param: usize, value: f64) {
        let rate = self.sweep.rate;
        match param {
            0 => self.sweep.speed = value.max(0.0) / rate,
            1 => self.sweep.set(&mut self.depth, value.clamp(0.0, 0.01) * rate),
            2 => self.sweep.set(&mut self.delay, value.clamp(0.0, 0.04) * rate),
            3 => self.voices = (value.round() as usize).clamp(1, 4),
            _ => self.sweep.spread = value.clamp(0.0, 1.0),
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.sweep.started = true;
        let gain = 1.0 / self.voices as f32;
        for (l, r) in l.iter_mut().zip(r.iter_mut()) {
            self.depth.step(self.sweep.glide);
            self.delay.step(self.sweep.glide);
            let mut out = [0.0; 2];
            for v in 0..self.voices {
                // Las voces, repartidas por el LFO.
                let offset = v as f64 / self.voices as f64;
                for (side, out) in out.iter_mut().enumerate() {
                    *out += self.line.read(side, self.delay.now + self.depth.now * self.sweep.at(side, offset));
                }
            }
            self.line.write(*l, *r);
            *l = out[0] * gain;
            *r = out[1] * gain;
            self.sweep.advance();
        }
    }

    fn reset(&mut self) {
        self.line.clear();
        self.sweep.started = false;
    }
}

pub struct Flanger {
    sweep: Sweep,
    line: Line,
    depth: f64,
    /// Lo más largo, en muestras.
    delay: Smooth,
    feedback: Smooth,
}

impl Flanger {
    pub fn new(rate: f64) -> Self {
        let mut f = Flanger { sweep: Sweep::new(rate, 0.25), line: Line::new(0.025, rate), depth: 0.7, delay: Smooth::new(0.0), feedback: Smooth::new(0.0) };
        f.set(2, 0.004);
        f.set(3, 0.6);
        f.set(4, 0.25);
        f
    }
}

impl Effect for Flanger {
    fn set(&mut self, param: usize, value: f64) {
        let rate = self.sweep.rate;
        match param {
            0 => self.sweep.speed = value.max(0.0) / rate,
            1 => self.depth = value.clamp(0.0, 1.0),
            2 => self.sweep.set(&mut self.delay, value.clamp(SHORTEST, 0.02) * rate),
            3 => self.sweep.set(&mut self.feedback, value.clamp(-0.95, 0.95)),
            _ => self.sweep.spread = value.clamp(0.0, 1.0),
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.sweep.started = true;
        let shortest = SHORTEST * self.sweep.rate;
        for (l, r) in l.iter_mut().zip(r.iter_mut()) {
            self.delay.step(self.sweep.glide);
            self.feedback.step(self.sweep.glide);
            let longest = self.delay.now.max(shortest);
            let mut out = [0.0; 2];
            for (side, out) in out.iter_mut().enumerate() {
                // Del más largo al más corto: con el LFO arriba, el más corto.
                let lift = 0.5 + 0.5 * self.sweep.at(side, 0.0);
                *out = self.line.read(side, longest - (longest - shortest) * self.depth * lift);
            }
            let feedback = self.feedback.now as f32;
            self.line.write(*l + out[0] * feedback, *r + out[1] * feedback);
            *l = out[0];
            *r = out[1];
            self.sweep.advance();
        }
    }

    fn reset(&mut self) {
        self.line.clear();
        self.sweep.started = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;

    fn run(fx: &mut dyn Effect, params: &[f64], input: impl Fn(usize) -> f32, frames: usize) -> [Vec<f32>; 2] {
        for (i, v) in params.iter().enumerate() {
            fx.set(i, *v);
        }
        let mut l: Vec<f32> = (0..frames).map(input).collect();
        let mut r = l.clone();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            fx.process(l, r);
        }
        [l, r]
    }

    fn near(a: &[f32], b: &[f32]) -> bool {
        a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-5)
    }

    fn impulse(i: usize) -> f32 {
        if i == 0 { 1.0 } else { 0.0 }
    }

    fn sine(i: usize) -> f32 {
        (TAU * 440.0 * i as f64 / RATE).sin() as f32 * 0.5
    }

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    #[test]
    fn the_chorus_delays_and_moves_each_side_on_its_own() {
        // Sin moverse, con una voz, es un retraso: 10 ms son 480 muestras.
        let [l, r] = run(&mut Chorus::new(RATE), &[0.8, 0.0, 0.01, 1.0, 0.0], impulse, 2000);
        assert!((l[480] - 1.0).abs() < 1e-6);
        assert_eq!(l.iter().filter(|x| x.abs() > 1e-6).count(), 1);
        assert_eq!(l, r);
        // Con varias voces y los lados separados: distintos, y sin subir de nivel.
        let [l, r] = run(&mut Chorus::new(RATE), &[1.0, 0.004, 0.015, 3.0, 1.0], sine, 48000);
        assert!(l != r);
        let level = rms(&l[4800..]) / rms(&(4800..48000).map(sine).collect::<Vec<_>>());
        assert!((0.3..1.05).contains(&level), "{level}");
    }

    #[test]
    fn the_flanger_feeds_back_into_its_own_line() {
        // Quieto en 1 ms (48 muestras), con la mitad de vuelta: el golpe vuelve cada vez más flojo.
        let [l, _] = run(&mut Flanger::new(RATE), &[0.25, 0.0, 0.001, 0.5, 0.0], impulse, 400);
        assert!(near(&[l[48], l[96], l[144]], &[1.0, 0.5, 0.25]));
        let [l, _] = run(&mut Flanger::new(RATE), &[0.25, 0.0, 0.001, -0.5, 0.0], impulse, 400);
        assert!(near(&[l[48], l[96], l[144]], &[1.0, -0.5, 0.25]));
        // Moviéndose, el retraso baja hasta el más corto y vuelve.
        let [l, r] = run(&mut Flanger::new(RATE), &[2.0, 1.0, 0.005, 0.0, 0.5], sine, 48000);
        assert!(l != r);
        assert!(l.iter().all(|x| x.abs() <= 0.5001));
    }
}
