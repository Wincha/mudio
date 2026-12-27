//! Efectos de las pistas del mezclador. Los parámetros llegan en sus unidades (Hz, dB, segundos…).

mod amp;
mod analyzer;
mod auto_filter;
mod chorus;
mod clipper;
mod compressor;
mod controller;
mod convolver;
mod crusher;
mod cutter;
mod de_esser;
mod delay;
pub(crate) mod distortion;
mod dynamic_eq;
mod eq;
mod exciter;
pub(crate) mod filters;
mod fourier;
pub use analyzer::SCOPE;
mod gate;
mod limiter;
pub mod listen;
pub mod line;
mod multiband;
mod parametric;
mod phaser;
mod pitcher;
mod repeater;
mod reverb;
pub mod sample;
pub mod retune;
pub mod separate;
pub mod sing;
mod stereo;
pub mod stretch;
mod tape;
mod transient;
mod vocoder;

/// Se suma a lo que entra en cada efecto. Evita los números denormales, que multiplican el gasto
/// mientras se apaga una cola.
const TINY: f32 = 1e-18;

/// Dónde va la canción al principio de un bloque: el paso, con decimales, y lo que dura uno en frames.
/// Parada, `step` no es un número.
#[derive(Clone, Copy)]
pub struct Clock {
    pub step: f64,
    pub step_frames: f64,
}

impl Clock {
    pub const STOPPED: Clock = Clock { step: f64::NAN, step_frames: 0.0 };
}

pub trait Effect: Send {
    /// El orden de los parámetros es el de `effects.ts`.
    fn set(&mut self, param: usize, value: f64);
    /// Los que van al compás se enteran de dónde va la canción antes de cada bloque.
    fn clock(&mut self, _clock: Clock) {}
    /// La pista que escucha por la cadena lateral; 0, ninguna.
    fn key(&self) -> usize {
        0
    }
    /// Lo que suena en esa pista en este bloque, antes de `process`. Si no llega, es que está callada.
    fn listen(&mut self, _l: &[f32], _r: &[f32]) {}
    /// Para su medidor: lo más que ha bajado la señal desde la última vez que se preguntó, en dB.
    fn meter(&mut self) -> f32 {
        0.0
    }
    /// Para la ventana del analizador: lo último que ha pasado, `SCOPE` muestras de cada lado (la izquierda y
    /// después la derecha), de la más vieja a la más nueva. Los demás contestan `false`.
    fn scope(&mut self, _out: &mut [f32]) -> bool {
        false
    }
    /// El valor con el que mueve otros mandos, de 0 a 1, si es un modulador. Se pide una vez por bloque de esos frames, después
    /// de `process`, que no se llama con la pista callada.
    fn control(&mut self, _clock: Clock, _frames: usize) -> Option<f32> {
        None
    }
    /// Dónde escribir una respuesta al impulso de esos frames (la izquierda y después la derecha), si la usa.
    fn impulse(&mut self, _frames: usize) -> Option<&mut [f32]> {
        None
    }
    /// Ya está escrita: a usarla.
    fn impulse_ready(&mut self) {}
    /// Muestras que tarda en salir por aquí lo que entra. El mezclador hace esperar lo demás, para que siga cuadrando.
    fn latency(&self) -> usize {
        0
    }
    /// Cambia el bloque por su versión con efecto, sin la señal original.
    fn process(&mut self, l: &mut [f32], r: &mut [f32]);
    /// Olvida lo que estuviera sonando.
    fn reset(&mut self);
}

/// Lo más largo que puede ser un bloque de la cadena lateral.
const MAX_BLOCK: usize = 4096;

/// Lo que oye por la cadena lateral un efecto que puede escuchar otra pista.
struct Side {
    /// La pista que escucha; 0, la propia.
    track: usize,
    key: [Vec<f32>; 2],
    /// Las muestras que llegaron de ella en este bloque.
    heard: usize,
    /// Por debajo de aquí no escucha: un grave no tiene por qué mandar. Sin él, lo oye todo.
    cut: Option<filters::Biquad>,
    filtered: [Vec<f32>; 2],
}

impl Side {
    fn new() -> Self {
        Side { track: 0, key: [vec![0.0; MAX_BLOCK], vec![0.0; MAX_BLOCK]], heard: 0, cut: None, filtered: [vec![0.0; MAX_BLOCK], vec![0.0; MAX_BLOCK]] }
    }

    /// Al mínimo, no quita nada.
    fn cut_below(&mut self, freq: f64, rate: f64) {
        if freq <= 20.5 {
            self.cut = None;
        } else {
            self.cut.get_or_insert_with(filters::Biquad::new).high_pass(freq, std::f64::consts::FRAC_1_SQRT_2, rate);
        }
    }

