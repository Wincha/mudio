//! Voz cantada por formantes. Una fuente como la de las cuerdas vocales (el pulso de aire de cada vuelta, que se abre despacio y
//! se cierra de golpe, y algo de soplido) pasa por las resonancias en cascada del tracto vocal: cinco que se mueven de un fonema a
//! otro, y las altas, que dan claridad. Las consonantes ponen además ruido. Cada nota trae su sílaba: su consonante suena al empezar, la vocal se sostiene y lo
//! que la cierra llega antes de soltarla. Sin grabaciones de nadie.

use crate::instrument::{Instrument, SynthNote};
use crate::slide::{Slide, Slides};
use crate::sampler::{apply_gain, GAIN_SMOOTH};
use crate::math::from_db;
use std::f64::consts::{PI, TAU};

// El orden tiene que coincidir con `core/voice.ts`.
/// Varias a la vez, o una que enlaza las notas.
const MONO: usize = 0;
/// Semitonos que se mueven los formantes: el tamaño de quien canta.
const SIZE: usize = 1;
/// Hasta dónde llega la voz antes de apagarse, en Hz.
const TONE: usize = 2;
const BREATH: usize = 3;
/// Cuánta voz hay. Con cero, susurra.
const VOICING: usize = 4;
const GROWL: usize = 5;
const CONSONANTS: usize = 6;
/// Lo que duran las consonantes, sobre lo normal.
const SLOW: usize = 7;
const VIBRATO: usize = 8;
const VIBRATO_RATE: usize = 9;
const VIBRATO_DELAY: usize = 10;
const GLIDE: usize = 11;
/// Semitonos por debajo de los que empieza una nota suelta. En negativo, por encima.
const SCOOP: usize = 12;
const HUMAN: usize = 13;
const ATTACK: usize = 14;
const RELEASE: usize = 15;
/// Cuántas voces cantan a la vez lo mismo.
const CHOIR: usize = 16;
const DETUNE: usize = 17;
const SPREAD: usize = 18;
const OUTPUT: usize = 19;
/// Lo que aprietan las cuerdas: suelta suena dulce, casi un silbido; apretada, llena de armónicos.
const TENSION: usize = 20;
/// Junta los formantes de arriba, como quien canta ópera para que se le oiga.
const RING: usize = 21;
/// Cuánto sale por la nariz.
const NASAL: usize = 22;
pub const PARAMS: usize = 23;

const VOICES: usize = 8;
const CHUNK: usize = 16;
const CHOIR_MAX: usize = 7;
/// Los números de cada sílaba en la tabla: cuántos fonemas y cuáles.
const SLOT: usize = 16;
const TABLE: usize = 8 * 2048;
/// Segundos del fundido al cortar o al enlazar.
const DECLICK: f64 = 0.012;
/// Una nota que empieza antes de que pase esto desde la anterior va enlazada, en segundos.
const JOIN: f64 = 0.08;
/// Lo más que ocupan las consonantes de una nota.
const CLOSED: f64 = 0.55;
/// Lo que tardan en moverse los formantes y los niveles, en segundos: es lo que junta un fonema con el siguiente.
const MOVE: f64 = 0.034;
const LEVEL: f64 = 0.01;
/// Lo más que amplifican los formantes el tono que se canta.
const EVEN: f64 = 2.5;
/// Deja la voz al nivel de los demás instrumentos.
const LOUD: f64 = 0.07;
/// El quinto formante no distingue sonidos: da la presencia de la voz.
const FIFTH: f64 = 4500.0;
const WIDTHS: [f64; 5] = [80.0, 100.0, 140.0, 220.0, 320.0];
/// Las resonancias de más arriba, quietas: sin ellas la voz se apaga a partir del quinto. Centro y anchura, en Hz.
const HIGH: [(f64, f64); 4] = [(5500.0, 240.0), (6500.0, 300.0), (7600.0, 400.0), (8800.0, 550.0)];
/// La nariz: dónde resuena, y lo ancha que es.
const NOSE: (f64, f64) = (980.0, 220.0);

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Vowel,
    /// Suena con voz mientras dura: nasales, líquidas y aproximantes.
    Sonor,
    /// Cierra y suelta de golpe.
    Stop,
    Hiss,
    /// Golpes de lengua: uno, o varios.
    Tap,
    /// Aire por la boca, ya puesta para lo que sigue.
    Air,
}
use Kind::*;

#[derive(Clone, Copy)]
struct Phoneme {
    kind: Kind,
    formants: [f64; 4],
    /// Voz y ruido, de 0 a 1, y dónde está ese ruido y lo ancho que es, en Hz.
    voice: f64,
    noise: f64,
    at: f64,
    wide: f64,
    seconds: f64,
}

const fn ph(kind: Kind, formants: [f64; 4], voice: f64, noise: f64, at: f64, wide: f64, seconds: f64) -> Phoneme {
    Phoneme { kind, formants, voice, noise, at, wide, seconds }
}
const fn vowel(formants: [f64; 4]) -> Phoneme {
    ph(Vowel, formants, 1.0, 0.0, 1000.0, 500.0, 0.1)
}

