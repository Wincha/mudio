//! Lo que mueve una nota del sampler mientras suena: un filtro, y un LFO y una envolvente para cada cosa.

use crate::sampler::GAIN_SMOOTH;
use crate::synth::{lfo, Output, Svf};
use crate::wave::speed;
use crate::math::{damping, exp2};
use std::f64::consts::{PI, SQRT_2};

// El orden tiene que coincidir con `core/sampler-shape.ts`.
pub const FILTER: usize = 0;
pub const CUTOFF: usize = 1;
pub const RESONANCE: usize = 2;
/// De cada LFO: forma, velocidad, compás, modo, espera, entrada y cantidad.
pub const LFO: usize = 3;
pub const PER_LFO: usize = 7;
/// De cada envolvente: cantidad, espera, ataque, aguante, caída, sostén, soltar, la tensión del ataque, de la caída y del
/// final, y si los tiempos van en negras. El volumen tiene la suya aparte.
pub const ENVELOPE: usize = 38;
pub const PER_ENVELOPE: usize = 11;
pub const PARAMS: usize = 82;

// Lo que se mueve.
pub const VOLUME: usize = 0;
pub const PAN: usize = 1;
pub const PITCH: usize = 2;
pub const CUT: usize = 3;
pub const RES: usize = 4;
pub const TARGETS: usize = 5;
const ENVELOPES: usize = TARGETS - 1;

const AMOUNT: usize = 6;
/// Muestras entre una puesta al día y la siguiente.
pub const CHUNK: usize = 16;
/// Con el corte aquí, un paso bajo no hace nada, y no se calcula.
const OPEN: f64 = 20000.0;
/// Lo que se deja sonar el filtro cuando el sample se acaba, en segundos.
pub const TAIL: f64 = 0.1;

const fn is_smooth(param: usize) -> bool {
    if param >= ENVELOPE {
        return matches!((param - ENVELOPE) % PER_ENVELOPE, 0 | 5);
    }
    param == CUTOFF || param == RESONANCE || param >= LFO && (param - LFO) % PER_LFO == AMOUNT
}

/// Los mandos de un canal, que van despacio hasta donde los ponga el usuario.
pub struct Shape {
    now: [f64; PARAMS],
    targets: [f64; PARAMS],
    moving: bool,
    smooth: f64,
    rate: f64,
    step_seconds: f64,
}

/// Lo que es igual para todas las notas durante un trozo.
pub struct Shared<'a> {
    p: &'a [f64; PARAMS],
    rate: f64,
    step_seconds: f64,
    /// Si hay filtro.
    pub filters: bool,
}

impl Shape {
    pub fn new(rate: f64) -> Self {
        let mut p = [0.0; PARAMS];
        p[CUTOFF] = OPEN;
        Shape {
            now: p, targets: p, moving: false, smooth: 1.0 - (-(CHUNK as f64) / (GAIN_SMOOTH * rate)).exp(), rate, step_seconds: 15.0 / 130.0,
        }
    }

    /// `silent`: no suena nada, así que puede entrar de golpe.
    pub fn set(&mut self, param: usize, value: f64, silent: bool) {
        self.targets[param] = value;
        if silent || !is_smooth(param) {
            self.now[param] = value;
        }
        self.moving |= self.now[param] != value;
    }

    pub fn set_tempo(&mut self, step_seconds: f64) {
        self.step_seconds = step_seconds;
    }

    /// Si hace algo. Cuando no, el sampler va por el camino corto.
    pub fn used(&self) -> bool {
        [&self.now, &self.targets].into_iter().any(|p| {
            filters(p) || (0..TARGETS).any(|i| amount(p, i) != 0.0 || i > 0 && p[ENVELOPE + (i - 1) * PER_ENVELOPE] != 0.0)
        })
    }

    /// Los mandos del próximo trozo.
    pub fn next(&mut self) -> Shared<'_> {
        if self.moving {
            self.moving = false;
            for (i, (now, to)) in self.now.iter_mut().zip(self.targets).enumerate() {
                if is_smooth(i) && *now != to {
                    // El corte va por octavas: en hercios, abrirlo sería casi un salto.
                    *now = if i == CUTOFF { *now * (to / *now).powf(self.smooth) } else { *now + (to - *now) * self.smooth };
                    if (to - *now).abs() <= to.abs() * 1e-5 + 1e-7 {
                        *now = to;
                    }
                    self.moving |= *now != to;
                }
            }
        }
        Shared { p: &self.now, rate: self.rate, step_seconds: self.step_seconds, filters: filters(&self.now) }
    }
}

fn amount(p: &[f64; PARAMS], target: usize) -> f64 {
    p[LFO + target * PER_LFO + AMOUNT]
}

fn filters(p: &[f64; PARAMS]) -> bool {
    let moves = amount(p, CUT) != 0.0 || p[ENVELOPE + (CUT - 1) * PER_ENVELOPE] != 0.0;
    p[FILTER] >= 1.0 && !(p[FILTER] <= 2.0 && p[CUTOFF] >= OPEN && !moves)
}