    /// Antes de preguntar niveles: lo que entra en este bloque.
    fn begin(&mut self, l: &[f32], r: &[f32]) {
        let Some(cut) = &mut self.cut else { return };
        let n = l.len().min(MAX_BLOCK);
        let [a, b] = &mut self.filtered;
        let (a, b) = (&mut a[..n], &mut b[..n]);
        if self.track == 0 {
            a.copy_from_slice(&l[..n]);
            b.copy_from_slice(&r[..n]);
        } else {
            let heard = self.heard.min(n);
            for (to, from) in [(&mut *a, &self.key[0]), (&mut *b, &self.key[1])] {
                to[..heard].copy_from_slice(&from[..heard]);
                to[heard..].fill(0.0);
            }
        }
        cut.process(a, b);
    }

    fn listen(&mut self, l: &[f32], r: &[f32]) {
        let n = l.len().min(MAX_BLOCK);
        self.key[0][..n].copy_from_slice(&l[..n]);
        self.key[1][..n].copy_from_slice(&r[..n]);
        self.heard = n;
    }

    /// El nivel que manda en esa muestra: el de la otra pista si escucha una (si no ha sonado en el bloque, es
    /// silencio), y si no, el de lo que entra.
    fn level(&self, i: usize, l: f32, r: f32) -> f32 {
        if self.cut.is_some() {
            self.filtered[0][i].abs().max(self.filtered[1][i].abs())
        } else if self.track == 0 {
            l.abs().max(r.abs())
        } else if i < self.heard {
            self.key[0][i].abs().max(self.key[1][i].abs())
        } else {
            0.0
        }
    }

    /// Acabado el bloque, lo que oyó ya no vale.
    fn done(&mut self) {
        self.heard = 0;
    }
}

/// Un efecto suelto, fuera del mezclador: los pedales de la guitarra.
pub fn create_effect(kind: usize, rate: f64) -> Box<dyn Effect> {
    create(kind, rate).expect("ese efecto no existe")
}

fn create(kind: usize, rate: f64) -> Option<Box<dyn Effect>> {
    Some(match kind {
        1 => Box::new(reverb::Reverb::new(rate)),
        2 => Box::new(distortion::Distortion::new(rate)),
        3 => Box::new(delay::Delay::new(rate)),
        4 => Box::new(eq::Eq::new(rate)),
        5 => Box::new(repeater::Repeater::new(rate)),
        6 => Box::new(compressor::Compressor::new(rate)),
        7 => Box::new(chorus::Chorus::new(rate)),
        8 => Box::new(chorus::Flanger::new(rate)),
        9 => Box::new(phaser::Phaser::new(rate)),
        10 => Box::new(auto_filter::AutoFilter::new(rate)),
        11 => Box::new(gate::Gate::new(rate)),
        12 => Box::new(de_esser::DeEsser::new(rate)),
        13 => Box::new(limiter::Limiter::new(rate)),
        14 => Box::new(vocoder::Vocoder::new(rate)),
        15 => Box::new(cutter::Cutter::new(rate)),
        16 => Box::new(analyzer::Analyzer::new()),
        // El afinador manda lo mismo que el analizador: lo que cambia es su ventana.
        17 => Box::new(analyzer::Analyzer::new()),
        18 => Box::new(pitcher::Pitcher::new(rate)),
        19 => Box::new(convolver::Convolver::new(rate)),
        20 => Box::new(transient::Transient::new(rate)),
        21 => Box::new(crusher::Crusher::new(rate)),
        22 => Box::new(stereo::Stereo::new(rate)),
        23 => Box::new(parametric::Parametric::new(rate)),
        24 => Box::new(multiband::Multiband::new(rate)),
        25 => Box::new(controller::Controller::new(rate)),
        26 => Box::new(exciter::Exciter::new(rate)),
        27 => Box::new(clipper::Clipper::new(rate)),
        28 => Box::new(tape::Tape::new(rate)),
        29 => Box::new(dynamic_eq::DynamicEq::new(rate)),
        30 => Box::new(amp::Amp::new(rate)),
        31 => Box::new(crate::guest::GuestEffect::new(rate)),
        _ => return None,
    })
}

/// Un valor que llega a su destino poco a poco. Antes de que suene nada, llega de golpe.
#[derive(Clone, Copy)]
struct Smooth {
    now: f64,
    target: f64,
}

impl Smooth {
    fn new(value: f64) -> Self {
        Smooth { now: value, target: value }
    }

    fn set(&mut self, value: f64, snap: bool) {
        self.target = value;
        if snap {
            self.now = value;
        }
    }