/// En el orden de `PHONEMES` de `core/speech.ts`: solo se añade al final.
const PHONEMES: [Phoneme; 44] = [
    ph(Vowel, [720.0, 1250.0, 2470.0, 3600.0], 0.0, 0.0, 1000.0, 500.0, 0.05), // silencio
    vowel([700.0, 1280.0, 2220.0, 3600.0]), // a
    vowel([420.0, 1950.0, 2520.0, 3700.0]), // e
    vowel([280.0, 2420.0, 2850.0, 3700.0]), // i
    vowel([430.0, 900.0, 2380.0, 3500.0]), // o
    vowel([300.0, 830.0, 2230.0, 3400.0]), // u
    ph(Sonor, [260.0, 2300.0, 2850.0, 3700.0], 0.68, 0.0, 1000.0, 500.0, 0.101), // j: tie-rra
    ph(Sonor, [290.0, 700.0, 2190.0, 3400.0], 0.68, 0.0, 1000.0, 500.0, 0.101), // w: hue-so
    ph(Sonor, [230.0, 1000.0, 2090.0, 3300.0], 0.38, 0.0, 1000.0, 500.0, 0.126), // m
    ph(Sonor, [230.0, 1600.0, 2470.0, 3400.0], 0.38, 0.0, 1000.0, 500.0, 0.118), // n
    ph(Sonor, [230.0, 2150.0, 2660.0, 3500.0], 0.38, 0.0, 1000.0, 500.0, 0.143), // ñ
    ph(Sonor, [320.0, 1450.0, 2570.0, 3500.0], 0.51, 0.0, 1000.0, 500.0, 0.101), // l
    ph(Tap, [390.0, 1450.0, 2330.0, 3400.0], 0.7, 0.0, 1000.0, 500.0, 0.035), // r: ca-ra
    ph(Tap, [390.0, 1350.0, 2190.0, 3300.0], 0.75, 0.0, 1000.0, 500.0, 0.12), // rr
    ph(Sonor, [260.0, 2200.0, 2760.0, 3600.0], 0.51, 0.03, 3200.0, 1800.0, 0.118), // y, ll
    ph(Stop, [270.0, 850.0, 2190.0, 3400.0], 0.0, 0.17, 900.0, 1200.0, 0.064), // p
    ph(Stop, [270.0, 1750.0, 2570.0, 3600.0], 0.0, 0.25, 4200.0, 3000.0, 0.064), // t
    ph(Stop, [270.0, 1950.0, 2380.0, 3500.0], 0.0, 0.25, 1520.0, 900.0, 0.094), // k
    ph(Stop, [250.0, 1040.0, 2190.0, 3400.0], 0.28, 0.06, 700.0, 900.0, 0.047), // b
    ph(Stop, [250.0, 1700.0, 2520.0, 3500.0], 0.28, 0.07, 3500.0, 2500.0, 0.043), // d
    ph(Stop, [250.0, 1850.0, 2330.0, 3500.0], 0.28, 0.07, 1800.0, 900.0, 0.047), // g
    ph(Stop, [270.0, 2050.0, 2660.0, 3700.0], 0.0, 0.45, 3300.0, 1800.0, 0.102), // ch
    ph(Hiss, [300.0, 1100.0, 2280.0, 3400.0], 0.0, 0.13, 5500.0, 6000.0, 0.09), // f
    ph(Hiss, [300.0, 1700.0, 2570.0, 3700.0], 0.0, 0.29, 6600.0, 2600.0, 0.1), // s
    ph(Hiss, [300.0, 1500.0, 2470.0, 3600.0], 0.0, 0.14, 6000.0, 6000.0, 0.09), // z: za-pa-to
    ph(Hiss, [450.0, 1500.0, 2380.0, 3500.0], 0.0, 0.22, 1900.0, 1300.0, 0.09), // j: ja-món
    ph(Hiss, [300.0, 1900.0, 2570.0, 3600.0], 0.0, 0.31, 3300.0, 1700.0, 0.1), // sh
    ph(Hiss, [270.0, 1700.0, 2570.0, 3700.0], 0.4, 0.14, 6300.0, 2600.0, 0.08), // s con voz
    ph(Hiss, [270.0, 1100.0, 2280.0, 3400.0], 0.45, 0.06, 5000.0, 5000.0, 0.06), // v
    vowel([470.0, 1450.0, 2380.0, 3500.0]), // vocal neutra
    vowel([550.0, 1800.0, 2420.0, 3600.0]), // e abierta
    vowel([550.0, 1000.0, 2380.0, 3500.0]), // o abierta
    vowel([350.0, 1990.0, 2470.0, 3650.0]), // ɪ
    vowel([400.0, 1020.0, 2190.0, 3400.0]), // ʊ
    vowel([580.0, 1190.0, 2330.0, 3450.0]), // ʌ
    vowel([610.0, 1720.0, 2330.0, 3600.0]), // æ
    vowel([260.0, 1850.0, 2190.0, 3300.0]), // ü
    vowel([360.0, 1550.0, 2230.0, 3400.0]), // ø
    ph(Sonor, [380.0, 1200.0, 1570.0, 3300.0], 0.64, 0.0, 1000.0, 500.0, 0.118), // ɹ
    ph(Hiss, [290.0, 1800.0, 2470.0, 3500.0], 0.4, 0.19, 3000.0, 1700.0, 0.08), // ʒ
    ph(Sonor, [240.0, 1900.0, 2280.0, 3400.0], 0.38, 0.0, 1000.0, 500.0, 0.126), // ŋ
    ph(Hiss, [300.0, 1500.0, 2470.0, 3600.0], 0.5, 0.04, 5500.0, 6000.0, 0.05), // ð
    ph(Air, [450.0, 1500.0, 2380.0, 3500.0], 0.0, 0.8, 1000.0, 500.0, 0.06), // h
    ph(Air, [450.0, 1500.0, 2380.0, 3500.0], 0.0, 0.6, 1000.0, 500.0, 0.03), // ʰ
];

/// Los que sonarían a clic si cambiaran de golpe.
const fn is_smooth(param: usize) -> bool {
    !matches!(param, MONO | CHOIR)
}

/// De -1 a 1.
fn random(seed: &mut u32) -> f64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 17;
    *seed ^= *seed << 5;
    *seed as f64 / u32::MAX as f64 * 2.0 - 1.0
}

/// Una resonancia de dos polos, con ganancia uno en lo grave: en cascada dan solas el nivel de cada formante.
#[derive(Clone, Copy, Default)]
struct Pole {
    a: f64,
    b: f64,
    c: f64,
    y: [f64; 2],
}

