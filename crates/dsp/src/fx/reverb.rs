use super::filters::one_pole;
use super::{Effect, Smooth};

const LINES: usize = 8;
/// Largo de cada línea con el tamaño a la mitad, en milisegundos. Sin divisores comunes a la vista.
const LENGTHS: [f64; LINES] = [29.7, 37.1, 41.1, 43.7, 53.3, 61.9, 67.3, 79.7];
const DIFFUSERS: [[f64; 3]; 2] = [[4.77, 3.59, 12.73], [5.12, 3.31, 13.28]];
const MAX_SCALE: f64 = 1.7;
const MAX_PREDELAY: f64 = 0.25;

struct Ring {
    data: Vec<f32>,
    mask: usize,
}

impl Ring {
    fn new(frames: f64) -> Self {
        let size = (frames as usize + 4).next_power_of_two();
        Ring { data: vec![0.0; size], mask: size - 1 }
    }
    fn read(&self, pos: usize, back: usize) -> f32 {
        self.data[pos.wrapping_sub(back) & self.mask]
    }
    fn write(&mut self, pos: usize, x: f32) {
        self.data[pos & self.mask] = x;
    }
}

struct Line {
    ring: Ring,
    /// Al cambiar el tamaño se estira poco a poco, como una cinta.
    length: f32,
    target: f32,
    gain: f32,
    low: f32,
}

/// Ocho líneas de retardo realimentadas entre sí, con la entrada ya difuminada.
pub struct Reverb {
    rate: f64,
    lines: Vec<Line>,
    diffusers: Vec<(Ring, usize)>,
    predelay: [Ring; 2],
    wait: Smooth,
    seconds: f64,
    scale: f64,
    low_cut: f32,
    high_cut: f32,
    cut: [f32; 2],
    level: Smooth,
    pos: usize,
    started: bool,
}

impl Reverb {
    pub fn new(rate: f64) -> Self {
        let mut reverb = Reverb {
            rate,
            lines: LENGTHS.iter().map(|ms| Line {
                ring: Ring::new(ms * MAX_SCALE * rate / 1000.0), length: 0.0, target: 0.0, gain: 0.0, low: 0.0,
            }).collect(),
            diffusers: DIFFUSERS.iter().flatten().map(|ms| {
                let frames = ms * rate / 1000.0;
                (Ring::new(frames), frames as usize)
            }).collect(),
            predelay: [0, 1].map(|_| Ring::new(MAX_PREDELAY * rate)),
            wait: Smooth::new(0.0), seconds: 2.0, scale: 1.0, low_cut: 0.0, high_cut: 1.0, cut: [0.0; 2],
            level: Smooth::new(0.0), pos: 0, started: false,
        };
        reverb.tune();
        reverb
    }

    fn tune(&mut self) {
        let mut energy = 0.0;
        for (line, ms) in self.lines.iter_mut().zip(LENGTHS) {
            let length = ms * self.scale / 1000.0;
            line.target = (length * self.rate).round() as f32;
            if !self.started {
                line.length = line.target;
            }
            // Lo que tiene que bajar en cada vuelta para perder 60 dB en esa duración.
            let gain = 10f64.powf(-3.0 * length / self.seconds);
            line.gain = gain as f32;
            energy += (1.0 - gain * gain) / LINES as f64;
        }
        // Larga o corta, suena igual de fuerte.
        self.level.set((2.0 * energy).sqrt(), !self.started);
    }
}

impl Effect for Reverb {
    fn set(&mut self, param: usize, value: f64) {
        match param {
            0 => self.scale = 0.3 + (MAX_SCALE - 0.3) * value.clamp(0.0, 1.0),
            1 => self.seconds = value.clamp(0.05, 60.0),
            2 => self.wait.set((value.clamp(0.0, MAX_PREDELAY) * self.rate).round(), !self.started),
            3 => self.low_cut = if value <= 20.0 { 0.0 } else { one_pole(value, self.rate) },
            _ => self.high_cut = one_pole(value, self.rate),
        }
        if param < 2 {
            self.tune();
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        self.level.step(0.2);
        let level = self.level.now as f32;
        for (l, r) in l.iter_mut().zip(r) {
            let pos = self.pos;
            if self.wait.now != self.wait.target {
                self.wait.now += (self.wait.target - self.wait.now).clamp(-0.5, 0.5);
            }
            let (whole, part) = (self.wait.now as usize, self.wait.now.fract() as f32);
            let mut input = [*l, *r];
            for side in 0..2 {
                let x = &mut input[side];
                self.cut[side] += (*x - self.cut[side]) * self.low_cut;
                self.predelay[side].write(pos, *x - self.cut[side]);
                let ring = &self.predelay[side];
                *x = ring.read(pos, whole) * (1.0 - part) + ring.read(pos, whole + 1) * part;
                for (ring, length) in &mut self.diffusers[side * 3..side * 3 + 3] {
                    let old = ring.read(pos, *length);
                    let new = *x + 0.6 * old;
                    ring.write(pos, new);
                    *x = old - 0.6 * new;
                }
            }
            let mut out = [0.0f32; LINES];
            for (line, out) in self.lines.iter_mut().zip(&mut out) {
                if line.length != line.target {
                    line.length += (line.target - line.length).clamp(-0.5, 0.5);
                }
                let (whole, part) = (line.length as usize, line.length.fract());
                let x = line.ring.read(pos, whole) * (1.0 - part) + line.ring.read(pos, whole + 1) * part;
                line.low += (x - line.low) * self.high_cut;
                *out = line.low * line.gain;
            }
            // Cada línea vuelve a todas sin ganar ni perder energía.
            let shared = out.iter().sum::<f32>() * (2.0 / LINES as f32);
            for (i, (line, out)) in self.lines.iter_mut().zip(&out).enumerate() {
                line.ring.write(pos, out - shared + input[i % 2] * 0.5);
            }
            *l = (out[0] - out[2] + out[4] - out[6]) * level;
            *r = (out[1] - out[3] + out[5] - out[7]) * level;
            self.pos = pos.wrapping_add(1);
        }
    }

    fn reset(&mut self) {
        for line in &mut self.lines {
            line.ring.data.fill(0.0);
            line.low = 0.0;
        }
        for (ring, _) in &mut self.diffusers {
            ring.data.fill(0.0);
        }
        for ring in &mut self.predelay {
            ring.data.fill(0.0);
        }
        self.cut = [0.0; 2];
        self.started = false;
        self.wait.now = self.wait.target;
        self.tune();
    }
}