    /// Da un paso y dice si se ha movido.
    fn step(&mut self, by: f64) -> bool {
        if self.now == self.target {
            return false;
        }
        self.now += (self.target - self.now) * by;
        if (self.target - self.now).abs() <= 1e-4 * self.target.abs().max(1e-2) {
            self.now = self.target;
        }
        true
    }
}

/// Una ranura: un efecto y cuánto se mezcla con la señal original.
pub struct Slot {
    pub kind: usize,
    effect: Box<dyn Effect>,
    wet: f32,
    target: f32,
    step: f32,
    used: bool,
    /// La señal original espera a la del efecto, si llega tarde.
    dry: line::Line,
}

impl Slot {
    /// Entra con mezcla 0: al añadirlo mientras suena no se oye un salto.
    pub fn new(kind: usize, rate: f64) -> Option<Self> {
        let step = (1.0 - (-1.0 / (0.01 * rate)).exp()) as f32;
        create(kind, rate).map(|effect| Slot { kind, effect, wet: 0.0, target: 0.0, step, used: false, dry: line::Line::default() })
    }

    pub fn set(&mut self, param: usize, value: f64) {
        self.effect.set(param, value);
    }

    /// Lo que retrasa la pista. Apagado, nada.
    pub fn latency(&self) -> usize {
        if self.target == 0.0 { 0 } else { self.effect.latency() }
    }

    /// La pista que escucha por la cadena lateral; 0, ninguna.
    pub fn key(&self) -> usize {
        self.effect.key()
    }

    pub fn listen(&mut self, l: &[f32], r: &[f32]) {
        self.effect.listen(l, r);
    }

    pub fn impulse(&mut self, frames: usize) -> Option<&mut [f32]> {
        self.effect.impulse(frames)
    }

    pub fn impulse_ready(&mut self) {
        self.effect.impulse_ready();
    }

    pub fn meter(&mut self) -> f32 {
        self.effect.meter()
    }

    pub fn control(&mut self, clock: Clock, frames: usize) -> Option<f32> {
        self.effect.control(clock, frames)
    }

    pub fn scope(&mut self, out: &mut [f32]) -> bool {
        self.effect.scope(out)
    }

    pub fn set_wet(&mut self, wet: f32, snap: bool) {
        self.target = wet;
        if snap {
            self.wet = wet;
        }
    }