impl Pole {
    fn tune(&mut self, hz: f64, width: f64, rate: f64) {
        let r = (-PI * width / rate).exp();
        self.c = -r * r;
        self.b = 2.0 * r * (TAU * (hz / rate).min(0.45)).cos();
        self.a = 1.0 - self.b - self.c;
    }
    fn run(&mut self, x: f64) -> f64 {
        let y = self.a * x + self.b * self.y[0] + self.c * self.y[1];
        self.y = [y, self.y[0]];
        y
    }
    /// Lo que amplifica en esa frecuencia.
    fn gain(&self, hz: f64, rate: f64) -> f64 {
        let w = TAU * (hz / rate).min(0.45);
        let re = 1.0 - self.b * w.cos() - self.c * (2.0 * w).cos();
        let im = self.b * w.sin() + self.c * (2.0 * w).sin();
        self.a / (re * re + im * im).sqrt()
    }
}

#[derive(Clone)]
struct Singer {
    active: bool,
    started: bool,
    id: f64,
    order: u64,
    start_frame: f64,
    /// Frames hasta soltar la tecla, hasta cortar, y desde que empezó.
    key_left: f64,
    cut_left: f64,
    age: f64,
    note: f64,
    /// Semitonos que le faltan para llegar a su nota al empezar, y si viene enlazada con la anterior.
    from: f64,
    joined: bool,
    velocity: f64,
    gain: [f64; 2],
    /// La sílaba: sus fonemas, por cuál va, los frames que lleva en él y a cuánto se encogen para caber en la nota.
    word: [u8; SLOT],
    length: usize,
    at: usize,
    spent: f64,
    squeeze: f64,
    /// Nivel de la nota entera, y el del fundido al cortarla.
    envelope: f64,
    fade: Option<f64>,
    /// Lo que suena ahora, camino de lo que pide el fonema.
    formants: [f64; 4],
    voice: f64,
    noise: f64,
    hiss: Pole,
    phases: [f64; CHOIR_MAX],
    sub: f64,
    vibrato: f64,
    drift: [f64; 2],
    tilt: [f64; 2],
    tracts: [[Pole; 5]; 2],
    high: [[Pole; HIGH.len()]; 2],
    nose: [Pole; 2],
    /// El soplido que pasa por la boca (la h, y lo que suelta una p, una t o una k), y lo que varía cada golpe de voz.
    aspired: f64,
    shimmer: f64,
    low: [f64; 2],
    even: f64,
    seed: u32,
    /// El tono de ahora, en semitonos: de él sale la siguiente si va enlazada.
    pitch: f64,
}

impl Singer {
    fn idle() -> Self {
        Singer {
            active: false, started: false, id: 0.0, order: 0, start_frame: 0.0, key_left: 0.0, cut_left: f64::INFINITY, age: 0.0,
            note: 60.0, from: 0.0, joined: false, velocity: 1.0, gain: [1.0; 2], word: [0; SLOT], length: 0, at: 0, spent: 0.0,
            squeeze: 1.0, envelope: 0.0, fade: None, formants: PHONEMES[1].formants, voice: 0.0, noise: 0.0, hiss: Pole::default(),
            phases: [0.0; CHOIR_MAX], sub: 0.0, vibrato: 0.0, drift: [0.0; 2], tilt: [0.0; 2], tracts: [[Pole::default(); 5]; 2],
            high: [[Pole::default(); HIGH.len()]; 2], nose: [Pole::default(); 2], aspired: 0.0, shimmer: 1.0,
            low: [0.0; 2], even: 1.0, seed: 1, pitch: 60.0,
        }
    }

    fn phoneme(&self) -> &'static Phoneme {
        &PHONEMES[self.word[self.at] as usize]
    }
    /// Cómo se pone la boca: en la h, y al soltar una consonante, ya como lo que sigue.
    fn shape(&self, ahead: bool) -> [f64; 4] {
        let next = if ahead && self.at + 1 < self.length { self.at + 1 } else { self.at };
        PHONEMES[self.word[next] as usize].formants
    }

    /// Segundos que piden los fonemas de ese tramo.
    fn seconds(&self, range: std::ops::Range<usize>) -> f64 {
        self.word[range].iter().map(|&p| PHONEMES[p as usize].seconds).sum()
    }

    /// El que se sostiene: la vocal o, sin ninguna, el último.
    fn nucleus(&self) -> usize {
        self.word[..self.length].iter().position(|&p| PHONEMES[p as usize].kind == Vowel).unwrap_or(self.length - 1)
    }
}

pub struct Voice {
    rate: f64,
    params: [f64; PARAMS],
    targets: [f64; PARAMS],
    smooth: f64,
    singers: Vec<Singer>,
    counter: u64,
    table: Vec<f32>,
    tune: f64,
    now: f64,
    gains: [f32; 2],
    target_gains: [f32; 2],
    gain_step: f32,
    /// El tono de la última nota, y hasta cuándo sonó.
    last: Option<(f64, f64)>,
}

