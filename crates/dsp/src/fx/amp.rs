//! Amplificador de guitarra y de bajo: la entrada, las válvulas (una, dos o tres seguidas), los tonos y el altavoz con un micro
//! delante. Las válvulas van a cuatro veces la frecuencia y para los dos lados a la vez.

use super::filters::{Biquad, HalfBand};
use super::fourier::Number;
use super::{Effect, Smooth, TINY};
use crate::math::from_db;
use crate::simd::F4;
use std::array::from_fn;
use std::f64::consts::{FRAC_1_SQRT_2, TAU};

struct Model {
    /// Lo que llega a las válvulas: por dónde se corta el grave, y los medios que empujan. En Hz y dB.
    cut: f64,
    push: (f64, f64),
    valves: usize,
    /// Los dB que dan entre todas con el mando a cero y al máximo.
    gain: (f64, f64),
    /// Lo que se aparta cada una de su centro: redondea más un lado de la onda que el otro.
    bias: [f64; VALVES],
    /// Lo que se pierde detrás de cada una, por abajo y por arriba, en Hz.
    keeps: (f64, f64),
    /// Dónde actúan los tres tonos y lo que ya pone el amplificador en cada uno: Hz y dB.
    tones: [(f64, f64); 3],
    /// Para que todos suenen igual de fuerte, en dB.
    level: f64,
}
const VALVES: usize = 3;
/// En el orden de `effects.ts`: limpio, crunch, alta ganancia y bajo.
const MODELS: [Model; 4] = [
    Model {
        cut: 60.0, push: (1200.0, 0.0), valves: 1, gain: (-6.0, 26.0), bias: [0.25, 0.0, 0.0], keeps: (20.0, 16000.0),
        tones: [(110.0, 1.0), (450.0, -4.0), (3200.0, 1.5)], level: 1.5,
    },
    Model {
        cut: 110.0, push: (800.0, 3.0), valves: 2, gain: (8.0, 44.0), bias: [0.35, -0.2, 0.0], keeps: (60.0, 10000.0),
        tones: [(120.0, 0.0), (650.0, 2.0), (2500.0, -0.5)], level: -1.0,
    },
    Model {
        cut: 130.0, push: (900.0, 5.0), valves: 3, gain: (26.0, 70.0), bias: [0.35, -0.25, 0.1], keeps: (90.0, 8000.0),
        tones: [(110.0, 2.0), (550.0, -2.0), (2800.0, -0.5)], level: -1.5,
    },
    Model {
        cut: 28.0, push: (700.0, 0.0), valves: 2, gain: (-4.0, 36.0), bias: [0.3, -0.15, 0.0], keeps: (25.0, 7000.0),
        tones: [(80.0, 1.0), (550.0, -2.0), (2200.0, 0.0)], level: -0.5,
    },
];

/// Un altavoz en su caja. Las campanas, con su frecuencia, sus dB y su anchura.
struct Cab {
    /// Por debajo de aquí no llega, y lo que resuena justo ahí.
    cut: (f64, f64),
    thump: (f64, f64, f64),
    dip: (f64, f64, f64),
    /// El filo del cono, que solo se oye en el centro.
    bite: (f64, f64, f64),
    /// Por encima de aquí tampoco: 24 dB por octava.
    top: f64,
}
/// En el orden de `effects.ts`, sin contar el primero, que es no llevarlo.
const CABS: [Cab; 4] = [
    Cab { cut: (95.0, 0.7), thump: (130.0, 1.5, 1.2), dip: (450.0, -2.5, 0.8), bite: (2800.0, 3.5, 1.1), top: 4800.0 },
    Cab { cut: (80.0, 0.9), thump: (115.0, 3.0, 1.2), dip: (420.0, -3.5, 0.8), bite: (2500.0, 3.5, 1.2), top: 4300.0 },
    Cab { cut: (70.0, 1.1), thump: (105.0, 4.5, 1.2), dip: (400.0, -5.0, 0.8), bite: (2300.0, 3.5, 1.3), top: 3800.0 },
    Cab { cut: (40.0, 0.9), thump: (90.0, 3.0, 1.0), dip: (350.0, -2.0, 0.7), bite: (1900.0, 2.0, 1.0), top: 3400.0 },
];

/// De pico, una cuerda que se va apagando: entre todas salen igual de fuerte que entran.
const USUAL: [f64; 4] = [0.24, 0.12, 0.06, 0.03];

