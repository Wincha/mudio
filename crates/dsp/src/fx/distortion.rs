use super::filters::{Biquad, HalfBand, one_pole};
use super::{Effect, Smooth};
use crate::math::from_db;
use std::f64::consts::FRAC_PI_2;

#[derive(Clone, Copy, Default)]
struct Side {
    /// De 1 a 2 veces la frecuencia, de 2 a 4 y la vuelta.
    filters: [HalfBand; 4],
    /// Componente continua, que las formas asimétricas añaden.
    offset: f32,
    shaper: Shaper,
}

/// Recorta una señal, que ya tiene que venir a una frecuencia de muestreo alta.
#[derive(Clone, Copy, Default)]
pub(crate) struct Shaper {
    last: f64,
    /// Su integral, si ya está calculada, y con qué forma.
    area: Option<(usize, f64)>,
}

/// Recorta la señal a cuatro veces la frecuencia de muestreo, para que los armónicos nuevos que no
/// caben no vuelvan convertidos en ruido.
pub struct Distortion {
    rate: f64,
    sides: [Side; 2],
    drive: Smooth,
    output: Smooth,
    tone: Smooth,
    shape: usize,
    filter: Biquad,
    block: f32,
    /// Los dos lados han sonado igual desde el principio: basta con calcular uno.
    mono: bool,
    started: bool,
}

/// Muy parecida a la tangente hiperbólica, y mucho más rápida.
fn soft(x: f64) -> f64 {
    let x = x.clamp(-3.0, 3.0);
    x * (27.0 + x * x) / (27.0 + 9.0 * x * x)
}

fn soft_area(x: f64) -> f64 {
    let inside = x.abs().min(3.0);
    inside * inside / 18.0 + 4.0 / 3.0 * (9.0 * inside * inside + 27.0).ln() + x.abs() - inside
}

const BIAS: f64 = 0.5;

fn shape(kind: usize, x: f64) -> f64 {
    match kind {
        0 => soft(x),
        1 => x.clamp(-1.0, 1.0),
        // Una válvula recorta más un lado que el otro.
        2 => soft(x + BIAS) - soft(BIAS),
        _ => (x * FRAC_PI_2).sin(),
    }
}

/// Integral de `shape`.
fn area(kind: usize, x: f64) -> f64 {
    match kind {
        0 => soft_area(x),
        1 => {
            let inside = x.abs().min(1.0);
            inside * inside / 2.0 + x.abs() - inside
        }
        2 => soft_area(x + BIAS) - soft(BIAS) * x,
        _ => -(x * FRAC_PI_2).cos() / FRAC_PI_2,
    }
}

impl Shaper {
    /// La media de la forma entre la muestra anterior y esta, en vez de su valor: quita los armónicos
    /// que se doblarían incluso a cuatro veces la frecuencia.
    pub(crate) fn shape(&mut self, kind: usize, x: f32) -> f32 {
        let x = x as f64;
        let before = std::mem::replace(&mut self.last, x);
        if kind == 1 {
            self.area = None;
            // Recorte recto: casi siempre se sabe sin dividir.
            if x.abs() <= 1.0 && before.abs() <= 1.0 {
                return ((x + before) / 2.0) as f32;
            }
            if x.abs() >= 1.0 && before.abs() >= 1.0 && x.signum() == before.signum() {
                return x.signum() as f32;
            }
        }
        let gap = x - before;
        let before_area = match self.area.take() {
            Some((known, area)) if known == kind => area,
            _ => area(kind, before),
        };
        let now = area(kind, x);
        self.area = Some((kind, now));
        (if gap.abs() < 1e-5 { shape(kind, (x + before) / 2.0) } else { (now - before_area) / gap }) as f32
    }
}

impl Distortion {
    pub fn new(rate: f64) -> Self {
        Distortion {
            rate, sides: [Side::default(); 2], drive: Smooth::new(1.0), output: Smooth::new(1.0), tone: Smooth::new(20000.0),
            shape: 0, filter: Biquad::new(), block: one_pole(10.0, rate), mono: true, started: false,
        }
    }
}

impl Effect for Distortion {
    fn set(&mut self, param: usize, value: f64) {
        let snap = !self.started;
        match param {
            0 => self.drive.set(from_db(value), snap),
            1 => self.shape = value.max(0.0) as usize,
            2 => {
                self.tone.set(value, snap);
                if snap {
                    self.filter.low_pass(value, self.rate);
                }
            }
            _ => self.output.set(from_db(value), snap),
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        // Los mandos se reparten por el bloque, sin escalones.
        let (drive, output) = (self.drive.now as f32, self.output.now as f32);
        self.drive.step(0.2);
        self.output.step(0.2);
        let each = 1.0 / l.len() as f32;
        let drive_step = (self.drive.now as f32 - drive) * each;
        let output_step = (self.output.now as f32 - output) * each;
        if self.mono && l != r {
            self.mono = false;
            self.sides[1] = self.sides[0];
        }
        let count = if self.mono { 1 } else { 2 };
        for (x, side) in [&mut *l, &mut *r].into_iter().zip(&mut self.sides).take(count) {
            let (mut drive, mut output) = (drive, output);
            for x in x {
                let twice = side.filters[0].up(*x * drive).map(|x| {
                    let shaped = side.filters[1].up(x).map(|x| side.shaper.shape(self.shape, x));
                    side.filters[2].down(shaped)
                });
                let y = side.filters[3].down(twice);
                side.offset += (y - side.offset) * self.block;
                *x = (y - side.offset) * output;
                drive += drive_step;
                output += output_step;
            }
        }
        if self.mono {
            r.copy_from_slice(l);
        }
        if self.tone.step(0.2) {
            self.filter.low_pass(self.tone.now, self.rate);
        }
        // Abierto del todo, ni se pasa por él.
        if self.tone.now < 19999.0 {
            self.filter.process(l, r);
        }
    }

    fn reset(&mut self) {
        self.sides = [Side::default(); 2];
        self.mono = true;
        self.filter.reset();
        self.started = false;
        for s in [&mut self.drive, &mut self.output, &mut self.tone] {
            s.now = s.target;
        }
        self.filter.low_pass(self.tone.now, self.rate);
    }
}