    /// Los que añaden algo detrás conservan la señal original hasta la mitad del mando; los que la
    /// transforman la cambian por la suya.
    fn gains(&self, wet: f32) -> (f32, f32) {
        if matches!(self.kind, 1 | 3 | 19) { ((2.0 - 2.0 * wet).min(1.0), (2.0 * wet).min(1.0)) } else { (1.0 - wet, wet) }
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32], scratch: &mut [Vec<f32>; 2], clock: Clock) {
        if self.wet == 0.0 && self.target == 0.0 {
            // Apagado no gasta, y al volver no suena lo de antes.
            if std::mem::take(&mut self.used) {
                self.effect.reset();
                self.dry.reset();
            }
            return;
        }
        self.used = true;
        let [a, b] = scratch;
        let (a, b) = (&mut a[..l.len()], &mut b[..r.len()]);
        for (to, from) in [(&mut *a, &*l), (&mut *b, &*r)] {
            for (to, from) in to.iter_mut().zip(from) {
                *to = from + TINY;
            }
        }
        self.effect.clock(clock);
        self.effect.process(a, b);
        self.dry.set(self.effect.latency());
        self.dry.process(l, r);
        for (((l, r), a), b) in l.iter_mut().zip(r.iter_mut()).zip(a).zip(b) {
            if self.wet != self.target {
                self.wet += (self.target - self.wet) * self.step;
                if (self.target - self.wet).abs() < 1e-4 {
                    self.wet = self.target;
                }
            }
            let (dry, wet) = self.gains(self.wet);
            *l = *l * dry + *a * wet;
            *r = *r * dry + *b * wet;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub const RATE: f64 = 48000.0;

    /// Pasa una señal mono por un efecto, en bloques de 128 como en el navegador.
    fn run(kind: usize, params: &[f64], input: impl Fn(usize) -> f32, frames: usize) -> [Vec<f32>; 2] {
        let mut fx = create(kind, RATE).unwrap();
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

    fn sine(freq: f64, level: f64) -> impl Fn(usize) -> f32 {
        move |i| (level * (std::f64::consts::TAU * freq * i as f64 / RATE).sin()) as f32
    }

    fn noise() -> impl Fn(usize) -> f32 {
        |i| {
            let mut x = (i as u32).wrapping_add(1).wrapping_mul(0x9E37_79B9);
            x = (x ^ (x >> 16)).wrapping_mul(0x85EB_CA6B);
            x = (x ^ (x >> 13)).wrapping_mul(0xC2B2_AE35);
            (x ^ (x >> 16)) as f32 / u32::MAX as f32 - 0.5
        }
    }

    fn impulse(i: usize) -> f32 {
        if i == 0 { 1.0 } else { 0.0 }
    }

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    fn db(x: f64) -> f64 {
        20.0 * x.log10()
    }

    /// Amplitud de esa frecuencia dentro de la señal.
    fn tone(x: &[f32], freq: f64) -> f64 {
        let (mut re, mut im, mut sum) = (0.0, 0.0, 0.0);
        for (i, v) in x.iter().enumerate() {
            let w = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / x.len() as f64).cos();
            let p = std::f64::consts::TAU * freq * i as f64 / RATE;
            re += *v as f64 * w * p.cos();
            im += *v as f64 * w * p.sin();
            sum += w;
        }
        2.0 * re.hypot(im) / sum
    }

    // Reverb: tamaño, duración, retardo previo, corte de graves, corte de agudos.
    #[test]
    fn reverb_lasts_what_it_says_and_keeps_its_level() {
        for seconds in [0.5, 2.0, 6.0] {
            for size in [0.0, 0.5, 1.0] {
                let [l, r] = run(1, &[size, seconds, 0.0, 20.0, 20000.0], impulse, (RATE * seconds * 1.2) as usize);
                let at = |t: f64| rms(&l[(RATE * (t - 0.05)) as usize..(RATE * (t + 0.05)) as usize]);
                let drop = db(at(seconds * 0.8)) - db(at(seconds * 0.3));
                assert!((drop + 30.0).abs() < 4.0, "{seconds} s, tamaño {size}: {drop} dB en media duración");
                assert!(l != r);
            }
            let [l, _] = run(1, &[0.5, seconds, 0.0, 20.0, 20000.0], noise(), 48000 * 8);
            let level = db(rms(&l[48000 * 6..])) - db(rms(&(0..48000).map(noise()).collect::<Vec<_>>()));
            assert!(level.abs() < 3.0, "{seconds} s: {level} dB");
        }
    }

    #[test]
    fn reverb_waits_the_predelay_and_cuts_both_ends() {
        let first = |pre: f64| {
            let [l, _] = run(1, &[0.5, 1.0, pre, 20.0, 20000.0], impulse, 48000);
            l.iter().position(|x| x.abs() > 1e-4).unwrap()
        };
        assert_eq!(first(0.1) - first(0.0), 4800);
        let level = |freq: f64, low: f64, high: f64| rms(&run(1, &[0.5, 1.0, 0.0, low, high], sine(freq, 0.5), 96000)[0][48000..]);
        assert!(level(8000.0, 20.0, 1500.0) < level(8000.0, 20.0, 20000.0) * 0.3);
        assert!(level(40.0, 600.0, 20000.0) < level(40.0, 20.0, 20000.0) * 0.3);
    }

    // Y detrás, cuánto espera para volver y cuánto dura abierta tras cada golpe.
    #[test]
    fn reverb_comes_back_later_and_is_gated_after_each_hit() {
        let kick = |i: usize| {
            let i = i % 24000;
            if i < 9600 { sine(60.0, 0.9)(i) * (1.0 - i as f32 / 9600.0).powi(2) } else { 0.0 }
        };
        // Un golpe cada medio segundo, que vuelve a la mitad y se corta antes del siguiente.
        let [l, _] = run(1, &[0.3, 2.0, 0.0, 20.0, 20000.0, 0.25, 0.2], kick, 24000 * 4);
        for hit in 1..4 {
            let level = |from: usize, to: usize| rms(&l[hit * 24000 + from..hit * 24000 + to]);
            let open = level(13500, 21000);
            assert!(open > 0.05, "{open}");
            assert!(level(0, 11500) < open * 1e-3, "golpe {hit}: {}", level(0, 11500) / open);
            assert!(level(23500, 24000) < open * 0.01);
        }
        // Sin puerta, la cola sigue.
        let [l, _] = run(1, &[0.3, 2.0, 0.0, 20.0, 20000.0, 0.25, 0.0], kick, 48000);
        assert!(rms(&l[24000..35000]) > 0.02);
    }

    #[test]
    fn the_gate_opens_again_over_a_loud_tail() {
        // Un bombo saturado llega al siguiente casi con el mismo nivel: se distingue por el ataque.
        let kick = |i: usize| {
            let t = (i % 16000) as f64 / RATE;
            (0.8 * (std::f64::consts::TAU * (50.0 * t + 6.0 * (1.0 - (-t / 0.01).exp()))).sin()
                + 0.5 * (-t / 0.002).exp() * (std::f64::consts::TAU * 3000.0 * t).cos()) as f32
        };
        let [l, _] = run(1, &[0.3, 2.0, 0.0, 20.0, 20000.0, 0.0, 0.15], kick, 16000 * 6);
        for hit in 1..6 {
            let level = |from: usize, to: usize| rms(&l[hit * 16000 + from..hit * 16000 + to]);
            assert!(level(1000, 6500) > 0.1);
            assert!(level(10000, 15900) < level(1000, 6500) * 0.01, "golpe {hit}");
        }
    }

    // Distorsión: ganancia en dB, forma, tono, salida en dB.
    #[test]
    fn distortion_is_bounded_and_barely_aliases() {
        for shape in 0..4 {
            let [x, _] = run(2, &[24.0, shape as f64, 20000.0, 0.0], sine(5000.0, 0.9), 48000);
            let x = &x[24000..];
            assert!(x.iter().all(|v| v.abs() < 2.0));
            assert!(tone(x, 5000.0) > 0.1, "forma {shape}");
            // El armónico 9, de 45 kHz, se doblaría en 3 kHz.
            assert!(db(tone(x, 3000.0)) < -60.0, "forma {shape}: {} dB", db(tone(x, 3000.0)));
        }
    }

    #[test]
    fn distortion_without_drive_leaves_quiet_sounds_almost_alone() {
        let [x, _] = run(2, &[0.0, 1.0, 20000.0, 0.0], sine(440.0, 0.5), 48000);
        assert!((tone(&x[24000..], 440.0) - 0.5).abs() < 0.005);
        assert!(db(tone(&x[24000..], 1320.0)) < -80.0);
        let [x, _] = run(2, &[0.0, 1.0, 20000.0, -6.0], sine(440.0, 0.5), 48000);
        assert!((tone(&x[24000..], 440.0) - 0.2506).abs() < 0.003);
    }

    // Delay: segundos, realimentación, corte de agudos, ping-pong.
    #[test]
    fn delay_repeats_on_time_and_each_repeat_is_quieter() {
        let [l, r] = run(3, &[0.1, 0.5, 20000.0, 0.0], impulse, 20000);
        let peak = |x: &[f32], at: usize| x[at - 2..at + 20].iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(l[..4799].iter().all(|x| x.abs() < 1e-6));
        assert!(peak(&l, 4800) > 0.7 && l == r);
        assert!((peak(&l, 9600) / peak(&l, 4800) - 0.5).abs() < 0.15);
        // En ping-pong, cada repetición sale por un lado.
        let [l, r] = run(3, &[0.1, 0.5, 20000.0, 1.0], impulse, 20000);
        assert!(peak(&l, 4800) > 0.7 && peak(&r, 4800) < 1e-6);
        assert!(peak(&r, 9600) > 0.3 && peak(&l, 9600) < 1e-6);
    }

    #[test]
    fn delay_changes_its_time_without_clicks() {
        let mut fx = create(3, RATE).unwrap();
        for (i, v) in [0.25, 0.0, 20000.0, 0.0].into_iter().enumerate() {
            fx.set(i, v);
        }
        let mut last = 0.0f32;
        let mut step = 0.0f32;
        for block in 0..800 {
            if block > 200 && block % 10 == 0 {
                fx.set(0, 0.1 + (block % 70) as f64 * 0.01);
            }
            let mut l: Vec<f32> = (0..128).map(|i| sine(100.0, 0.5)(block * 128 + i)).collect();
            let mut r = l.clone();
            fx.process(&mut l, &mut r);
            for x in l {
                if block > 200 {
                    step = step.max((x - last).abs());
                }
                last = x;
            }
        }
        assert!(step < 0.02, "{step}");
    }

    // Ecualizador: ganancia y frecuencia de graves, medios y agudos.
    #[test]
    fn eq_moves_each_band_and_flat_changes_nothing() {
        let flat = [0.0, 100.0, 0.0, 1000.0, 0.0, 8000.0];
        let gain = |params: &[f64], freq: f64| db(tone(&run(4, params, sine(freq, 0.25), 48000)[0][24000..], freq) / 0.25);
        for freq in [50.0, 1000.0, 15000.0] {
            assert!(gain(&flat, freq).abs() < 0.01);
        }
        for (band, freq) in [(0, 20.0), (2, 1000.0), (4, 18000.0)] {
            for level in [-12.0, 12.0] {
                let mut params = flat;
                params[band] = level;
                assert!((gain(&params, freq) - level).abs() < 1.0, "banda {band}: {}", gain(&params, freq));
                let far = if band == 4 { 100.0 } else { 12000.0 };
                assert!(gain(&params, far).abs() < 1.0);
            }
        }
    }

    #[test]
    fn nothing_blows_up_with_extreme_settings_changing_all_the_time() {
        for (kind, low, high) in [
            (1, vec![0.0, 0.1, 0.0, 20.0, 500.0, 0.0, 0.0], vec![1.0, 20.0, 0.25, 1000.0, 20000.0, 4.0, 0.3]),
            (2, vec![0.0, 0.0, 500.0, -24.0], vec![48.0, 3.0, 20000.0, 12.0]),
            (3, vec![0.001, 0.0, 200.0, 0.0], vec![4.0, 1.0, 20000.0, 1.0]),
            (4, vec![-18.0, 20.0, -18.0, 100.0, -18.0, 1000.0], vec![18.0, 1000.0, 18.0, 10000.0, 18.0, 20000.0]),
        ] {
            let mut fx = create(kind, RATE).unwrap();
            let mut peak = 0.0f32;
            for block in 0..4000 {
                for (i, (a, b)) in low.iter().zip(&high).enumerate() {
                    fx.set(i, if (block / (7 + i)) % 2 == 0 { *a } else { *b });
                }
                let mut l: Vec<f32> = (0..128).map(|i| noise()(block * 128 + i)).collect();
                let mut r = l.clone();
                fx.process(&mut l, &mut r);
                peak = l.iter().chain(&r).fold(peak, |m, x| if x.is_finite() { m.max(x.abs()) } else { f32::INFINITY });
            }
            assert!(peak < 60.0, "efecto {kind}: {peak}");
        }
    }

    #[test]
    #[ignore = "mide lo que tarda"]
    fn cost_of_each_sounding_and_in_silence() {
        for kind in 1..=30 {
            let mut slot = Slot::new(kind, RATE).unwrap();
            slot.set_wet(0.7, true);
            let mut scratch = [vec![0.0; 128], vec![0.0; 128]];
            let mut played = |from: usize, blocks: usize, level: f32| {
                let start = std::time::Instant::now();
                for block in from..from + blocks {
                    let mut l: Vec<f32> = (0..128).map(|i| level * noise()(block * 128 + i)).collect();
                    let mut r = l.clone();
                    slot.process(&mut l, &mut r, &mut scratch, Clock::STOPPED);
                }
                start.elapsed().as_secs_f64() * 100.0 / (blocks as f64 * 128.0 / RATE)
            };
            let sounding = played(0, 3000, 0.3);
            // Lo que tarda en apagarse, y ya apagado del todo.
            let fading: Vec<String> = (1..=6).map(|i| format!("{:5.2}", played(3000 * i, 3000, 0.0))).collect();
            println!("efecto {kind:2}: sonando {sounding:5.2} %, callado {}", fading.join(" "));
        }
    }

    #[test]
    fn silence_never_turns_into_denormal_numbers() {
        for kind in 1..5 {
            let mut slot = Slot::new(kind, RATE).unwrap();
            slot.set_wet(1.0, true);
            let mut scratch = [vec![0.0; 128], vec![0.0; 128]];
            for block in 0..2000 {
                let mut l: Vec<f32> = (0..128).map(|i| if block < 10 { noise()(block * 128 + i) } else { 0.0 }).collect();
                let mut r = l.clone();
                slot.process(&mut l, &mut r, &mut scratch, Clock::STOPPED);
                assert!(!l.iter().chain(&r).any(|x| x.is_subnormal()), "efecto {kind}, bloque {block}");
            }
        }
    }

    // Modelador de golpes: ataque, cola, tiempo, salida.
    #[test]
    fn transient_changes_the_hit_and_the_tail_and_nothing_else() {
        let hits = |i: usize| {
            let t = (i % 24000) as f64 / RATE;
            ((-t * 12.0).exp() * 0.4) as f32 * sine(1000.0, 1.0)(i)
        };
        let of = |attack: f64, sustain: f64| run(20, &[attack, sustain, 0.02, 0.0], hits, 96000)[0].clone();
        let level = |x: &[f32], from: usize, to: usize| db(rms(&x[72000 + from..72000 + to]));
        let same = of(0.0, 0.0);
        assert!(same.iter().enumerate().all(|(i, x)| (x - hits(i)).abs() < 1e-6));
        // El golpe, los primeros 5 ms; la cola, desde 150.
        let change = |x: &[f32]| (level(x, 0, 240) - level(&same, 0, 240), level(x, 7200, 14400) - level(&same, 7200, 14400));
        let (hit, tail) = change(&of(1.0, 0.0));
        assert!(hit > 3.0 && tail.abs() < 1.0, "{hit} {tail}");
        let (hit, tail) = change(&of(-1.0, 0.0));
        assert!(hit < -3.0 && tail.abs() < 1.0, "{hit} {tail}");
        let (hit, tail) = change(&of(0.0, 1.0));
        assert!(tail > 3.0 && hit.abs() < 4.0, "{hit} {tail}");
        // Un tono seguido no tiene ni lo uno ni lo otro.
        let steady = &run(20, &[1.0, 1.0, 0.02, 0.0], sine(1000.0, 0.4), 96000)[0];
        assert!((db(tone(&steady[48000..], 1000.0)) - db(0.4)).abs() < 1.0);
    }

    // Reductor: bits, frecuencia, desorden, corte de agudos.
    #[test]
    fn crusher_keeps_few_levels_and_few_samples() {
        let [x, _] = run(21, &[3.0, 48000.0, 0.0, 20000.0], sine(200.0, 0.9), 9600);
        let mut levels: Vec<i32> = x.iter().map(|v| (v * 1000.0).round() as i32).collect();
        levels.sort_unstable();
        levels.dedup();
        assert!(levels.len() <= 9, "{levels:?}");
        // A la octava parte, cada muestra dura ocho.
        let [x, _] = run(21, &[16.0, 6000.0, 0.0, 20000.0], sine(200.0, 0.9), 9600);
        let changes = x.windows(2).filter(|w| w[0] != w[1]).count();
        assert!((1100..=1200).contains(&changes), "{changes}");
        assert!((tone(&x[4800..], 200.0) - 0.9).abs() < 0.02);
        // Con todo abierto, casi lo mismo.
        let [x, _] = run(21, &[16.0, 48000.0, 0.0, 20000.0], sine(200.0, 0.9), 9600);
        assert!(x.iter().enumerate().all(|(i, v)| (v - sine(200.0, 0.9)(i)).abs() < 1e-4));
        assert!(run(21, &[8.0, 3000.0, 1.0, 5000.0], noise(), 9600)[0].iter().all(|v| v.is_finite() && v.abs() < 1.0));
    }

    // Imagen: graves en mono, anchura, anchura de los agudos y desde dónde, centro.
    #[test]
    fn stereo_puts_the_lows_in_the_middle_and_widens_the_highs() {
        let run = |params: [f64; 5], freq: f64| {
            let mut fx = create(22, RATE).unwrap();
            params.iter().enumerate().for_each(|(i, v)| fx.set(i, *v));
            // Solo en la izquierda.
            let mut l: Vec<f32> = (0..48000).map(sine(freq, 0.5)).collect();
            let mut r = vec![0.0; 48000];
            for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
                fx.process(l, r);
            }
            (tone(&l[24000..], freq), tone(&r[24000..], freq))
        };
        let close = |a: f64, b: f64| (a - b).abs() < 0.03;
        let (l, r) = run([20.0, 1.0, 1.0, 4000.0, 0.0], 50.0);
        assert!(close(l, 0.5) && close(r, 0.0));
        let (l, r) = run([300.0, 1.0, 1.0, 4000.0, 0.0], 40.0);
        assert!(close(l, 0.25) && close(r, 0.25), "{l} {r}");
        let (l, r) = run([300.0, 1.0, 1.0, 4000.0, 0.0], 5000.0);
        assert!(close(l, 0.5) && close(r, 0.0), "{l} {r}");
        let (l, r) = run([20.0, 0.0, 1.0, 4000.0, 0.0], 1000.0);
        assert!(close(l, 0.25) && close(r, 0.25));
        // El doble de anchos los agudos, y los medios como estaban.
        let (l, r) = run([20.0, 1.0, 2.0, 2000.0, 0.0], 12000.0);
        assert!(close(l, 0.75) && close(r, 0.25), "{l} {r}");
        let (l, r) = run([20.0, 1.0, 2.0, 4000.0, 0.0], 300.0);
        assert!(close(l, 0.5) && close(r, 0.0), "{l} {r}");
    }

    // Paramétrico: tipo, frecuencia, ganancia y anchura de cada banda.
    #[test]
    fn parametric_bands_do_what_their_type_says() {
        let gain = |band: [f64; 4], freq: f64| db(tone(&run(23, &band, sine(freq, 0.25), 48000)[0][24000..], freq) / 0.25);
        let near = |got: f64, want: f64, by: f64| assert!((got - want).abs() < by, "{got} en vez de {want}");
        near(gain([0.0, 1000.0, 12.0, 1.0], 1000.0), 0.0, 0.01);
        near(gain([1.0, 1000.0, 12.0, 1.0], 1000.0), 12.0, 0.1);
        // Más estrecha, alcanza menos.
        assert!(gain([1.0, 1000.0, 12.0, 8.0], 1500.0) < 1.5 && gain([1.0, 1000.0, 12.0, 0.5], 1500.0) > 7.0);
        near(gain([2.0, 500.0, -9.0, 1.0], 40.0), -9.0, 0.3);
        near(gain([3.0, 2000.0, 6.0, 1.0], 15000.0), 6.0, 0.3);
        // Los cortes: 3 dB en su sitio, y 12 o 24 por octava.
        near(gain([4.0, 400.0, 0.0, 0.7071], 400.0), -3.0, 0.2);
        near(gain([4.0, 400.0, 0.0, 0.7071], 100.0), -24.1, 0.8);
        near(gain([5.0, 400.0, 0.0, 0.7071], 400.0), -3.0, 0.2);
        near(gain([5.0, 400.0, 0.0, 0.7071], 200.0), -24.1, 0.8);
        near(gain([6.0, 1000.0, 0.0, 0.7071], 4000.0), -24.5, 1.5);
        near(gain([7.0, 1000.0, 0.0, 0.7071], 2000.0), -24.5, 1.0);
        assert!(gain([8.0, 1000.0, 0.0, 4.0], 1000.0) < -50.0);
        near(gain([8.0, 1000.0, 0.0, 4.0], 3000.0), 0.0, 0.3);
    }

    // Lo que añaden al final de su lista el compresor, la puerta, el delay y el filtro con LFO.
    #[test]
    fn dynamics_can_ignore_the_lows() {
        let low = |cut: f64| rms(&run(6, &[-30.0, 20.0, 0.001, 0.05, 0.0, 0.0, 0.0, cut], sine(50.0, 0.5), 48000)[0][24000..]);
        assert!(db(low(20.0)) < -20.0 && db(low(1000.0)) > -9.5, "{} {}", db(low(20.0)), db(low(1000.0)));
        // Lo agudo manda igual.
        let high = rms(&run(6, &[-30.0, 20.0, 0.001, 0.05, 0.0, 0.0, 0.0, 1000.0], sine(5000.0, 0.5), 48000)[0][24000..]);
        assert!(db(high) < -20.0);
        let gate = |cut: f64| rms(&run(11, &[-20.0, 0.0005, 0.0, 0.01, -80.0, 0.0, cut], sine(50.0, 0.5), 48000)[0][24000..]);
        assert!(gate(20.0) > 0.3 && gate(1000.0) < 1e-3);
    }

    #[test]
    fn delay_can_go_in_milliseconds_and_lose_its_lows() {
        let first = |params: &[f64]| run(3, params, impulse, 24000)[0].iter().position(|x| x.abs() > 0.1).unwrap();
        assert_eq!(first(&[0.25, 0.0, 20000.0, 0.0]), 12000);
        assert_eq!(first(&[0.25, 0.0, 20000.0, 0.0, 20.0, 1.0, 0.1]), 4800);
        assert_eq!(first(&[0.25, 0.0, 20000.0, 0.0, 20.0, 0.0, 0.1]), 12000);
        let level = |freq: f64, cut: f64| rms(&run(3, &[0.01, 0.0, 20000.0, 0.0, cut], sine(freq, 0.5), 48000)[0][24000..]);
        assert!(level(50.0, 1000.0) < level(50.0, 20.0) * 0.1 && level(8000.0, 1000.0) > level(8000.0, 20.0) * 0.9);
    }

    #[test]
    fn auto_filter_opens_with_what_comes_in() {
        // Paso bajo en 200 Hz, sin LFO: con el seguidor, un sonido fuerte lo abre y uno flojo no.
        let through = |level: f64, follow: f64| tone(&run(10, &[0.0, 200.0, 0.0, 0.0, 5.0, 0.0, 0.0, 0.0, follow, 0.1], sine(2000.0, level), 48000)[0][24000..], 2000.0) / level;
        assert!(through(0.8, 0.0) < 0.05);
        assert!(through(0.8, 5.0) > 0.7, "{}", through(0.8, 5.0));
        assert!(through(0.004, 5.0) < 0.1);
    }
}

/// Lo que usan las pruebas de varios efectos.
#[cfg(test)]
mod testing {
    use std::f64::consts::TAU;

    pub fn sine(freq: f64, level: f64, frames: usize) -> Vec<f32> {
        (0..frames).map(|i| (level * (TAU * freq * i as f64 / 48000.0).sin()) as f32).collect()
    }

    /// Lo que hay a esa frecuencia, en amplitud. Con ventana, para que no importe dónde se corte.
    pub fn at(x: &[f32], freq: f64) -> f64 {
        let n = x.len() as f64;
        let (re, im) = x.iter().enumerate().fold((0.0, 0.0), |(re, im), (i, x)| {
            let window = 0.5 - 0.5 * (TAU * i as f64 / n).cos();
            let (s, c) = (TAU * freq * i as f64 / 48000.0).sin_cos();
            (re + *x as f64 * window * c, im + *x as f64 * window * s)
        });
        4.0 * (re * re + im * im).sqrt() / n
    }
}
