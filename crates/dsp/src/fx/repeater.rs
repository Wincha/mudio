//! Repetidor al compás: en un tramo de cada vuelta, repite una y otra vez el primer trozo que entró.
//! Fuera de ese tramo deja pasar la señal tal cual.

use super::{Clock, Effect};
use crate::math::exp2;

/// Lo más largo que puede ser un trozo.
const MAX_SECONDS: f64 = 4.0;
/// Fundido en los bordes de cada repetición, en segundos.
const EDGE: f64 = 0.002;
/// Cada cuántos pasos empieza un tramo: un tiempo, medio compás, uno, dos o cuatro.
const EVERY: [f64; 5] = [4.0, 8.0, 16.0, 32.0, 64.0];
/// Lo que mide el trozo que se repite, en pasos: de 1/64 a 1/2 compás.
const SIZES: [f64; 6] = [0.25, 0.5, 1.0, 2.0, 4.0, 8.0];
const FORWARD: usize = 0;
const REVERSE: usize = 1;

pub struct Repeater {
    clock: Clock,
    every: f64,
    offset: f64,
    length: f64,
    size: f64,
    decay: f64,
    pitch: f64,
    chance: f64,
    direction: usize,
    /// El trozo grabado y cuánto lleva.
    slice: [Vec<f32>; 2],
    captured: usize,
    /// Vuelta del tramo en curso, si lo hay, y si se empezó a oír a mitad: entonces pasa tal cual.
    window: Option<i64>,
    missed: bool,
    edge: f64,
}

impl Repeater {
    pub fn new(rate: f64) -> Self {
        let size = (MAX_SECONDS * rate) as usize;
        Repeater {
            clock: Clock::STOPPED, every: 16.0, offset: 12.0, length: 4.0, size: 1.0, decay: 0.0, pitch: 0.0, chance: 1.0,
            direction: FORWARD, slice: [vec![0.0; size], vec![0.0; size]], captured: 0, window: None, missed: false, edge: EDGE * rate,
        }
    }

    /// Si en esa vuelta se repite. La misma vuelta da siempre lo mismo, también al exportar.
    fn fires(&self, lap: i64) -> bool {
        if self.chance >= 1.0 {
            return true;
        }
        let mut x = (lap as u64).wrapping_add(0x9E37_79B9_7F4A_7C15);
        x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        x ^= x >> 31;
        ((x >> 11) as f64 / (1u64 << 53) as f64) < self.chance
    }

    fn read(&self, side: usize, at: f64) -> f32 {
        let i = at.floor();
        let (a, f) = (i as usize, (at - i) as f32);
        let data = &self.slice[side];
        let x = data[a];
        if a + 1 < self.captured { x + (data[a + 1] - x) * f } else { x }
    }
}

impl Effect for Repeater {
    fn set(&mut self, param: usize, value: f64) {
        let pick = |list: &[f64]| list[(value.round().max(0.0) as usize).min(list.len() - 1)];
        match param {
            0 => self.every = pick(&EVERY),
            1 => self.offset = value.max(0.0),
            2 => self.length = value.max(0.0),
            3 => self.size = pick(&SIZES),
            4 => self.decay = value.clamp(0.0, 1.0),
            5 => self.pitch = value,
            6 => self.chance = value.clamp(0.0, 1.0),
            _ => self.direction = value.round().max(0.0) as usize,
        }
    }

    fn clock(&mut self, clock: Clock) {
        self.clock = clock;
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        let Clock { step, step_frames } = self.clock;
        if !step.is_finite() || step_frames <= 0.0 {
            self.window = None;
            return;
        }
        let edge = self.edge;
        let slice = (self.size * step_frames).min(self.slice[0].len() as f64 - 1.0);
        let length = self.length.min(self.every);
        for (i, (l, r)) in l.iter_mut().zip(r.iter_mut()).enumerate() {
            let at = step + i as f64 / step_frames - self.offset;
            let lap = (at / self.every).floor();
            let local = at - lap * self.every;
            if local >= length || !self.fires(lap as i64) {
                self.window = None;
                continue;
            }
            if self.window != Some(lap as i64) {
                self.window = Some(lap as i64);
                self.captured = 0;
                // Sin el principio del trozo no hay qué repetir.
                self.missed = local * step_frames >= 1.5;
            }
            if self.missed {
                continue;
            }
            let turn = (local / self.size).floor();
            let within = (local - turn * self.size) * step_frames;
            let to_end = (length - local) * step_frames;
            if turn == 0.0 {
                // El primero suena tal cual mientras se graba, y se apaga justo antes de la primera repetición.
                // Se graba muestra a muestra: con la posición, el redondeo podría saltarse alguna.
                if self.captured < self.slice[0].len() {
                    self.slice[0][self.captured] = *l;
                    self.slice[1][self.captured] = *r;
                    self.captured += 1;
                }
                if length > self.size {
                    let fade = ((slice - within) / edge).min(1.0) as f32;
                    *l *= fade;
                    *r *= fade;
                }
                continue;
            }
            let speed = exp2(turn * self.pitch / 12.0);
            let read = within * speed;
            let backwards = match self.direction {
                FORWARD => false,
                REVERSE => true,
                _ => turn as i64 % 2 == 1,
            };
            let pos = if backwards { slice - 1.0 - read } else { read };
            let fade = (within / edge).min((slice - read) / (edge * speed)).clamp(0.0, 1.0);
            let gain = (1.0 - self.decay).powf(turn) * fade;
            let (wet_l, wet_r) = if pos >= 0.0 && (pos as usize) < self.captured {
                (self.read(0, pos), self.read(1, pos))
            } else {
                (0.0, 0.0)
            };
            // Al acabar el tramo vuelve a la señal de fuera sin salto.
            let back = (1.0 - to_end / edge).clamp(0.0, 1.0) as f32;
            let gain = gain as f32 * (1.0 - back);
            *l = wet_l * gain + *l * back;
            *r = wet_r * gain + *r * back;
        }
    }