/// Una válvula. La curva es `x / √(1 + x²)`, y lo que da es su media entre la muestra anterior y esta: quita los armónicos que
/// no caben. Con esta curva, la media se saca de las dos raíces, sin restar cosas casi iguales.
#[derive(Clone, Copy)]
struct Valve {
    last: F4,
    root: F4,
    high: F4,
    low: F4,
}

impl Valve {
    /// En reposo, con lo que se aparta de su centro.
    fn new(bias: f64) -> Self {
        Valve { last: F4::of(bias), root: F4::of((1.0 + bias * bias).sqrt()), high: F4::of(0.0), low: F4::of(0.0) }
    }

    #[inline(always)]
    fn pass(&mut self, x: F4, drive: F4, bias: F4, rest: F4, keeps: [F4; 2]) -> F4 {
        let x = x * drive + bias;
        let root = (F4::of(1.0) + x * x).sqrt();
        // El resto que entra en el efecto no llega hasta aquí: al lado de `bias` no es nada. Se vuelve a poner.
        let y = (x + self.last) / (root + self.root) - rest + F4::splat(TINY);
        (self.last, self.root) = (x, root);
        self.high = self.high + (y - self.high) * keeps[1];
        self.low = self.low + (self.high - self.low) * keeps[0];
        self.high - self.low
    }
}

const GAIN: usize = 0;
const TONES: usize = 1;
const PRESENCE: usize = 4;
const MIC: usize = 5;
const OUTPUT: usize = 6;

pub struct Amp {
    rate: f64,
    model: usize,
    /// 0, sin altavoz.
    cab: usize,
    /// Los que se mueven poco a poco, en el orden de las constantes.
    params: [Smooth; 7],
    input: [Biquad; 2],
    halves: [HalfBand<F4>; 4],
    valves: [Valve; VALVES],
    /// Lo que se multiplica antes de cada válvula y al final: lo que hay y a lo que va en este bloque.
    drive: [f32; 2],
    level: [f32; 2],
    tones: [Biquad; 4],
    speaker: [Biquad; 6],
    started: bool,
}

/// Por cuánto hay que multiplicar lo que sale para que suene igual de fuerte que lo que entró: el mando da carácter, no volumen.
fn even(model: &Model, drive: f64) -> f64 {
    const POINTS: usize = 32;
    let (mut before, mut after) = (0.0, 0.0);
    for level in USUAL {
        let mut x: [f64; POINTS] = from_fn(|i| level * (TAU * i as f64 / POINTS as f64).sin());
        before += x.iter().map(|x| x * x).sum::<f64>();
        for bias in &model.bias[..model.valves] {
            x = x.map(|x| x * drive + bias).map(|x| x / (1.0 + x * x).sqrt());
            let mean = x.iter().sum::<f64>() / POINTS as f64;
            x = x.map(|x| x - mean);
        }
        after += x.iter().map(|x| x * x).sum::<f64>();
    }
    (before / after).sqrt()
}

impl Amp {
    pub fn new(rate: f64) -> Self {
        let mut a = Amp {
            rate, model: 1, cab: 2, params: [0.35, 0.0, 0.0, 0.0, 0.5, 0.3, 0.0].map(Smooth::new), input: from_fn(|_| Biquad::new()),
            halves: Default::default(), valves: [Valve::new(0.0); VALVES], drive: [0.0; 2], level: [0.0; 2],
            tones: from_fn(|_| Biquad::new()), speaker: from_fn(|_| Biquad::new()), started: false,
        };
        a.rest();
        a.tune();
        a
    }

    /// Las válvulas del modelo, sin nada sonando.
    fn rest(&mut self) {
        self.valves = from_fn(|i| Valve::new(MODELS[self.model].bias[i]));
        self.halves = Default::default();
    }