/// Lo que se ha recorrido de un tramo curvo. En positivo va primero deprisa; en negativo, primero despacio.
pub fn curve(done: f64, tension: f64) -> f64 {
    if tension == 0.0 {
        return done;
    }
    let k = 6.0 * tension;
    (-k * done).exp_m1() / (-k).exp_m1()
}

/// Negras, en segundos. Caen en cuartos de paso, y las largas en pasos enteros. Igual que `toSteps` en `core/envelope.ts`.
fn beats(x: f64, step_seconds: f64) -> f64 {
    let steps = x * 4.0;
    step_seconds * if steps < 4.0 { (steps * 4.0).round() / 4.0 } else { steps.round() }
}

/// Envolvente: espera, ataque, aguante, caída, sostén y soltar. Guarda cuánto lleva de cada tramo, así que los
/// tiempos se pueden cambiar a mitad.
#[derive(Clone, Copy, Default)]
struct Envelope {
    stage: u8,
    done: f64,
    from: f64,
}

const SUSTAIN: u8 = 4;
const RELEASE: u8 = 5;

impl Envelope {
    /// `p`: los seis tiempos, con el nivel de sostén en el quinto, y lo que les sigue en `PER_ENVELOPE`.
    fn advance(&mut self, p: &[f64], seconds: f64, step_seconds: f64) {
        let mut left = seconds;
        while self.stage != SUSTAIN && self.stage <= RELEASE {
            let length = p[self.stage as usize];
            let length = if p[9] != 0.0 { beats(length, step_seconds) } else { length };
            if (1.0 - self.done) * length > left {
                self.done += left / length;
                return;
            }
            left -= (1.0 - self.done) * length;
            (self.stage, self.done) = (self.stage + 1, 0.0);
        }
    }

    fn level(&self, p: &[f64]) -> f64 {
        match self.stage {
            0 => 0.0,
            1 => curve(self.done, p[6]),
            2 => 1.0,
            3 => 1.0 + (p[4] - 1.0) * curve(self.done, p[7]),
            SUSTAIN => p[4],
            RELEASE => self.from * (1.0 - curve(self.done, p[8])),
            _ => 0.0,
        }
    }

    fn release(&mut self, p: &[f64]) {
        if self.stage < RELEASE {
            *self = Envelope { from: self.level(p), stage: RELEASE, done: 0.0 };
        }
    }
}

/// Por dónde va una nota.
#[derive(Clone)]
pub struct Motion {
    envelopes: [Envelope; ENVELOPES],
    phases: [f64; TARGETS],
    /// Segundos que lleva, y los del trozo anterior, que aún no ha contado.
    age: f64,
    pending: f64,
    svf: [Svf; 2],
    corner: (f64, f32),
    /// Ganancia de cada lado al acabar el trozo anterior.
    gains: Option<[f32; 2]>,
}

/// Cómo suena una nota durante un trozo.
pub struct Now {
    /// Lo que se multiplica la velocidad del sample.
    pub ratio: f64,
    cutoff: f64,
    resonance: f64,
    gains: [f32; 2],
}

impl Motion {
    pub fn new() -> Self {
        Motion {
            envelopes: Default::default(), phases: [f64::NAN; TARGETS], age: 0.0, pending: 0.0, svf: Default::default(), corner: (f64::NAN, 0.0),
            gains: None,
        }
    }

    /// Pone al día la nota al principio de un trozo. `frame` es su primer frame; `gain`, lo que vale cada lado sin mover nada.
    pub fn advance(&mut self, s: &Shared, frame: f64, frames: usize, released: bool, gain: [f32; 2]) -> Now {
        let p = s.p;
        let mut moved = [0.0; TARGETS];
        for (i, e) in self.envelopes.iter_mut().enumerate() {
            let p = &p[ENVELOPE + i * PER_ENVELOPE..][..PER_ENVELOPE];
            if released {
                e.release(&p[1..]);
            }
            e.advance(&p[1..], self.pending, s.step_seconds);
            moved[i + 1] = p[0] * e.level(&p[1..]);
        }
        let mut dip = 0.0;
        for (i, phase) in self.phases.iter_mut().enumerate() {
            let &[shape, hertz, beat, mode, delay, attack, amount] = &p[LFO + i * PER_LFO..][..PER_LFO] else { unreachable!() };
            let turns = speed(hertz, beat, s.step_seconds);
            let age = self.age - delay;
            if phase.is_nan() {
                // Los que van libres siguen su propio reloj, igual para todas las notas.
                *phase = if mode == 2.0 { (frame / s.rate * turns).fract() } else { 0.0 };
            } else if mode == 2.0 || age > 0.0 {
                let at = *phase + turns * if mode == 2.0 { self.pending } else { self.pending.min(age) };
                *phase = if mode == 1.0 { at.min(1.0) } else { at.fract() };
            }
            if amount == 0.0 || age < 0.0 {
                continue;
            }
            let entered = if attack > 0.0 { (age / attack).min(1.0) } else { 1.0 };
            let wave = lfo(shape as usize, *phase) * entered * amount;
            if i == VOLUME {
                // Baja desde el nivel puesto, en vez de pasar por encima.
                dip = 0.5 * (entered * amount.abs() - wave);
            } else {
                moved[i] += wave;
            }
        }
        self.pending = frames as f64 / s.rate;
        self.age += self.pending;
        let pan = moved[PAN].clamp(-1.0, 1.0);
        let level = 1.0 - dip;
        Now {
            ratio: if moved[PITCH] == 0.0 { 1.0 } else { exp2(moved[PITCH] / 12.0) },
            cutoff: if moved[CUT] == 0.0 { p[CUTOFF] } else { p[CUTOFF] * exp2(moved[CUT]) },
            resonance: (p[RESONANCE] + moved[RES]).clamp(0.0, 1.0),
            gains: [gain[0] * ((1.0 - pan).min(1.0) * level) as f32, gain[1] * ((1.0 + pan).min(1.0) * level) as f32],
        }
    }