    fn reset(&mut self) {
        self.window = None;
        self.captured = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;
    /// Un paso a 120 por minuto.
    const STEP: f64 = 6000.0;
    /// Cada compás, en el paso 12, cuatro pasos, trozos de un paso, sin caída ni tono, siempre y hacia delante.
    const BASE: [f64; 8] = [2.0, 12.0, 4.0, 2.0, 0.0, 0.0, 1.0, 0.0];
    const START: usize = 72000;

    /// Pasa una rampa con la canción sonando desde el paso 0, o parada.
    fn run(params: &[f64], frames: usize, playing: bool) -> (Vec<f32>, Vec<f32>) {
        run_from(params, frames, if playing { 0.0 } else { f64::NAN }, |i| i as f32)
    }

    /// Pasa `input` con la canción sonando desde `from` (en pasos; NaN, parada).
    fn run_from(params: &[f64], frames: usize, from: f64, input: impl Fn(usize) -> f32) -> (Vec<f32>, Vec<f32>) {
        let mut fx = Repeater::new(RATE);
        for (i, v) in params.iter().enumerate() {
            fx.set(i, *v);
        }
        let x: Vec<f32> = (0..frames).map(input).collect();
        let (mut l, mut r) = (x.clone(), x.clone());
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            fx.clock(if from.is_nan() { Clock::STOPPED } else { Clock { step: from + (b * 128) as f64 / STEP, step_frames: STEP } });
            fx.process(l, r);
        }
        assert_eq!(l, r);
        (x, l)
    }

    fn near(a: f32, b: f32) -> bool {
        (a - b).abs() < 0.01
    }

    #[test]
    fn repeats_the_first_slice_in_its_steps_of_every_bar() {
        let (x, y) = run(&BASE, 200000, true);
        assert_eq!(y[1000], x[1000]);
        assert_eq!(y[START + 3000], x[START + 3000]);
        for turn in 1..4 {
            assert!(near(y[START + turn * 6000 + 3000], x[START + 3000]), "vuelta {turn}: {}", y[START + turn * 6000 + 3000]);
        }
        // Acabado el tramo, lo de fuera; y en el compás siguiente, otra vez.
        assert_eq!(y[START + 24000 + 500], x[START + 24000 + 500]);
        let next = START + 96000;
        assert!(near(y[next + 6000 + 3000], x[next + 3000]));
        // Sin saltos: con un seno, lo más que cambia de una muestra a otra es lo que da un fundido.
        let sine = |i: usize| (std::f64::consts::TAU * 100.0 * i as f64 / RATE).sin() as f32;
        for from in [0.0, 0.3] {
            let (_, y) = run_from(&BASE, 200000, from, sine);
            let worst = y.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
            assert!(worst < 0.05, "desde {from}: {worst}");
        }
    }

    #[test]
    fn started_in_the_middle_of_a_window_it_waits_for_the_next() {
        // Desde el paso 12,5: el trozo del primer compás ya se está grabando.
        let (x, y) = run_from(&BASE, 200000, 12.5, |i| i as f32);
        assert_eq!(y[..60000], x[..60000]);
        // El del compás siguiente empieza en el paso 28: 15,5 pasos más tarde.
        let next = 93000;
        assert!(near(y[next + 6000 + 3000], x[next + 3000]), "{}", y[next + 6000 + 3000]);
    }

    #[test]
    fn decay_pitch_direction_and_chance() {
        let at = |params: [f64; 8], frame: usize| run(&params, START + 30000, true).1[frame];
        let x = |frame: usize| frame as f32;
        // Cada vuelta, la mitad.
        assert!(near(at([2.0, 12.0, 4.0, 2.0, 0.5, 0.0, 1.0, 0.0], START + 12000 + 3000), x(START + 3000) * 0.25));
        // Una octava arriba: el trozo va al doble y se acaba a la mitad.
        let up = [2.0, 12.0, 4.0, 2.0, 0.0, 12.0, 1.0, 0.0];
        assert!(near(at(up, START + 6000 + 1500), x(START + 3000)));
        assert_eq!(at(up, START + 6000 + 4000), 0.0);
        // Al revés.
        assert!(near(at([2.0, 12.0, 4.0, 2.0, 0.0, 0.0, 1.0, 1.0], START + 6000 + 1000), x(START + 6000 - 1 - 1000)));
        // Ida y vuelta: la primera al revés y la segunda hacia delante.
        let both = [2.0, 12.0, 4.0, 2.0, 0.0, 0.0, 1.0, 2.0];
        assert!(near(at(both, START + 6000 + 1000), x(START + 4999)));
        assert!(near(at(both, START + 12000 + 1000), x(START + 1000)));
        // Nunca: todo pasa tal cual.
        let (x, y) = run(&[2.0, 12.0, 4.0, 2.0, 0.0, 0.0, 0.0, 0.0], 100000, true);
        assert_eq!(x, y);
    }

    #[test]
    fn stopped_it_lets_everything_through() {
        let (x, y) = run(&BASE, 100000, false);
        assert_eq!(x, y);
    }
}