    fn tune(&mut self) {
        let (m, rate, p) = (&MODELS[self.model], self.rate, self.params.map(|p| p.now));
        let drive = from_db((m.gain.0 + (m.gain.1 - m.gain.0) * p[GAIN]) / m.valves as f64);
        self.drive[1] = drive as f32;
        self.level[1] = (even(m, drive) * from_db(p[OUTPUT] + m.level)) as f32;
        if !self.started {
            (self.drive[0], self.level[0]) = (self.drive[1], self.level[1]);
        }
        let [cut, push] = &mut self.input;
        cut.high_pass(m.cut, FRAC_1_SQRT_2, rate);
        push.bell(m.push.0, m.push.1, 0.7, rate);
        let [low, mid, high, presence] = &mut self.tones;
        let db = |i: usize| m.tones[i].1 + p[TONES + i];
        low.shelf(false, m.tones[0].0, db(0), rate);
        mid.bell(m.tones[1].0, db(1), 0.7, rate);
        high.shelf(true, m.tones[2].0, db(2), rate);
        presence.shelf(true, 4000.0, 12.0 * (p[PRESENCE] - 0.5), rate);
        if self.cab > 0 {
            let c = &CABS[self.cab - 1];
            let [cut, thump, dip, bite, first, second] = &mut self.speaker;
            cut.high_pass(c.cut.0, c.cut.1, rate);
            thump.bell(c.thump.0, c.thump.1, c.thump.2, rate);
            dip.bell(c.dip.0, c.dip.1, c.dip.2, rate);
            // Hacia el borde del cono se pierden el filo y los agudos.
            bite.bell(c.bite.0, c.bite.1 * (1.0 - p[MIC]), c.bite.2, rate);
            let top = c.top * (1.15 - 0.55 * p[MIC]);
            first.resonant_low_pass(top, 0.5412, rate);
            second.resonant_low_pass(top, 1.3066, rate);
        }
    }

    /// Las `N` válvulas del modelo.
    fn valves<const N: usize>(&mut self, l: &mut [f32], r: &mut [f32]) {
        let m = &MODELS[self.model];
        let wide = 4.0 * self.rate;
        let pole = |freq: f64| F4::of(1.0 - (-TAU * freq / wide).exp());
        let keeps = [pole(m.keeps.0), pole(m.keeps.1)];
        let bias: [F4; N] = from_fn(|i| F4::of(m.bias[i]));
        let rest: [F4; N] = from_fn(|i| F4::of(m.bias[i] / (1.0 + m.bias[i] * m.bias[i]).sqrt()));
        let mut valves: [Valve; N] = from_fn(|i| self.valves[i]);
        let mut halves = self.halves;
        let each = 1.0 / l.len() as f32;
        let ([mut drive, drive_to], [mut level, level_to]) = (self.drive, self.level);
        let steps = ((drive_to - drive) * each, (level_to - level) * each);
        for (l, r) in l.iter_mut().zip(r.iter_mut()) {
            drive += steps.0;
            level += steps.1;
            let by = F4::splat(drive);
            let twice = halves[0].up(F4::pair(*l, *r)).map(|x| {
                let four = halves[1].up(x).map(|mut x| {
                    for i in 0..N {
                        x = valves[i].pass(x, by, bias[i], rest[i], keeps);
                    }
                    x + F4::splat(TINY)
                });
                halves[2].down(four)
            });
            (*l, *r) = (halves[3].down(twice) * F4::splat(level)).sides();
        }
        self.halves = halves;
        self.valves[..N].copy_from_slice(&valves);
        (self.drive[0], self.level[0]) = (drive_to, level_to);
    }
}

impl Effect for Amp {
    fn set(&mut self, param: usize, value: f64) {
        let snap = !self.started;
        match param {
            0 => {
                let model = (value.max(0.0) as usize).min(MODELS.len() - 1);
                if model != self.model {
                    self.model = model;
                    self.rest();
                }
            }
            1..=5 => self.params[param - 1].set(value, snap),
            6 => self.cab = (value.max(0.0) as usize).min(CABS.len()),
            _ => self.params[param - 2].set(value, snap),
        }
        self.tune();
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        if self.params.iter_mut().fold(false, |any, p| p.step(0.2) | any) {
            self.tune();
        }
        for f in &mut self.input {
            f.process(l, r);
        }
        match MODELS[self.model].valves {
            1 => self.valves::<1>(l, r),
            2 => self.valves::<2>(l, r),
            _ => self.valves::<3>(l, r),
        }
        for f in &mut self.tones {
            f.process(l, r);
        }
        if self.cab > 0 {
            for f in &mut self.speaker {
                f.process(l, r);
            }
        }
    }

