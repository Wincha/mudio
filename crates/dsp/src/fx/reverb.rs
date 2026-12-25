use super::filters::one_pole;
use super::{Effect, Smooth};
use crate::math::from_db;

const LINES: usize = 8;
/// Largo de cada línea con el tamaño a la mitad, en milisegundos. Sin divisores comunes a la vista.
const LENGTHS: [f64; LINES] = [29.7, 37.1, 41.1, 43.7, 53.3, 61.9, 67.3, 79.7];
const DIFFUSERS: [[f64; 3]; 2] = [[4.77, 3.59, 12.73], [5.12, 3.31, 13.28]];
const MAX_SCALE: f64 = 1.7;
const MAX_PREDELAY: f64 = 0.25;
/// Lo máximo que puede tardar en volver, como el delay.
const MAX_RETURN: f64 = 4.0;
/// Lo que tarda en pasar de una espera a otra.
const FADE: f64 = 0.02;
/// Lo que tarda la puerta en abrirse y en cerrarse, en segundos.
const OPEN: f64 = 0.002;
const CLOSE: f64 = 0.015;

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

/// Deja pasar el sonido un tiempo fijo desde cada golpe. Los reconoce porque el nivel se dobla de
/// repente, en todo el sonido o solo en los agudos: así distingue un golpe de la cola del anterior.
struct Gate {
    /// Cuánto dura abierta, en muestras. 0, siempre.
    length: f64,
    left: f64,
    gain: f32,
    open: f32,
    close: f32,
    low: f32,
    high_pass: f32,
    fast: [f32; 2],
    slow: [f32; 2],
    fall: f32,
    follow: f32,
}

impl Gate {
    fn new(rate: f64) -> Self {
        let pole = |seconds: f64| (1.0 - (-1.0 / (seconds * rate)).exp()) as f32;
        Gate {
            length: 0.0, left: 0.0, gain: 1.0, open: (1.0 / (OPEN * rate)) as f32, close: (1.0 / (CLOSE * rate)) as f32,
            low: 0.0, high_pass: one_pole(2000.0, rate), fast: [0.0; 2], slow: [0.0; 2], fall: pole(0.04), follow: pole(0.02),
        }
    }

    /// `x`: lo que entra. Devuelve cuánto se abre.
    fn step(&mut self, x: f32) -> f32 {
        if self.length == 0.0 {
            self.gain = (self.gain + self.open).min(1.0);
            return self.gain;
        }
        self.low += (x - self.low) * self.high_pass;
        for ((x, fast), slow) in [x, x - self.low].into_iter().zip(&mut self.fast).zip(&mut self.slow) {
            let x = x.abs();
            *fast = if x > *fast { x } else { *fast + (x - *fast) * self.fall };
            if *fast > *slow * 2.0 + 1e-3 {
                *slow = *fast;
                self.left = self.length;
            }
            *slow += (*fast - *slow) * self.follow;
        }
        self.left -= 1.0;
        let step = if self.left > 0.0 { self.open } else { -self.close };
        self.gain = (self.gain + step).clamp(0.0, 1.0);
        self.gain
    }

    fn reset(&mut self) {
        (self.fast, self.slow, self.low, self.left) = ([0.0; 2], [0.0; 2], 0.0, 0.0);
        self.gain = if self.length == 0.0 { 1.0 } else { 0.0 };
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
    /// Retardo previo y lo que tarda en volver, en segundos.
    waits: [f64; 2],
    /// Muestras que espera ahora, y a las que está pasando: `fade`, de 0 a 1, dice por dónde va.
    frames: usize,
    next: usize,
    fade: f32,
    gate: Gate,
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
            waits: [0.0; 2], frames: 0, next: 0, fade: 0.0, gate: Gate::new(rate), seconds: 2.0, scale: 1.0, low_cut: 0.0, high_cut: 1.0, cut: [0.0; 2],
            level: Smooth::new(0.0), pos: 0, started: false,
        };
        reverb.tune();
        reverb
    }

    fn wanted(&self) -> usize {
        ((self.waits[0] + self.waits[1]) * self.rate).round() as usize
    }

    fn set_wait(&mut self, which: usize, seconds: f64) {
        self.waits[which] = seconds;
        let frames = self.wanted();
        // Con la memoria justa hasta que hace falta más: casi ninguna reverb vuelve más tarde.
        if frames > self.predelay[0].mask {
            for ring in &mut self.predelay {
                let mut longer = Ring::new((MAX_PREDELAY + MAX_RETURN) * self.rate);
                for back in 0..=ring.mask {
                    longer.write(self.pos.wrapping_sub(back), ring.read(self.pos, back));
                }
                *ring = longer;
            }
        }
        if !self.started {
            (self.frames, self.next) = (frames, frames);
        }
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
            let gain = from_db(-60.0 * length / self.seconds);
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
            2 => self.set_wait(0, value.clamp(0.0, MAX_PREDELAY)),
            3 => self.low_cut = if value <= 20.0 { 0.0 } else { one_pole(value, self.rate) },
            4 => self.high_cut = one_pole(value, self.rate),
            5 => self.set_wait(1, value.clamp(0.0, MAX_RETURN)),
            _ => {
                self.gate.length = (value.max(0.0) * self.rate).round();
                if !self.started {
                    self.gate.reset();
                }
            }
        }
        if param < 2 {
            self.tune();
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        self.level.step(0.2);
        let level = self.level.now as f32;
        let wanted = self.wanted();
        let fade_step = (1.0 / (FADE * self.rate)) as f32;
        for (l, r) in l.iter_mut().zip(r) {
            let pos = self.pos;
            if self.next == self.frames && wanted != self.frames {
                self.next = wanted;
                self.fade = 0.0;
            }
            if self.next != self.frames {
                self.fade += fade_step;
                if self.fade >= 1.0 {
                    self.frames = self.next;
                }
            }
            let mut input = [*l, *r];
            for side in 0..2 {
                let x = &mut input[side];
                self.cut[side] += (*x - self.cut[side]) * self.low_cut;
                self.predelay[side].write(pos, *x - self.cut[side]);
                let ring = &self.predelay[side];
                *x = ring.read(pos, self.frames);
                if self.next != self.frames {
                    *x += (ring.read(pos, self.next) - *x) * self.fade;
                }
            }
            let open = self.gate.step(if input[0].abs() > input[1].abs() { input[0] } else { input[1] });
            for side in 0..2 {
                let x = &mut input[side];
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
            *l = (out[0] - out[2] + out[4] - out[6]) * level * open;
            *r = (out[1] - out[3] + out[5] - out[7]) * level * open;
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
        (self.frames, self.next) = (self.wanted(), self.wanted());
        self.gate.reset();
        self.tune();
    }
}