impl Voice {
    pub fn new(rate: f64) -> Self {
        Voice {
            rate, params: [0.0; PARAMS], targets: [0.0; PARAMS], smooth: 1.0 - (-(CHUNK as f64) / (0.01 * rate)).exp(),
            singers: vec![Singer::idle(); VOICES], counter: 0, table: vec![0.0; TABLE], tune: 0.0, now: 0.0,
            gains: [1.0; 2], target_gains: [1.0; 2], gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * rate)).exp()) as f32, last: None,
        }
    }

    fn silent(&self) -> bool {
        self.singers.iter().all(|s| !s.active)
    }

    /// Empieza a sonar: decide si viene de la anterior, y calla a las demás si canta de una en una.
    fn begin(&mut self, i: usize) {
        let mono = self.params[MONO] >= 0.5;
        let start = self.singers[i].start_frame;
        let before = self.last.filter(|(_, until)| mono && start - until < JOIN * self.rate).map(|(pitch, _)| pitch);
        // Enlazada, es la misma voz que sigue: ni las cuerdas ni la boca vuelven a empezar.
        let going = if mono && before.is_some() {
            (0..VOICES).filter(|&k| k != i && self.singers[k].active && self.singers[k].started && self.singers[k].fade.is_none())
                .max_by_key(|&k| self.singers[k].order).map(|k| std::mem::replace(&mut self.singers[k], Singer::idle()))
        } else {
            None
        };
        if mono {
            for s in self.singers.iter_mut().filter(|s| s.active && s.started) {
                s.fade.get_or_insert(1.0);
            }
        }
        let slow = self.params[SLOW].max(0.1);
        let s = &mut self.singers[i];
        s.started = true;
        s.joined = before.is_some();
        s.from = before.map_or(0.0, |pitch| pitch - s.note);
        s.formants = s.shape(s.phoneme().kind == Air);
        if let Some(o) = going {
            *s = Singer {
                envelope: o.envelope, formants: o.formants, voice: o.voice, noise: o.noise, hiss: o.hiss, phases: o.phases, sub: o.sub, vibrato: o.vibrato,
                drift: o.drift, tilt: o.tilt, tracts: o.tracts, high: o.high, nose: o.nose, aspired: o.aspired, shimmer: o.shimmer, low: o.low, even: o.even,
                seed: o.seed, ..s.clone()
            };
        }
        // En una nota corta las consonantes se encogen, para que se oiga la vocal.
        let nucleus = s.nucleus();
        let rest = (s.seconds(0..nucleus) + s.seconds(nucleus + 1..s.length)) * slow;
        s.squeeze = slow * if rest > 0.0 { (CLOSED * s.key_left / self.rate / rest).min(1.0) } else { 1.0 };
    }

    fn render(&mut self, i: usize, l: &mut [f32], r: &mut [f32]) {
        let Voice { rate, params: p, singers, tune, .. } = self;
        let (rate, s) = (*rate, &mut singers[i]);
        let frames = l.len() as f64;
        let dt = frames / rate;

        // Por qué fonema va. La vocal aguanta hasta que solo queda sitio para lo que la cierra.
        let nucleus = s.nucleus();
        let coda = s.seconds(nucleus + 1..s.length) * s.squeeze * rate;
        let over = |s: &Singer| s.spent >= s.phoneme().seconds * s.squeeze * rate;
        while s.at + 1 < s.length && if s.at == nucleus { s.key_left <= coda } else { over(s) } {
            s.at += 1;
            s.spent = 0.0;
        }
        let ended = s.key_left <= 0.0 && s.at + 1 == s.length && (s.at == nucleus || over(s));
        let now = s.phoneme();
        let share = s.spent / (now.seconds * s.squeeze * rate).max(1.0);
        let (mut voice, mut noise) = (now.voice, now.noise * p[CONSONANTS]);
        let mut aspired = 0.0;
        let mut ahead = false;
        match now.kind {
            Air => (noise, aspired, ahead) = (0.0, noise, true),
            // Cerrada casi todo el rato; al final suelta el aire. En la ch, el aire dura más.
            Stop => {
                if share < if now.seconds > 0.1 { 0.35 } else { 0.72 } {
                    noise = 0.0;
                } else {
                    // La boca ya va a lo que sigue, y por ella sale parte del aire.
                    ahead = true;
                    aspired = 0.35 * noise;
                    voice *= 0.5;
                }
            }
            // Unos 26 golpes de lengua por segundo.
            Tap => voice *= if (s.spent / rate / 0.038).fract() < 0.45 { 0.25 } else { 1.0 },
            _ => {}
        }
        let ease = |seconds: f64| 1.0 - (-dt / seconds).exp();
        let shape = s.shape(ahead);
        for (f, to) in s.formants.iter_mut().zip(shape) {
            *f += (to - *f) * ease(MOVE);
        }
        let from = [s.voice, s.noise];
        s.voice += (voice - s.voice) * ease(LEVEL);
        s.noise += (noise - s.noise) * ease(LEVEL * 0.6);
        let blown = s.aspired;
        s.aspired += (aspired - s.aspired) * ease(LEVEL);

        // El tono: viene de la nota anterior o desde abajo, con su vibrato y lo que tiembla una persona.
        let t = s.age / rate;
        let slide = if p[GLIDE] > 0.0 { (t / p[GLIDE]).min(1.0) } else { 1.0 };
        let glide = s.from * (1.0 - slide * slide * (3.0 - 2.0 * slide));
        let scoop = if s.joined { 0.0 } else { -p[SCOOP] * (-t / 0.07).exp() };
        let deep = ((t - p[VIBRATO_DELAY]) / 0.35).clamp(0.0, 1.0);
        s.vibrato = (s.vibrato + p[VIBRATO_RATE] * (1.0 + 0.06 * p[HUMAN] * s.drift[1]) * dt).fract();
        for (d, seconds) in s.drift.iter_mut().zip([0.09, 0.3]) {
            *d += random(&mut s.seed) * (2.0 * dt / seconds).sqrt() - *d * dt / seconds;
        }
        let shake = 0.13 * p[HUMAN] * (s.drift[0] * 0.5 + s.drift[1]);
        s.pitch = s.note + glide + scoop + p[VIBRATO] * deep * (TAU * s.vibrato).sin() + shake;
        let hz = 440.0 * ((s.pitch + *tune - 69.0) / 12.0).exp2();

        // Cantando agudo la boca se abre: el primer formante no se queda por debajo del tono.
        let size = (p[SIZE] / 12.0).exp2();
        // Ni la boca se queda del todo quieta.
        let sway = 1.0 + 0.012 * p[HUMAN] * s.drift[1];
        let [f1, f2, f3, f4] = s.formants.map(|f| f * size * sway);
        let ring = p[RING];
        let f4 = f4 + (f3 * 1.2 - f4) * 0.8 * ring;
        let f1 = f1.max(hz * 1.05);
        let mut centers = [f1, f2, f3, f4, FIFTH * size * (1.0 - 0.1 * ring)];
        // Y los demás, separados: dos juntos se multiplican.
        for k in 1..centers.len() {
            centers[k] = centers[k].max(centers[k - 1] * 1.18);
        }
        let mut even = 1.0;
        for k in 0..centers.len() {
            // Por la nariz, el primero se ensancha; con brillo, los de arriba se estrechan.
            let sharp = if k == 0 { 1.0 + 2.5 * p[NASAL] } else if k == 1 { 1.0 } else { 1.0 - 0.55 * ring };
            for tract in &mut s.tracts {
                tract[k].tune(centers[k], (WIDTHS[k] * size * sharp).max(hz * 0.12), rate);
            }
            even *= s.tracts[0][k].gain(hz, rate);
        }
        for side in 0..2 {
            let mut below = centers[4];
            for (pole, (at, width)) in s.high[side].iter_mut().zip(HIGH) {
                below = (at * size).max(below * 1.12);
                // Las que no caben, fuera: en el tope se juntarían, y dos juntas se multiplican.
                if below > 0.42 * rate {
                    (pole.a, pole.b, pole.c) = (1.0, 0.0, 0.0);
                } else {
                    pole.tune(below, (width * size).max(hz * 0.12), rate);
                }
            }
            s.nose[side].tune(NOSE.0 * size, NOSE.1, rate);
        }
        // Un tono que cae justo en un formante sonaría mucho más que los de al lado.
        let even = (EVEN / even).min(1.0);
        let at = now.at * size.sqrt();
        s.hiss.tune(at, now.wide, rate);
        let peak = s.hiss.gain(at, rate);

        let choir = (p[CHOIR].round() as usize).clamp(1, CHOIR_MAX);
        let wide = choir > 1 && p[SPREAD] > 0.0;
        let level = 1.0 / (choir as f64).sqrt();
        let mut steps = [0.0; CHOIR_MAX];
        let mut sides = [[level; 2]; CHOIR_MAX];
        for k in 0..choir {
            let place = if choir > 1 { 2.0 * k as f64 / (choir - 1) as f64 - 1.0 } else { 0.0 };
            steps[k] = (hz * (place * p[DETUNE] / 1200.0).exp2() / rate).min(0.45);
            if wide {
                sides[k] = [level * (1.0 - place * p[SPREAD]).min(1.0), level * (1.0 + place * p[SPREAD]).min(1.0)];
            }
        }
        // Susurrando, lo que no pone la voz lo pone el aire.
        let air = p[BREATH] + (1.0 - p[VOICING]) * 0.9;
        // Sueltas, además, no se cierran de golpe: pierden agudos.
        let tilt = 1.0 - (-TAU * (p[TONE] * (0.5 + 0.5 * s.velocity) * (3.0 * (p[TENSION] - 0.5)).exp2()).min(rate * 0.4) / rate).exp();
        let toward = if ended { 0.0 } else { 1.0 };
        let rise = 1.0 - (-1.0 / (if ended { p[RELEASE].max(0.005) * 0.25 } else { p[ATTACK].max(0.002) * 0.4 } * rate)).exp();
        let out = LOUD * from_db(p[OUTPUT]) * s.velocity;
        let from_even = std::mem::replace(&mut s.even, even);
        let lips = 1.0 - (-TAU * 70.0 / rate).exp();
        // Qué parte de cada vuelta están abiertas las cuerdas. Más abiertas suenan más flojas: se iguala.
        let open = 0.88 - 0.55 * p[TENSION];
        let press = 0.75 / open.sqrt();
        let nasal = p[NASAL];

        for (n, (l, r)) in l.iter_mut().zip(r).enumerate() {
            let part = (n + 1) as f64 / frames;
            let (voice, noise) = (from[0] + (s.voice - from[0]) * part, from[1] + (s.noise - from[1]) * part);
            let mut source = [0.0; 2];
            let mut first = true;
            for ((x, step), side) in s.phases.iter_mut().zip(steps).zip(sides).take(choir) {
                *x += step;
                if *x >= 1.0 {
                    *x -= 1.0;
                    if first {
                        s.shimmer = 1.0 + 0.06 * p[HUMAN] * random(&mut s.seed);
                    }
                }
                first = false;
                // Lo que cambia el aire en cada vuelta: sube, y al cerrarse cae de golpe. Sin la esquina, que daría armónicos de mentira.
                let u = *x / open;
                let mut pulse = if u < 1.0 { 2.0 * u - 3.0 * u * u } else { 0.0 };
                let d = (*x - open) / step;
                if (0.0..1.0).contains(&d) {
                    pulse -= 0.5 * (1.0 - d) * (1.0 - d);
                } else if d > -1.0 && d < 0.0 {
                    pulse += 0.5 * (1.0 + d) * (1.0 + d);
                }
                let pulse = pulse * press * s.shimmer;
                source[0] += pulse * side[0];
                source[1] += pulse * side[1];
            }
            // Un golpe sí y otro menos: la aspereza de cantar apretando.
            s.sub = (s.sub + steps[0] * 0.5).fract();
            let growl = if s.sub < 0.5 { 1.0 } else { 1.0 - 0.75 * p[GROWL] };
            let white = random(&mut s.seed);
            // El aire sale a golpes, mientras están abiertas.
            let puff = white * air * if s.phases[0] < open { 0.3 } else { 0.1 };
            let blow = white * 0.3 * (blown + (s.aspired - blown) * part);
            s.envelope += (toward - s.envelope) * rise;
            let mut level = s.envelope * out;
            if s.cut_left <= 0.0 {
                s.fade.get_or_insert(1.0);
            }
            s.cut_left -= 1.0;
            if let Some(f) = &mut s.fade {
                *f -= 1.0 / (DECLICK * rate);
                level *= f.max(0.0);
            }
            let hiss = s.hiss.run(white) / peak * noise * 0.5;
            let mut y = [0.0; 2];
            for side in 0..if wide { 2 } else { 1 } {
                s.tilt[side] += (source[side] * p[VOICING] * growl - s.tilt[side]) * tilt;
                let mut x = (s.tilt[side] + puff) * voice + blow;
                let nose = s.nose[side].run(x);
                for pole in s.tracts[side].iter_mut().chain(&mut s.high[side]) {
                    x = pole.run(x);
                }
                x = x * (1.0 - 0.5 * nasal) + nose * 0.6 * nasal;
                // Los labios no sueltan lo más grave.
                s.low[side] += (x - s.low[side]) * lips;
                y[side] = (x - s.low[side]) * (from_even + (even - from_even) * part);
            }
            if !wide {
                y[1] = y[0];
            }
            *l += ((y[0] + hiss) * level * s.gain[0]) as f32;
            *r += ((y[1] + hiss) * level * s.gain[1]) as f32;
        }
        s.age += frames;
        s.spent += frames;
        s.key_left -= frames;
        if (ended && s.envelope < 1e-4) || s.fade.is_some_and(|f| f <= 0.0) {
            s.active = false;
        }
        // Los restos diminutos cuestan mucho más que un cero.
        for pole in s.tracts.iter_mut().flatten().chain(s.high.iter_mut().flatten()).chain(&mut s.nose).chain([&mut s.hiss]) {
            for y in pole.y.iter_mut().filter(|y| y.abs() < 1e-18) {
                *y = 0.0;
            }
        }
    }
}

