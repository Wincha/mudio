use super::filters::one_pole;
use super::{Effect, Smooth};

/// Lo máximo que puede separar las repeticiones. Con tempos muy lentos se queda aquí.
const MAX_SECONDS: f64 = 4.0;
/// Lo que tarda en pasar de un tiempo a otro.
const FADE: f64 = 0.02;

/// Repeticiones, por los dos lados a la vez o alternándolos.
pub struct Delay {
    rate: f64,
    data: [Vec<f32>; 2],
    mask: usize,
    pos: usize,
    frames: usize,
    next: usize,
    wanted: usize,
    /// De 0 a 1, cuánto se ha pasado de `frames` a `next`.
    fade: f32,
    feedback: Smooth,
    high_cut: f32,
    low: [f32; 2],
    /// Lo grave que se le quita a cada repetición. A cero, nada.
    low_cut: f32,
    rumble: [f32; 2],
    /// En pasos (ya en segundos) y en tiempo suelto, y cuál manda.
    times: [f64; 2],
    free: usize,
    ping_pong: bool,
    started: bool,
}

impl Delay {
    pub fn new(rate: f64) -> Self {
        let size = ((MAX_SECONDS * rate) as usize + 2).next_power_of_two();
        Delay {
            rate, data: [vec![0.0; size], vec![0.0; size]], mask: size - 1, pos: 0, frames: 1, next: 1, wanted: 1, fade: 0.0,
            feedback: Smooth::new(0.0), high_cut: 1.0, low: [0.0; 2], low_cut: 0.0, rumble: [0.0; 2], times: [0.0, 0.25], free: 0, ping_pong: false, started: false,
        }
    }

    fn retime(&mut self) {
        self.wanted = ((self.times[self.free].clamp(0.0, MAX_SECONDS) * self.rate).round() as usize).max(1);
        if !self.started {
            (self.frames, self.next) = (self.wanted, self.wanted);
        }
    }
}

impl Effect for Delay {
    fn set(&mut self, param: usize, value: f64) {
        match param {
            0 => {
                self.times[0] = value;
                self.retime();
            }
            // Por debajo de 1: si no, nunca se apagaría.
            1 => self.feedback.set(value.clamp(0.0, 0.98), !self.started),
            2 => self.high_cut = one_pole(value, self.rate),
            3 => self.ping_pong = value >= 0.5,
            4 => self.low_cut = if value <= 20.5 { 0.0 } else { one_pole(value, self.rate) },
            5 => {
                self.free = (value >= 0.5) as usize;
                self.retime();
            }
            _ => {
                self.times[1] = value;
                self.retime();
            }
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        self.feedback.step(0.2);
        let feedback = self.feedback.now as f32;
        let step = (1.0 / (FADE * self.rate)) as f32;
        for (l, r) in l.iter_mut().zip(r) {
            if self.next == self.frames && self.wanted != self.frames {
                self.next = self.wanted;
                self.fade = 0.0;
            }
            let (pos, mask) = (self.pos, self.mask);
            let mut out = [0.0f32; 2];
            for side in 0..2 {
                let data = &self.data[side];
                let mut x = data[pos.wrapping_sub(self.frames) & mask];
                if self.next != self.frames {
                    x += (data[pos.wrapping_sub(self.next) & mask] - x) * self.fade;
                }
                self.low[side] += (x - self.low[side]) * self.high_cut;
                self.rumble[side] += (self.low[side] - self.rumble[side]) * self.low_cut;
                out[side] = self.low[side] - self.rumble[side];
            }
            if self.next != self.frames {
                self.fade += step;
                if self.fade >= 1.0 {
                    self.frames = self.next;
                }
            }
            let write = if self.ping_pong {
                [(*l + *r) * 0.5 + out[1] * feedback, out[0] * feedback]
            } else {
                [*l + out[0] * feedback, *r + out[1] * feedback]
            };
            for (data, x) in self.data.iter_mut().zip(write) {
                data[pos & mask] = x;
            }
            [*l, *r] = out;
            self.pos = pos.wrapping_add(1);
        }
    }

    fn reset(&mut self) {
        for data in &mut self.data {
            data.fill(0.0);
        }
        self.low = [0.0; 2];
        self.rumble = [0.0; 2];
        self.started = false;
        (self.frames, self.next) = (self.wanted, self.wanted);
        self.feedback.now = self.feedback.target;
    }
}