    fn reset(&mut self) {
        for f in self.input.iter_mut().chain(&mut self.tones).chain(&mut self.speaker) {
            f.reset();
        }
        self.rest();
        self.params.iter_mut().for_each(|p| p.now = p.target);
        self.started = false;
        self.tune();
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::{at, sine};
    use super::*;

    // Los parámetros, como llegan de fuera.
    const MODEL: usize = 0;
    const DRIVE: usize = 1;
    const HIGHS: usize = 4;
    const CAB: usize = 6;
    const PLACE: usize = 7;
    const CLEAN: f64 = 0.0;
    const CRUNCH: f64 = 1.0;
    const LEAD: f64 = 2.0;
    const BASS: f64 = 3.0;

    fn amp(changes: &[(usize, f64)]) -> Amp {
        let mut a = Amp::new(48000.0);
        for &(i, x) in changes {
            a.set(i, x);
        }
        a
    }
    fn run(a: &mut Amp, x: &[f32]) -> Vec<f32> {
        let (mut l, mut r) = (x.to_vec(), x.to_vec());
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            a.process(l, r);
        }
        assert_eq!(l, r);
        l
    }
    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }
    /// Un acorde de cuerdas pulsadas, cada segundo, con pico `level`.
    fn strummed(level: f64, frames: usize) -> Vec<f32> {
        let mut x: Vec<f64> = (0..frames).map(|i| {
            let t = (i % 48000) as f64 / 48000.0;
            [82.4, 123.5, 164.8, 207.7, 246.9, 329.6].iter().map(|f| (1..=14).map(|k| {
                let k = k as f64;
                (TAU * f * k * t).sin() / k * (-t * (1.5 + 0.7 * k)).exp()
            }).sum::<f64>()).sum()
        }).collect();
        let peak = x.iter().fold(0.0f64, |m, x| m.max(x.abs()));
        x.iter_mut().for_each(|x| *x *= level / peak);
        x.into_iter().map(|x| x as f32).collect()
    }
    /// Lo que hay de armónicos nuevos, respecto a la nota.
    fn dirt(y: &[f32], freq: f64) -> f64 {
        (2..=16).map(|k| at(y, freq * k as f64).powi(2)).sum::<f64>().sqrt() / at(y, freq)
    }

    #[test]
    fn each_model_is_dirtier_than_the_one_before_and_a_soft_touch_cleans_it() {
        let played = |model: f64, level: f64| dirt(&run(&mut amp(&[(MODEL, model), (DRIVE, 0.4), (CAB, 0.0)]), &sine(220.0, level, 48000))[24000..], 220.0);
        let [clean, crunch, lead] = [CLEAN, CRUNCH, LEAD].map(|m| played(m, 0.2));
        assert!(clean < 0.08 && crunch > 2.5 * clean && lead > 1.3 * crunch, "{clean} {crunch} {lead}");
        // Como uno de verdad: con la mano floja o bajando el volumen de la guitarra, se limpia.
        assert!(played(CRUNCH, 0.01) < 0.35 * crunch);
    }

    #[test]
    fn the_gain_gives_character_and_not_volume_and_all_sound_alike() {
        let x = strummed(0.4, 96000);
        for model in [CLEAN, CRUNCH, LEAD, BASS] {
            for gain in [0.0, 0.35, 0.7, 1.0] {
                let y = run(&mut amp(&[(MODEL, model), (DRIVE, gain)]), &x);
                let db = 20.0 * (rms(&y) / rms(&x)).log10();
                assert!(db.abs() < 4.0, "modelo {model}, ganancia {gain}: {db:.1} dB");
            }
        }
    }

    #[test]
    fn it_adds_no_notes_of_its_own() {
        // Los armónicos de una nota muy aguda no caben: los que se doblan caen donde no hay nada que los tape.
        let freq = 3700.0;
        for model in [CRUNCH, LEAD] {
            let y = run(&mut amp(&[(MODEL, model), (DRIVE, 1.0), (CAB, 0.0)]), &sine(freq, 0.5, 48000));
            let note = at(&y[24000..], freq);
            for k in 7..=40 {
                let folded = (k as f64 * freq) % 48000.0;
                let folded = folded.min(48000.0 - folded);
                let own = (folded / freq).round() * freq;
                if folded > 100.0 && (folded - own).abs() > 40.0 {
                    let db = 20.0 * (at(&y[24000..], folded) / note).log10();
                    assert!(db < -58.0, "modelo {model}: {folded} Hz (armónico {k}), {db:.1} dB");
                }
            }
        }
    }

    #[test]
    fn the_speaker_rounds_it_off_and_its_edge_is_darker() {
        let level = |changes: &[(usize, f64)], freq: f64| {
            let set: Vec<_> = [(MODEL, CLEAN), (DRIVE, 0.0)].iter().chain(changes).copied().collect();
            20.0 * (at(&run(&mut amp(&set), &sine(freq, 0.02, 48000))[24000..], freq) / 0.02).log10()
        };
        for cab in 1..=4 {
            let cab = cab as f64;
            // De lo de arriba solo queda un poco, y del subgrave tampoco; los medios siguen.
            assert!(level(&[(CAB, cab)], 11000.0) < level(&[(CAB, 0.0)], 11000.0) - 24.0);
            assert!(level(&[(CAB, cab)], 25.0) < level(&[(CAB, 0.0)], 25.0) - 7.0);
            assert!((level(&[(CAB, cab)], 1000.0) - level(&[(CAB, 0.0)], 1000.0)).abs() < 3.0);
            assert!(level(&[(CAB, cab), (PLACE, 1.0)], 4000.0) < level(&[(CAB, cab), (PLACE, 0.0)], 4000.0) - 8.0);
        }
        assert!(level(&[(HIGHS, 12.0)], 3000.0) > level(&[(HIGHS, 0.0)], 3000.0) + 4.0);
    }

    #[test]
    fn silence_stays_silent_and_moving_its_knobs_does_not_click() {
        for model in [CLEAN, CRUNCH, LEAD, BASS] {
            let y = run(&mut amp(&[(MODEL, model), (DRIVE, 1.0)]), &vec![0.0; 9600]);
            assert!(y.iter().all(|y| y.abs() < 1e-6), "{model}");
        }
        // Lo más que cambia de una muestra a otra, sin tocar nada y girando la ganancia y la salida de golpe.
        let steepest = |y: &[f32]| y.windows(2).fold(0.0f32, |m, w| m.max((w[1] - w[0]).abs()));
        let x = sine(110.0, 0.2, 48000);
        let mut still = amp(&[(MODEL, CLEAN)]);
        let mut moved = amp(&[(MODEL, CLEAN)]);
        let before = run(&mut still, &x);
        let after = run(&mut moved, &x[..24000]);
        moved.set(DRIVE, 0.8);
        moved.set(8, 3.0);
        let after = [after, run(&mut moved, &x[24000..])].concat();
        assert!(steepest(&after) < 3.0 * steepest(&before));
    }

    #[test]
    fn when_nothing_is_left_no_number_is_denormal_inside() {
        for model in [CLEAN, CRUNCH, LEAD, BASS] {
            let mut a = amp(&[(MODEL, model)]);
            run(&mut a, &sine(220.0, 0.2, 4800));
            run(&mut a, &vec![TINY; 96000]);
            let used = &a.valves[..MODELS[a.model].valves];
            for x in used.iter().flat_map(|v| [v.high, v.low]).chain(a.halves.iter().flat_map(HalfBand::kept)) {
                let mut lanes = [0.0; 4];
                x.store(&mut lanes);
                assert!(!lanes.iter().any(|x| x.is_subnormal()), "modelo {model}: {lanes:?}");
            }
        }
    }

    #[test]
    fn each_side_is_its_own() {
        let mut a = amp(&[]);
        let (mut l, mut r) = (sine(220.0, 0.2, 24000), vec![0.0; 24000]);
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            a.process(l, r);
        }
        assert!(rms(&l) > 0.05 && r.iter().all(|r| r.abs() < 1e-6));
    }

    #[test]
    #[ignore = "enseña los niveles"]
    fn table() {
        for (name, x) in [("acorde", strummed(0.4, 96000)), ("flojo", strummed(0.15, 96000)), ("nota", sine(220.0, 0.2, 48000)), ("grave", sine(82.0, 0.2, 48000))] {
            for cab in [0.0, 1.0, 2.0, 3.0, 4.0] {
                for model in [CLEAN, CRUNCH, LEAD, BASS] {
                    let row: Vec<String> = [0.0, 0.2, 0.35, 0.5, 0.7, 1.0].iter().map(|&gain| {
                        let y = run(&mut amp(&[(MODEL, model), (DRIVE, gain), (CAB, cab)]), &x);
                        let peak = y.iter().fold(0.0f32, |m, y| m.max(y.abs()));
                        format!("{:5.1} ({:.2})", 20.0 * (rms(&y) / rms(&x)).log10(), peak)
                    }).collect();
                    println!("{name} altavoz {cab} modelo {model}: {}", row.join("  "));
                }
            }
        }
    }

    #[test]
    #[ignore = "mide lo que tarda"]
    fn cost() {
        let x = strummed(0.4, 48000);
        for model in [CLEAN, CRUNCH, LEAD, BASS] {
            let mut a = amp(&[(MODEL, model)]);
            let start = std::time::Instant::now();
            for _ in 0..10 {
                run(&mut a, &x);
            }
            println!("modelo {model}: {:.2} % de un núcleo", start.elapsed().as_secs_f64() * 10.0);
        }
    }
}