impl Slides for Singer {
    fn held(&self) -> Option<(u64, f64, f64)> {
        (self.active && self.key_left > 0.0 && self.fade.is_none()).then_some((self.order, self.start_frame, self.note))
    }
    fn shift(&mut self, semitones: f64) {
        self.note += semitones;
    }
}

impl Instrument for Voice {
    fn slide(&mut self, slide: &mut Slide, now: f64) {
        slide.advance(&mut self.singers, now);
    }

    fn set_param(&mut self, param: usize, value: f64) {
        self.targets[param] = value;
        if !is_smooth(param) || self.silent() {
            self.params[param] = value;
        }
    }

    fn set_tune(&mut self, semitones: f64) {
        self.tune = semitones;
    }

    /// Las sílabas, de `SLOT` en `SLOT` números.
    fn table(&mut self, _: usize, frames: usize) -> Option<&mut [f32]> {
        (frames * 2048 == TABLE).then_some(&mut self.table[..])
    }

    fn set_gains(&mut self, left: f32, right: f32) {
        self.target_gains = [left, right];
        if self.silent() {
            self.gains = self.target_gains;
        }
    }

    fn note_on(&mut self, n: &SynthNote) {
        let Some(s) = self.singers.iter_mut().min_by_key(|s| if s.active { s.order + 1 } else { 0 }) else { return };
        let slot = &self.table[(n.say.max(0.0) as usize).min(TABLE / SLOT - 1) * SLOT..][..SLOT];
        let mut word = [0; SLOT];
        let mut length = (slot[0] as usize).min(SLOT - 1);
        for (to, from) in word.iter_mut().zip(&slot[1..=length]) {
            *to = (*from as u8).min(PHONEMES.len() as u8 - 1);
        }
        if length == 0 {
            // Sin sílaba, una a.
            (word[0], length) = (1, 1);
        }
        let mut seed = ((n.note.to_bits() >> 32) as u32 ^ (self.counter as u32 + 1).wrapping_mul(0x9e37_79b9)) | 1;
        let mut phases = [0.0; CHOIR_MAX];
        for p in &mut phases[1..] {
            *p = (random(&mut seed) * 0.5 + 0.5).min(0.999);
        }
        *s = Singer {
            active: true, id: n.id, order: self.counter, start_frame: (n.when * self.rate).round(), key_left: (n.key * self.rate).round(),
            note: n.note, velocity: n.velocity, gain: [1.0 - n.pan, 1.0 + n.pan].map(|g| g.min(1.0)), word, length, phases, seed,
            ..Singer::idle()
        };
        self.counter += 1;
    }