    /// Filtra un trozo del sample y lo suma a la salida con su nivel, que va en `envelope`.
    pub fn mix(&mut self, s: &Shared, now: &Now, raw: &mut [[f32; CHUNK]; 2], envelope: &[f32; CHUNK], l: &mut [f32], r: &mut [f32]) {
        let n = l.len();
        let [a, b] = raw;
        if s.filters {
            let freq = now.cutoff.clamp(16.0, s.rate * 0.45);
            if self.corner.0 != freq {
                self.corner = (freq, (PI * freq / s.rate).tan() as f32);
            }
            let kind = s.p[FILTER] as usize;
            let output = match kind {
                1 | 2 => Output::Low,
                3 => Output::Band,
                4 | 5 => Output::High,
                _ => Output::Notch,
            };
            // Con dos filtros, solo realza el primero. Como en los sintetizadores.
            let steep = matches!(kind, 2 | 5);
            let k = if steep { 0.7654 } else { SQRT_2 } * damping(now.resonance);
            let sides = [&mut a[..n], &mut b[..n]];
            if steep {
                Svf::process_twice(&mut self.svf, sides, self.corner.1, [k as f32, 1.8478], output);
            } else {
                self.svf[0].process(sides, self.corner.1, k as f32, output);
            }
        }
        let before = self.gains.unwrap_or(now.gains);
        for (side, (out, wet)) in [l, r].into_iter().zip([a, b]).enumerate() {
            let step = (now.gains[side] - before[side]) / n as f32;
            for i in 0..n {
                out[i] += wet[i] * envelope[i] * (before[side] + step * (i + 1) as f32);
            }
        }
        self.gains = Some(now.gains);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// El nivel a esos segundos, soltando la tecla a los `key`.
    fn levels(p: [f64; 10], key: f64, at: &[f64]) -> Vec<f64> {
        let mut e = Envelope::default();
        let mut now = 0.0;
        let mut all = Vec::new();
        for &t in at {
            while now < t - 1e-9 {
                if now >= key - 1e-9 {
                    e.release(&p);
                }
                e.advance(&p, 0.001, 0.1);
                now += 0.001;
            }
            all.push((e.level(&p) * 1000.0).round() / 1000.0);
        }
        all
    }

    #[test]
    fn envelopes_bend_and_can_last_beats() {
        let p = [0.0, 0.2, 0.2, 0.4, 0.5, 0.4, 0.0, 0.0, 0.0, 0.0];
        let at = [0.1, 0.3, 0.6, 1.0, 1.2, 1.5];
        assert_eq!(levels(p, 1.0, &at), [0.5, 1.0, 0.75, 0.5, 0.25, 0.0]);
        let mut bent = p;
        (bent[6], bent[7], bent[8]) = (0.5, -0.5, 0.5);
        let c = |t: f64| curve(0.5, t);
        let want = [c(0.5), 1.0, 1.0 - 0.5 * c(-0.5), 0.5, 0.5 * (1.0 - c(0.5)), 0.0].map(|x| (x * 1000.0).round() / 1000.0);
        assert_eq!(levels(bent, 1.0, &at), want);
        assert!(want[0] > 0.8 && want[2] > 0.9 && want[4] < 0.1);
        // Media negra son dos pasos de una décima; lo que no llega a medio cuarto de paso, nada.
        let beats = [0.02, 0.5, 0.49, 1.0, 0.5, 1.0, 0.0, 0.0, 0.0, 1.0];
        assert_eq!(levels(beats, 1.0, &at), [0.5, 1.0, 0.75, 0.5, 0.25, 0.0]);
    }
}