    fn note_off(&mut self, id: f64, when: f64) {
        let now = self.now;
        let off = (when * self.rate).round().max(now);
        for s in self.singers.iter_mut().filter(|s| s.active && s.id == id) {
            s.key_left = s.key_left.min((off - s.start_frame.max(now)).max(0.0));
        }
    }

    fn cut(&mut self, when: f64) {
        let now = self.now;
        let at = (when * self.rate).round().max(now);
        for s in self.singers.iter_mut().filter(|s| s.active && s.start_frame < at) {
            s.cut_left = s.cut_left.min(at - s.start_frame.max(now));
        }
    }

    fn stop_all(&mut self) {
        self.last = None;
        for s in self.singers.iter_mut().filter(|s| s.active) {
            if s.started {
                s.fade.get_or_insert(1.0);
            } else {
                s.active = false;
            }
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) {
        let len = l.len() as f64;
        self.now = frame + len;
        if self.singers.iter().all(|s| !s.active || s.start_frame >= frame + len) {
            return;
        }
        let mut at = frame;
        for (l, r) in l.chunks_mut(CHUNK).zip(r.chunks_mut(CHUNK)) {
            let end = at + l.len() as f64;
            for (i, (now, to)) in self.params.iter_mut().zip(self.targets).enumerate() {
                if is_smooth(i) && *now != to {
                    *now += (to - *now) * self.smooth;
                    if (to - *now).abs() <= to.abs() * 1e-5 + 1e-7 {
                        *now = to;
                    }
                }
            }
            for i in 0..VOICES {
                let s = &self.singers[i];
                if s.active && !s.started && s.start_frame < end {
                    self.begin(i);
                }
                let s = &self.singers[i];
                if !s.active || !s.started {
                    continue;
                }
                let from = (s.start_frame - at).max(0.0) as usize;
                self.render(i, &mut l[from..], &mut r[from..]);
                let s = &self.singers[i];
                if s.fade.is_none() && s.key_left > -(CHUNK as f64) {
                    self.last = Some((s.pitch, end));
                }
            }
            at = end;
        }
        for (out, (gain, target)) in [l, r].into_iter().zip(self.gains.iter_mut().zip(self.target_gains)) {
            apply_gain(out, gain, target, self.gain_step);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48000.0;

    fn voice(changes: &[(usize, f64)]) -> Voice {
        let mut v = Voice::new(SR);
        let base = [(MONO, 1.0), (TONE, 4000.0), (VOICING, 1.0), (CONSONANTS, 1.0), (SLOW, 1.0), (VIBRATO_RATE, 5.5), (ATTACK, 0.02), (RELEASE, 0.08),
            (CHOIR, 1.0), (GLIDE, 0.05), (TENSION, 0.5), (RING, 0.2)];
        for &(i, x) in base.iter().chain(changes) {
            v.set_param(i, x);
        }
        v
    }
    /// Pone esas sílabas en la tabla.
    fn say(v: &mut Voice, words: &[&[u8]]) {
        let table = v.table(0, 8).unwrap();
        for (w, slot) in words.iter().zip(table.chunks_mut(SLOT)) {
            slot[0] = w.len() as f32;
            for (to, from) in slot[1..].iter_mut().zip(*w) {
                *to = *from as f32;
            }
        }
    }
    fn sing(note: f64, when: f64, key: f64, word: f64) -> SynthNote {
        SynthNote { id: note, when, key, note, velocity: 1.0, pan: 0.0, say: word }
    }
    fn render(v: &mut Voice, seconds: f64) -> [Vec<f32>; 2] {
        let n = (seconds * SR) as usize / 128 * 128;
        let [mut l, mut r] = [vec![0.0; n], vec![0.0; n]];
        for (i, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            v.process(l, r, (i * 128) as f64);
        }
        [l, r]
    }
    /// Lo que hay de esa frecuencia.
    fn level(x: &[f32], hz: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in x.iter().enumerate() {
            let window = 0.5 - 0.5 * (TAU * i as f64 / x.len() as f64).cos();
            let (s, c) = (TAU * hz * i as f64 / SR).sin_cos();
            re += *v as f64 * window * c;
            im += *v as f64 * window * s;
        }
        (re * re + im * im).sqrt() * 4.0 / x.len() as f64
    }
    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }
    fn part(x: &[f32], from: f64, to: f64) -> &[f32] {
        &x[(from * SR) as usize..(to * SR) as usize]
    }
    /// Lo que hay en una banda, por los armónicos de 110 Hz que caen en ella.
    fn band(x: &[f32], from: f64, to: f64) -> f64 {
        (1..80).map(|k| k as f64 * 110.0).filter(|hz| (from..to).contains(hz)).map(|hz| level(x, hz).powi(2)).sum::<f64>().sqrt()
    }
    /// Un La2 sostenido con esa vocal.
    fn held(p: u8) -> Vec<f32> {
        let mut v = voice(&[]);
        say(&mut v, &[&[p]]);
        v.note_on(&sing(45.0, 0.0, 10.0, 0.0));
        let [l, _] = render(&mut v, 0.7);
        l[14400..].to_vec()
    }

    #[test]
    fn canta_afinada_y_cada_vocal_tiene_sus_formantes() {
        let [a, e, i, o, u] = [1, 2, 3, 4, 5].map(held);
        for x in [&a, &e, &i, &o, &u] {
            // Nada entre sus armónicos.
            assert!(level(x, 110.0) > 20.0 * level(x, 165.0));
        }
        // La a tiene el primer formante alto; la i, muy separados; la u, los dos abajo.
        assert!(band(&a, 600.0, 1000.0) > 2.0 * band(&i, 600.0, 1000.0));
        assert!(band(&i, 2000.0, 2700.0) > 3.0 * band(&u, 2000.0, 2700.0));
        assert!(band(&u, 500.0, 900.0) > 2.0 * band(&i, 500.0, 900.0));
    }

    #[test]
    fn las_vocales_suenan_parecido_de_fuertes() {
        let levels = [1, 2, 3, 4, 5, 29, 30, 31].map(|p| rms(&held(p)));
        let (low, high) = levels.iter().fold((f64::MAX, 0f64), |(a, b), &x| (a.min(x), b.max(x)));
        assert!(high / low < 2.5, "{levels:?}");
    }

    #[test]
    fn la_consonante_va_antes_y_la_que_cierra_al_final() {
        let mut v = voice(&[]);
        // «sas»
        say(&mut v, &[&[23, 1, 23]]);
        v.note_on(&sing(45.0, 0.0, 0.5, 0.0));
        let [l, _] = render(&mut v, 0.9);
        // Lo que cambia de una muestra a otra: el siseo es casi todo eso.
        let high = |from, to| {
            let x = part(&l, from, to);
            x.windows(2).map(|w| (w[1] - w[0]).abs() as f64).sum::<f64>() / x.iter().map(|v| v.abs() as f64).sum::<f64>()
        };
        assert!(high(0.03, 0.08) > 3.0 * high(0.2, 0.35));
        assert!(high(0.42, 0.48) > 3.0 * high(0.2, 0.35));
        assert!(rms(&l[(0.85 * SR) as usize..]) < 1e-4);
    }

    #[test]
    fn dos_notas_enlazadas_son_la_misma_voz() {
        let mut v = voice(&[]);
        say(&mut v, &[&[1]]);
        v.note_on(&sing(45.0, 0.0, 0.4, 0.0));
        v.note_on(&sing(47.0, 0.4, 0.4, 0.0));
        let [l, _] = render(&mut v, 0.8);
        // Entre las dos no hay ni un bache ni un chasquido.
        assert!(rms(part(&l, 0.395, 0.415)) > 0.7 * rms(part(&l, 0.2, 0.35)));
        let jump = |x: &[f32]| x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        assert!(jump(part(&l, 0.39, 0.42)) < 1.3 * jump(part(&l, 0.2, 0.35)));
    }

    #[test]
    fn la_tension_la_nariz_y_el_brillo_cambian_el_timbre() {
        let sung = |changes: &[(usize, f64)]| {
            let mut v = voice(changes);
            say(&mut v, &[&[1]]);
            v.note_on(&sing(45.0, 0.0, 10.0, 0.0));
            let [l, _] = render(&mut v, 0.7);
            l[14400..].to_vec()
        };
        // Lo de una banda, sobre el conjunto.
        let share = |x: &[f32], from, to| band(x, from, to) / rms(x);
        let (loose, tight) = (sung(&[(TENSION, 0.0)]), sung(&[(TENSION, 1.0)]));
        assert!(share(&tight, 2000.0, 4000.0) > 1.4 * share(&loose, 2000.0, 4000.0));
        assert!(share(&loose, 100.0, 200.0) > 1.2 * share(&tight, 100.0, 200.0));
        assert!(share(&sung(&[(RING, 1.0)]), 2400.0, 3600.0) > 1.4 * share(&sung(&[(RING, 0.0)]), 2400.0, 3600.0));
        assert!(share(&sung(&[(NASAL, 1.0)]), 600.0, 850.0) < 0.8 * share(&sung(&[(NASAL, 0.0)]), 600.0, 850.0));
    }

    #[test]
    fn una_p_calla_y_estalla() {
        let mut v = voice(&[]);
        say(&mut v, &[&[1], &[15, 1]]);
        v.note_on(&sing(45.0, 0.0, 10.0, 1.0));
        let [l, _] = render(&mut v, 0.4);
        assert!(rms(part(&l, 0.01, 0.045)) < 0.05 * rms(part(&l, 0.2, 0.3)));
    }

    #[test]
    fn en_una_nota_corta_la_vocal_se_oye() {
        let mut v = voice(&[]);
        // «tres» en 0,12 s: sin encogerlas, sus consonantes ya duran más.
        say(&mut v, &[&[16, 12, 2, 23]]);
        v.note_on(&sing(57.0, 0.0, 0.12, 0.0));
        let [l, _] = render(&mut v, 0.3);
        let best = l.chunks(960).map(|c| level(c, 220.0)).fold(0.0, f64::max);
        assert!(best > 0.02 * LOUD * 5.0, "{best}");
    }

    #[test]
    fn enlaza_las_notas_seguidas_y_no_las_separadas() {
        let arrived = |gap: f64| {
            let mut v = voice(&[(GLIDE, 0.2)]);
            v.note_on(&sing(45.0, 0.0, 0.5, 0.0));
            v.note_on(&sing(57.0, 0.5 + gap, 0.5, 0.0));
            let [l, _] = render(&mut v, 1.4);
            // Recién empezada la segunda, si aún viene de abajo no hay 220 Hz.
            let x = part(&l, 0.53 + gap, 0.58 + gap);
            level(x, 220.0) / rms(x)
        };
        assert!(arrived(0.3) > 2.0 * arrived(0.0), "{} {}", arrived(0.3), arrived(0.0));
    }

    #[test]
    fn el_coro_se_abre_a_los_lados_y_el_susurro_no_tiene_tono() {
        let mut v = voice(&[(CHOIR, 5.0), (DETUNE, 15.0), (SPREAD, 1.0)]);
        v.note_on(&sing(57.0, 0.0, 10.0, 0.0));
        let [l, r] = render(&mut v, 0.5);
        assert!(l.iter().zip(&r).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max) > 0.001);
        let mut v = voice(&[(VOICING, 0.0)]);
        v.note_on(&sing(57.0, 0.0, 10.0, 0.0));
        let [w, _] = render(&mut v, 0.7);
        let x = &w[14400..];
        assert!(rms(x) > 1e-4);
        assert!(level(x, 220.0) < 0.1 * rms(x) + 4.0 * level(x, 275.0));
    }

    #[test]
    fn se_calla_del_todo_y_nunca_se_dispara() {
        for size in [-12.0, 0.0, 12.0] {
            let mut v = voice(&[(SIZE, size), (BREATH, 0.5), (GROWL, 1.0), (HUMAN, 1.0), (VIBRATO, 1.0), (CHOIR, 7.0), (SPREAD, 1.0),
                (DETUNE, 50.0), (MONO, 0.0)]);
            let words: Vec<[u8; 3]> = (0..32).map(|p| [p, 1, p]).collect();
            say(&mut v, &words.iter().map(|w| &w[..]).collect::<Vec<_>>());
            for i in 0..8 {
                v.note_on(&sing(24.0 + i as f64 * 10.0, i as f64 * 0.1, 0.25, i as f64 * 4.0));
            }
            let [l, r] = render(&mut v, 3.0);
            let peak = l.iter().chain(&r).fold(0f32, |m, x| m.max(x.abs()));
            assert!(peak.is_finite() && peak < 0.8, "{peak}");
            assert!(l[(2.8 * SR) as usize..].iter().all(|x| *x == 0.0));
            assert!(v.silent());
        }
    }

    #[test]
    fn cortar_y_soltar_no_chasquean() {
        for cut in [true, false] {
            let mut v = voice(&[]);
            v.note_on(&sing(45.0, 0.0, f64::INFINITY, 0.0));
            let [first, _] = render(&mut v, 0.3);
            if cut { v.cut(0.3) } else { v.note_off(45.0, 0.3) }
            let mut l = first.clone();
            let mut at = first.len();
            while at < (0.9 * SR) as usize {
                let [mut x, mut y] = [[0.0; 128]; 2];
                v.process(&mut x, &mut y, at as f64);
                l.extend(x);
                at += 128;
            }
            let jump = |x: &[f32]| x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
            assert!(jump(&l[first.len()..]) <= jump(&first) * 1.1);
            assert_eq!(*l.last().unwrap(), 0.0);
        }
    }
}
