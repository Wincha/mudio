//! Sampler polifónico. `process`, `note_on` y `note_off` no asignan memoria.
//! Partió de `src/core/sampler.ts`, que queda congelado como referencia del banco.

use crate::resample::{cubic, Reader};
use crate::slide::{Slide, Slides};
use crate::shape::{curve, Motion, Shape, CHUNK as SHAPED, TAIL};
use crate::math::exp2;

/// Voces extra donde terminan de apagarse las robadas, fuera de la polifonía.
const FADING_VOICES: usize = 32;
/// Muestras que se copian de una vez al cambiar de sample. Es lo que cabe de sobra en un bloque de audio.
pub const CHUNK: usize = 65536;
/// Rampa de entrada mínima, en segundos, cuando el sonido empieza a mitad de onda.
const DECLICK_IN: f64 = 0.001;
/// Muestras que una envolvente con tensión va en línea recta.
const BEND: f64 = 32.0;
/// Constante de tiempo, en segundos, con que volumen y panorama siguen al mando.
pub(crate) const GAIN_SMOOTH: f64 = 0.01;

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    Delay,
    Attack,
    Hold,
    Decay,
    Sustain,
    Release,
}

/// Tiempos en segundos. La envolvente es delay → attack → hold → decay → sustain → release.
pub struct Note {
    /// Identifica la nota para `note_off`.
    pub id: f64,
    pub when: f64,
    pub duration: f64,
    /// Lo que dura la tecla. A diferencia de `duration`, solo cuenta mientras la nota esté en `gated`.
    pub key: f64,
    /// Con envolvente: al acabar la tecla se suelta. Sin ella, el sample suena entero.
    pub gated: bool,
    pub note: f64,
    pub root: f64,
    pub velocity: f64,
    /// De -1 a 1. Como el del canal, solo baja el lado contrario.
    pub pan: f64,
    pub start: f64,
    pub end: f64,
    pub delay: f64,
    pub attack: f64,
    pub hold: f64,
    pub decay: f64,
    pub sustain: f64,
    pub release: f64,
    /// Fundido mínimo en curva S, en segundos, al soltar, robar, parar o llegar a un fin recortado.
    pub declick: f64,
    /// Rampa mínima de entrada, en segundos, también al principio del sample.
    pub declick_in: f64,
    /// El fundido de un fin recortado empieza en él y sigue leyendo el sample, en vez de acabar ahí.
    pub bleed: bool,
}

/// Lo que se puede cambiar mientras una nota suena. Tiempos en segundos.
pub struct Params {
    pub gated: bool,
    pub root: f64,
    pub end: f64,
    pub delay: f64,
    pub attack: f64,
    pub hold: f64,
    pub decay: f64,
    pub sustain: f64,
    pub release: f64,
}

/// Duraciones en frames de salida.
#[derive(Clone)]
struct Voice {
    active: bool,
    /// Robada o parada: se está apagando y no cuenta en la polifonía.
    fading: bool,
    /// Cuál de los dos samples lee.
    bank: usize,
    id: f64,
    order: u64,
    /// Menos infinito cuando la voz ya ha empezado a sonar.
    start_frame: f64,
    pos: f64,
    end_pos: f64,
    trimmed: bool,
    note: f64,
    rate: f64,
    /// Izquierda y derecha.
    gain: [f32; 2],
    gate_left: f64,
    /// Como `gate_left`, pero solo cuenta con `gated`. Baja siempre, para saber si ya ha pasado.
    key_left: f64,
    gated: bool,
    stage: Stage,
    stage_left: f64,
    stage_len: f64,
    level: f64,
    inc: f64,
    /// Entre qué niveles va el tramo, y su tensión.
    from: f64,
    to: f64,
    bend: f64,
    /// Las del ataque, la caída y el final.
    tension: [f64; 3],
    /// Fundido en curva S: `level` baja de 1 a 0 y el nivel real sale de `amp`.
    smooth: bool,
    peak: f64,
    min_attack: f64,
    attack: f64,
    hold: f64,
    decay: f64,
    sustain: f64,
    release: f64,
    declick: f64,
    bleed: bool,
    /// Lo que se deja sonar el filtro al acabarse el sample, y si ya está en ello.
    tail: f64,
    ring: bool,
    lap: Lap,
    fades: Fades,
}

/// Los fundidos de un clip de audio, que no son los de la nota: van por lo que dura el clip. En frames.
#[derive(Clone, Copy, Default)]
struct Fades {
    on: bool,
    /// Por dónde va, y lo que dura entero.
    at: f64,
    whole: f64,
    fade_in: f64,
    fade_out: f64,
}

impl Fades {
    /// En curva S: dos clips que se cruzan suman siempre lo mismo.
    fn next(&mut self) -> f32 {
        let side = |left: f64, length: f64| if length > 0.0 { smoothstep((left / length).clamp(0.0, 1.0) as f32) } else { 1.0 };
        let gain = side(self.at, self.fade_in) * side(self.whole - self.at, self.fade_out);
        self.at += 1.0;
        gain
    }
}

/// Bucle que se repite mientras dure la tecla. En segundos del sample; el fundido, en parte de lo que mide.
#[derive(Clone, Copy, Default)]
pub struct Loop {
    /// Cero, ninguno; uno, hacia delante; dos, ida y vuelta.
    pub mode: usize,
    pub start: f64,
    pub end: f64,
    /// Lo que se mezcla el final con lo que hay antes del inicio. En ida y vuelta no hace falta.
    pub fade: f64,
}

/// El de una voz, en frames de su sample.
#[derive(Clone, Copy, Default)]
struct Lap {
    on: bool,
    ping_pong: bool,
    start: f64,
    end: f64,
    fade: f64,
    back: bool,
    /// Ya ha dado alguna vuelta.
    wrapped: bool,
}

/// Lo que se puede leer seguido dentro de un bucle.
struct Turn {
    left: f64,
    rate: f64,
    /// Está en la juntura: hay que mezclar el final con el principio.
    seam: bool,
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, fading: false, bank: 0, id: 0.0, order: 0, start_frame: 0.0, pos: 0.0,
            end_pos: 0.0, trimmed: false, note: 60.0, rate: 1.0, gain: [1.0; 2], gate_left: 0.0, key_left: 0.0, gated: true,
            stage: Stage::Delay, stage_left: 0.0, stage_len: 0.0, level: 0.0, inc: 0.0, from: 0.0, to: 0.0, bend: 0.0,
            tension: [0.0; 3], smooth: false, peak: 1.0,
            min_attack: 0.0, attack: 0.0, hold: 0.0, decay: 0.0, sustain: 1.0, release: 0.0, declick: 0.0, bleed: false, tail: 0.0,
            ring: false, lap: Lap::default(), fades: Fades::default(),
        }
    }

    /// Entra en el tramo, o en el siguiente que no dure cero.
    fn enter(&mut self, stage: Stage, duration: f64) {
        let (from, to) = match stage {
            Stage::Delay => (0.0, 0.0),
            Stage::Attack => (0.0, 1.0),
            Stage::Hold => (1.0, 1.0),
            Stage::Decay => (1.0, self.sustain),
            Stage::Sustain => (self.sustain, self.sustain),
            Stage::Release => return self.fade(duration),
        };
        self.stage = stage;
        self.level = from;
        (self.from, self.to, self.bend) = (from, to, self.tension_of(stage));
        self.stage_left = duration;
        self.stage_len = duration;
        if duration == 0.0 {
            return self.next_stage();
        }
        self.inc = (to - from) / duration;
    }

    fn tension_of(&self, stage: Stage) -> f64 {
        match stage {
            Stage::Attack => self.tension[0],
            Stage::Decay => self.tension[1],
            Stage::Release => self.tension[2],
            _ => 0.0,
        }
    }

    /// En un tramo con tensión, apunta al próximo punto de la curva y dice a cuántos frames está.
    fn aim(&mut self) -> f64 {
        if self.bend == 0.0 || self.smooth || self.stage_left <= 0.0 {
            return f64::INFINITY;
        }
        let frames = self.stage_left.min(BEND);
        let done = 1.0 - (self.stage_left - frames) / self.stage_len;
        self.inc = (self.from + (self.to - self.from) * curve(done, self.bend) - self.level) / frames;
        frames
    }

    fn next_stage(&mut self) {
        match self.stage {
            Stage::Delay => self.enter(Stage::Attack, self.attack),
            Stage::Attack => self.enter(Stage::Hold, self.hold),
            Stage::Hold => self.enter(Stage::Decay, self.decay),
            Stage::Decay => self.enter(Stage::Sustain, f64::INFINITY),
            // Acaba de deslizarse hasta un sustain nuevo.
            Stage::Sustain => self.enter(Stage::Sustain, f64::INFINITY),
            Stage::Release => self.active = false,
        }
    }

    /// Baja desde el nivel actual hasta cero. Si ya iba a terminar antes, no cambia nada.
    fn fade(&mut self, frames: f64) {
        if self.stage == Stage::Release && self.stage_left <= frames {
            return;
        }
        self.stage = Stage::Release;
        if frames > 0.0 && self.level > 0.0 {
            self.stage_left = frames;
            self.stage_len = frames;
            (self.from, self.to, self.bend) = (self.level, 0.0, self.tension[2]);
            self.inc = -self.level / frames;
        } else {
            self.active = false;
        }
    }

    /// Igual que `fade`, pero en curva S. Para fundidos cortos: una recta tan breve se oye como un clic.
    fn fade_smooth(&mut self, frames: f64) {
        if self.stage == Stage::Release && self.stage_left <= frames {
            return;
        }
        self.peak = self.amp();
        self.level = 1.0;
        self.smooth = true;
        if self.peak > 0.0 {
            self.stage = Stage::Release;
            self.stage_left = frames;
            self.inc = -1.0 / frames;
        } else {
            self.active = false;
        }
    }

    fn amp(&self) -> f64 {
        if self.smooth { self.peak * smoothstep(self.level as f32) as f64 } else { self.level }
    }

    /// Cambia los parámetros de una nota viva sin saltos de nivel: el tramo en curso conserva
    /// la proporción que le quedaba y va desde el nivel actual hasta su nuevo destino.
    fn set_params(&mut self, p: &Params, tension: [f64; 3], rate: f64, end_pos: f64, trimmed: bool, out: f64) {
        self.gated = p.gated;
        let frames = |seconds: f64| (seconds * out).round();
        self.rate = rate;
        // Si el fin queda por detrás de la posición, se deja sitio para el fundido.
        let room = self.pos + self.declick * rate;
        let late = trimmed && end_pos < room;
        self.end_pos = if late { room.min(self.end_pos) } else { end_pos };
        self.trimmed = trimmed;

        let old = (self.attack, self.hold, self.decay, self.sustain);
        self.attack = frames(p.attack).max(self.min_attack);
        self.hold = frames(p.hold);
        self.decay = frames(p.decay);
        self.sustain = p.sustain;
        self.release = frames(p.release);
        self.tension = tension;

        if self.start_frame != f64::NEG_INFINITY {
            return self.enter(Stage::Delay, frames(p.delay));
        }
        let (length, target, changed) = match self.stage {
            Stage::Attack => (self.attack, 1.0, self.attack != old.0),
            Stage::Hold => (self.hold, 1.0, self.hold != old.1),
            Stage::Decay => (self.decay, self.sustain, (self.decay, self.sustain) != (old.2, old.3)),
            Stage::Sustain => (0.0, self.sustain, self.sustain != old.3),
            Stage::Delay | Stage::Release => return,
        };
        let bend = self.tension_of(self.stage);
        if changed || bend != self.bend {
            let left = (self.stage_left / self.stage_len * length).round();
            let left = if left.is_finite() { left } else { 0.0 };
            self.stage_left = left.max(self.declick).max(1.0);
            self.stage_len = length.max(self.stage_left);
            self.inc = (target - self.level) / self.stage_left;
            // La curva que pasa por donde va ahora.
            let done = curve(1.0 - self.stage_left / self.stage_len, bend);
            self.from = if done < 0.999 { (self.level - target * done) / (1.0 - done) } else { self.level };
            (self.to, self.bend) = (target, bend);
        }
    }

    fn set_loop(&mut self, l: &Loop, sample_rate: f64) {
        let start = (l.start * sample_rate).round().max(0.0);
        let end = (l.end * sample_rate).round().min(self.end_pos);
        let Lap { back, wrapped, .. } = self.lap;
        // A la que ya ha pasado de largo o ha salido no se la trae de vuelta.
        let left = !self.lap.on && self.let_go();
        let on = l.mode != 0 && !left && end - start >= 2.0 && (wrapped || self.pos < end);
        let ping_pong = l.mode == 2;
        let fade = if ping_pong { 0.0 } else { (l.fade * (end - start)).round() };
        self.lap = Lap { on, ping_pong, start, end, fade, back: back && on && ping_pong, wrapped };
    }

    /// Se ha soltado la tecla, y no hay envolvente que la apague.
    fn let_go(&self) -> bool {
        !self.gated && self.key_left <= 0.0
    }

    /// Vuelve al principio del bucle si hace falta, y dice cuánto se puede seguir. Nada si no está en uno, o ya sale de él.
    fn turn(&mut self) -> Option<Turn> {
        let Lap { on, ping_pong, start, end, fade, back, wrapped } = self.lap;
        if !on {
            return None;
        }
        // Sin envolvente, al soltar la tecla sigue hasta el final del sample. Si está mezclando o de vuelta, cuando acabe.
        let leaving = self.let_go();
        if leaving && !back && (fade == 0.0 || self.pos < end - fade) {
            self.lap.on = false;
            return None;
        }
        let rate = self.rate;
        if ping_pong {
            // Da la vuelta sobre la última muestra, y después sobre la primera.
            let span = end - 1.0 - start;
            if back || self.pos >= end - 1.0 {
                let at = self.pos - start;
                let at = (if back { 2.0 * span - at } else { at }).rem_euclid(2.0 * span);
                self.lap.back = at >= span;
                self.lap.wrapped = true;
                self.pos = start + if self.lap.back { 2.0 * span - at } else { at };
                if leaving && !self.lap.back {
                    self.lap.on = false;
                    return None;
                }
            }
            let (left, rate) = if self.lap.back { (self.pos - start, -rate) } else { (end - 1.0 - self.pos, rate) };
            return Some(Turn { left: (left / rate.abs()).ceil(), rate, seam: false });
        }
        if self.pos >= end {
            self.pos = start + (self.pos - start).rem_euclid(end - start);
            self.lap.wrapped = true;
            if leaving {
                self.lap.on = false;
                return None;
            }
        }
        // La interpolación mira unas muestras atrás y otras adelante: en los bordes son las del otro lado.
        let (back, ahead) = Reader::new(rate).reach();
        let (from, to) = if fade > 0.0 {
            (f64::NEG_INFINITY, end - fade)
        } else {
            (if wrapped || self.lap.wrapped { start + back as f64 } else { f64::NEG_INFINITY }, end - ahead as f64)
        };
        let seam = self.pos < from || self.pos >= to;
        // En un bucle más corto que lo que mira, todo él es juntura.
        let until = if self.pos < from { from.min(end) } else if seam { end } else { to };
        Some(Turn { left: ((until - self.pos) / rate).ceil(), rate, seam })
    }

    /// Lo que falta para soltarla.
    fn held(&self) -> f64 {
        if self.gated { self.gate_left.min(self.key_left) } else { self.gate_left }
    }

    /// Empieza a apagarse.
    fn release(&mut self) {
        if self.release < self.declick {
            self.fade_smooth(self.declick);
        } else {
            self.fade(self.release);
        }
    }

    /// Apaga la voz cuanto antes sin que se oiga un clic.
    fn kill(&mut self) {
        let started = self.start_frame == f64::NEG_INFINITY;
        if started && self.declick > 0.0 {
            self.fading = true;
            self.fade_smooth(self.declick);
        } else {
            self.active = false;
        }
    }
}

/// Hasta dónde se lee el sample: sangrando, lo que dura el fundido más allá del fin, si queda sample.
fn bled(end: f64, length: f64, bleed: bool, fade: f64) -> f64 {
    if bleed { (end + fade).min(length) } else { end }
}

/// PCM de un sample: canales seguidos, no entrelazados.
#[derive(Default)]
struct Bank {
    data: Vec<f32>,
    frames: usize,
    sample_rate: f64,
}

pub struct Sampler {
    out_rate: f64,
    /// Ganancia actual y de destino, izquierda y derecha.
    gains: [f32; 2],
    target_gains: [f32; 2],
    gain_step: f32,
    max_voices: usize,
    polyphony: usize,
    voices: Vec<Voice>,
    /// El sample de las notas nuevas y, al cambiarlo, el anterior, que acaban de leer las que ya sonaban.
    banks: [Bank; 2],
    current: usize,
    chunk: Vec<f32>,
    filling: bool,
    counter: u64,
    /// Primer frame del próximo bloque.
    now: f64,
    /// Los fundidos de la próxima nota, si es un clip que los tiene.
    next_fades: Fades,
    looping: Loop,
    tension: [f64; 3],
    shape: Shape,
    /// Por dónde va cada voz. Se reserva la primera vez que hace falta: casi ningún canal lo usa.
    motions: Vec<Motion>,
    /// Las voces que suenan en el bloque.
    sounding: Vec<u16>,
}

impl Sampler {
    pub fn new(out_rate: f64, max_voices: usize) -> Self {
        Sampler {
            out_rate,
            gains: [1.0; 2],
            target_gains: [1.0; 2],
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * out_rate)).exp()) as f32,
            max_voices,
            polyphony: max_voices,
            voices: vec![Voice::idle(); max_voices + FADING_VOICES],
            banks: Default::default(),
            current: 0,
            chunk: Vec::new(),
            filling: false,
            counter: 0,
            now: 0.0,
            next_fades: Fades::default(),
            looping: Loop::default(),
            tension: [0.0; 3],
            shape: Shape::new(out_rate),
            motions: Vec::new(),
            sounding: Vec::new(),
        }
    }

    /// Corta en seco todas las voces: el PCM que leían desaparece.
    pub fn alloc_sample(&mut self, frames: usize, channels: usize, sample_rate: f64) -> &mut [f32] {
        self.voices.iter_mut().for_each(|v| v.active = false);
        self.banks = [Bank { data: vec![0.0; frames * channels], frames, sample_rate }, Bank::default()];
        self.current = 0;
        &mut self.banks[0].data
    }

    /// Empieza a cambiar de sample sin callar lo que suena. Los canales llegan seguidos, en trozos.
    /// Devuelve `false` si todavía suena algo del sample de antes del actual: lo apaga, y hay que volver a probar.
    pub fn begin_sample(&mut self, frames: usize, channels: usize, sample_rate: f64) -> bool {
        let next = 1 - self.current;
        let mut busy = false;
        for v in self.voices.iter_mut().filter(|v| v.active && v.bank == next) {
            if !v.fading {
                v.kill();
            }
            busy |= v.active;
        }
        if busy {
            return false;
        }
        self.banks[next] = Bank { data: Vec::with_capacity(frames * channels), frames, sample_rate };
        self.chunk.resize(CHUNK, 0.0);
        self.filling = true;
        true
    }

    /// Donde se escribe cada trozo, de `CHUNK` muestras como mucho.
    pub fn chunk(&mut self) -> &mut [f32] {
        &mut self.chunk
    }

    /// Añade al sample nuevo las primeras `count` muestras de `chunk`.
    pub fn push_chunk(&mut self, count: usize) {
        self.banks[1 - self.current].data.extend_from_slice(&self.chunk[..count]);
    }

    /// El sample nuevo está entero: las próximas notas son suyas.
    pub fn commit_sample(&mut self) {
        self.current = 1 - self.current;
        self.filling = false;
    }

    /// Voces que cuentan en la polifonía: las que se apagan tras un robo o un stop, no.
    pub fn active_voices(&self) -> usize {
        self.voices.iter().filter(|v| v.active && !v.fading).count()
    }

    /// Voces que pueden sonar a la vez. Cero, todas.
    pub fn set_polyphony(&mut self, voices: usize) {
        self.polyphony = if voices == 0 { self.max_voices } else { voices.min(self.max_voices) };
        self.limit(self.polyphony);
    }

    /// Apaga las más antiguas hasta que queden esas voces.
    fn limit(&mut self, voices: usize) {
        for _ in voices..self.active_voices() {
            if let Some(oldest) = self.voices.iter_mut().filter(|v| v.active && !v.fading).min_by_key(|v| v.order) {
                oldest.kill();
            }
        }
    }

    /// Volumen de cada lado de la salida. Cambia poco a poco, salvo que no suene nada.
    pub fn set_gains(&mut self, left: f32, right: f32) {
        self.target_gains = [left, right];
        if self.voices.iter().all(|v| !v.active) {
            self.gains = self.target_gains;
        }
    }

    /// El bucle de las notas nuevas y de las que suenan.
    pub fn set_loop(&mut self, to: Loop) {
        self.looping = to;
        for v in self.voices.iter_mut().filter(|v| v.active && !v.fading) {
            v.set_loop(&to, self.banks[v.bank].sample_rate);
        }
    }

    /// Cuánto se curvan el ataque, la caída y el final, de -1 a 1: en positivo, primero deprisa. Lo que suena lo nota con `set_params`.
    pub fn set_tension(&mut self, tension: [f64; 3]) {
        self.tension = tension;
    }

    /// Un mando del filtro, las envolventes o los LFO. Ver `shape.rs`.
    pub fn set_shape(&mut self, param: usize, value: f64) {
        let silent = self.voices.iter().all(|v| !v.active);
        self.shape.set(param, value, silent);
        if self.motions.is_empty() && self.shape.used() {
            self.motions = vec![Motion::new(); self.voices.len()];
            self.sounding = Vec::with_capacity(self.voices.len());
        }
    }

    /// Lo que dura un paso, para los LFO que van al compás.
    pub fn set_tempo(&mut self, step_seconds: f64) {
        self.shape.set_tempo(step_seconds);
    }

    /// Apaga las notas que suenan y descarta las que no han empezado.
    pub fn stop_all(&mut self) {
        self.voices.iter_mut().filter(|v| v.active).for_each(Voice::kill);
    }

    /// Suelta las teclas con ese `id` en el instante `when`, o en el próximo bloque si ya ha pasado.
    /// Las programadas para después se descartan. Sin envolvente, la nota sigue hasta el final.
    pub fn note_off(&mut self, id: f64, when: f64) {
        let now = self.now;
        let off = (when * self.out_rate).round().max(now);
        for v in self.voices.iter_mut().filter(|v| v.active && !v.fading && v.id == id) {
            if v.start_frame <= off {
                v.key_left = v.key_left.min(off - v.start_frame.max(now));
            } else if v.gated {
                v.active = false;
            } else {
                v.key_left = 0.0;
            }
        }
    }

    /// Apaga, con el fundido mínimo, lo que suene en el instante `when`. Lo que empiece justo entonces, no.
    pub fn cut(&mut self, when: f64) {
        let now = self.now;
        let at = (when * self.out_rate).round().max(now);
        for v in self.voices.iter_mut().filter(|v| v.active && !v.fading && v.start_frame < at) {
            if v.stage == Stage::Release {
                // Ya no mira `gate_left`: se corta al empezar el bloque, como mucho 3 ms antes.
                v.kill();
            } else {
                v.release = 0.0;
                v.gate_left = v.gate_left.min(at - v.start_frame.max(now));
            }
        }
    }

    /// Aplica los parámetros a las notas vivas. Las que ya se están soltando solo cambian de tono y de fin.
    pub fn set_params(&mut self, p: &Params) {
        let out = self.out_rate;
        for v in self.voices.iter_mut().filter(|v| v.active && !v.fading) {
            let Bank { frames, sample_rate, .. } = self.banks[v.bank];
            let frames = frames as f64;
            let end = (p.end * sample_rate).round().min(frames);
            let rate = playback_rate(v.note, p.root, sample_rate, out);
            let end_pos = bled(end, frames, v.bleed, v.declick * rate);
            v.set_params(p, self.tension, rate, end_pos, end < frames, out);
            v.set_loop(&self.looping, sample_rate);
        }
    }

    /// Los fundidos de la próxima nota, en segundos.
    pub fn clip_fade(&mut self, into: f64, whole: f64, fade_in: f64, fade_out: f64) {
        let [at, whole, fade_in, fade_out] = [into, whole, fade_in, fade_out].map(|s| s * self.out_rate);
        self.next_fades = Fades { on: true, at, whole, fade_in, fade_out };
    }

    pub fn note_on(&mut self, n: &Note) {
        self.limit(self.polyphony - 1);
        // Hueco libre o, con la reserva llena, la voz que lleva más tiempo apagándose.
        let slot = self
            .voices
            .iter_mut()
            .enumerate()
            .filter(|(_, v)| !v.active || v.fading)
            .min_by_key(|(_, v)| if v.active { v.order + 1 } else { 0 });
        let fades = std::mem::take(&mut self.next_fades);
        let Some((index, v)) = slot else { return };
        if let Some(motion) = self.motions.get_mut(index) {
            *motion = Motion::new();
        }

        let out = self.out_rate;
        let frames = |seconds: f64| (seconds * out).round();
        let Bank { frames: length, sample_rate, .. } = self.banks[self.current];
        let length = length as f64;
        let end = (n.end * sample_rate).round().min(length);
        let declick = frames(n.declick);
        let rate = playback_rate(n.note, n.root, sample_rate, out);
        let pos = (n.start * sample_rate).round().max(0.0);
        let mid_wave = pos > 0.0 || n.delay > 0.0;
        let min_attack = frames(if declick > 0.0 && mid_wave { n.declick_in.max(DECLICK_IN) } else { n.declick_in });
        *v = Voice {
            active: true,
            bank: self.current,
            id: n.id,
            order: self.counter,
            start_frame: frames(n.when),
            pos,
            end_pos: bled(end, length, n.bleed, declick * rate),
            trimmed: end < length,
            note: n.note,
            rate,
            gain: [n.velocity * (1.0 - n.pan).min(1.0), n.velocity * (1.0 + n.pan).min(1.0)].map(|g| g as f32),
            gate_left: frames(n.duration),
            key_left: frames(n.key),
            gated: n.gated,
            min_attack,
            attack: frames(n.attack).max(min_attack),
            hold: frames(n.hold),
            decay: frames(n.decay),
            sustain: n.sustain,
            release: frames(n.release),
            tension: self.tension,
            declick,
            bleed: n.bleed,
            fades,
            ..Voice::idle()
        };
        v.set_loop(&self.looping, sample_rate);
        v.enter(Stage::Delay, frames(n.delay));
        self.counter += 1;
    }

    /// Suma las voces activas en `l` y `r`, que llegan a cero. `frame` es el primer frame del bloque.
    /// Como el de los instrumentos.
    pub fn slide(&mut self, slide: &mut Slide, now: f64) {
        slide.advance(&mut self.voices, now);
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) {
        let len = l.len() as f64;
        let mut reading = [false; 2];
        let shaped = self.shape.used();
        if shaped {
            self.process_shaped(l, r, frame);
        }
        for v in self.voices.iter_mut() {
            if !shaped && v.active && v.start_frame < frame + len {
                let bank = &self.banks[v.bank];
                let (left, right) = bank.data.split_at(bank.frames);
                let right = (!right.is_empty()).then_some(right);
                if v.fades.on {
                    faded(v, left, right, l, r, frame);
                } else {
                    render_voice(v, left, right, l, r, frame, None);
                }
            }
            reading[v.bank] |= v.active;
        }
        // El sample anterior se suelta en cuanto nadie lo lee, salvo que su sitio sea ya del que llega.
        let old = &mut self.banks[1 - self.current];
        if !reading[1 - self.current] && old.frames > 0 && !self.filling {
            *old = Bank::default();
        }
        self.now = frame + len;
        for (out, (gain, target)) in [l, r].into_iter().zip(self.gains.iter_mut().zip(self.target_gains)) {
            apply_gain(out, gain, target, self.gain_step);
        }
    }
}

/// El camino largo: cada nota con su filtro, sus envolventes y sus LFO.
impl Sampler {
    fn process_shaped(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) {
        let end = frame + l.len() as f64;
        self.sounding.clear();
        self.sounding.extend(self.voices.iter().enumerate().filter(|(_, v)| v.active && v.start_frame < end).map(|(i, _)| i as u16));
        let mut at = frame;
        for (l, r) in l.chunks_mut(SHAPED).zip(r.chunks_mut(SHAPED)) {
            let shared = self.shape.next();
            let end = at + l.len() as f64;
            for &i in &self.sounding {
                let (v, motion) = (&mut self.voices[i as usize], &mut self.motions[i as usize]);
                if !v.active || v.start_frame >= end {
                    continue;
                }
                let from = (v.start_frame - at).max(0.0);
                let (l, r) = (&mut l[from as usize..], &mut r[from as usize..]);
                let n = l.len();
                let released = v.stage == Stage::Release || v.gate_left.min(v.key_left) <= 0.0;
                let now = motion.advance(&shared, at + from, n, released, v.gain);
                v.tail = if shared.filters { TAIL * self.out_rate } else { 0.0 };
                let (mut raw, mut envelope) = ([[0.0; SHAPED]; 2], [0.0; SHAPED]);
                let [a, b] = &mut raw;
                let bank = &self.banks[v.bank];
                let (left, right) = bank.data.split_at(bank.frames);
                let rate = v.rate;
                v.rate *= now.ratio;
                render_voice(v, left, (!right.is_empty()).then_some(right), &mut a[..n], &mut b[..n], at + from, Some(&mut envelope));
                v.rate = rate;
                if v.fades.on {
                    envelope[..n].iter_mut().for_each(|x| *x *= v.fades.next());
                }
                motion.mix(&shared, &now, &mut raw, &envelope, l, r);
            }
            at = end;
        }
    }
}

pub(crate) fn apply_gain(out: &mut [f32], gain: &mut f32, target: f32, step: f32) {
    if *gain == target {
        if target != 1.0 {
            out.iter_mut().for_each(|x| *x *= target);
        }
        return;
    }
    for x in out.iter_mut() {
        *gain += (target - *gain) * step;
        *x *= *gain;
    }
    if (target - *gain).abs() < 1e-4 {
        *gain = target;
    }
}

impl Slides for Voice {
    fn held(&self) -> Option<(u64, f64, f64)> {
        let pressed = !self.gated || self.key_left > 0.0;
        // Al empezar a sonar deja de tener inicio: menos infinito, antes que cualquiera.
        (self.active && !self.fading && self.stage != Stage::Release && pressed).then_some((self.order, self.start_frame, self.note))
    }
    fn shift(&mut self, semitones: f64) {
        self.note += semitones;
        self.rate *= exp2(semitones / 12.0);
    }
}

fn playback_rate(note: f64, root: f64, sample_rate: f64, out_rate: f64) -> f64 {
    exp2((note - root) / 12.0) * sample_rate / out_rate
}

/// Un clip con fundidos: aparte, y ya fundido se suma a lo demás.
fn faded(v: &mut Voice, left: &[f32], right: Option<&[f32]>, l: &mut [f32], r: &mut [f32], frame: f64) {
    let from = (v.start_frame - frame).max(0.0) as usize;
    let mut at = frame + from as f64;
    for (l, r) in l[from..].chunks_mut(SHAPED).zip(r[from..].chunks_mut(SHAPED)) {
        let (mut a, mut b) = ([0.0; SHAPED], [0.0; SHAPED]);
        let n = l.len();
        render_voice(v, left, right, &mut a[..n], &mut b[..n], at, None);
        for (((l, r), a), b) in l.iter_mut().zip(r).zip(a).zip(b) {
            let gain = v.fades.next();
            *l += a * gain;
            *r += b * gain;
        }
        at += n as f64;
    }
}

/// Con `envelope`, deja ahí el nivel de la nota, y el sample tal cual en `l` y `r`.
fn render_voice(
    v: &mut Voice, left: &[f32], right: Option<&[f32]>, l: &mut [f32], r: &mut [f32], frame: f64, mut envelope: Option<&mut [f32]>,
) {
    let mut i = (v.start_frame - frame).max(0.0) as usize;
    v.start_frame = f64::NEG_INFINITY;

    while v.active && i < l.len() {
        if v.held() <= 0.0 && v.stage != Stage::Release {
            v.release();
            continue;
        }
        let turn = if v.ring { None } else { v.turn() };
        let sample_left = if v.ring || turn.is_some() { f64::INFINITY } else { ((v.end_pos - v.pos) / v.rate).ceil() };
        if sample_left <= 0.0 {
            if v.tail > 0.0 {
                v.ring = true;
                v.fade_smooth(v.tail);
                continue;
            }
            v.active = false;
            break;
        }
        let mut count = ((l.len() - i) as f64).min(v.aim()).min(v.stage_left).min(sample_left);
        if v.stage != Stage::Release {
            count = count.min(v.held());
        }
        let mut rate = v.rate;
        if let Some(turn) = &turn {
            rate = turn.rate;
            count = count.min(turn.left);
            // Al acabar la tecla puede tocar salir del bucle.
            if v.stage != Stage::Release && v.key_left > 0.0 {
                count = count.min(v.key_left);
            }
        }
        if v.trimmed && v.declick > 0.0 && !v.ring && turn.is_none() {
            let before_fade = sample_left - v.declick;
            if before_fade > 0.0 {
                count = count.min(before_fade);
            } else if v.stage != Stage::Release || v.stage_left > sample_left {
                // En pleno delay no suena nada: el fragmento se agota y la voz termina.
                v.fade_smooth(sample_left);
                continue;
            }
        }
        let stop = i + count as usize;
        let reader = Reader::new(rate);
        let silent = v.level == 0.0 && v.inc == 0.0;
        if silent {
            v.pos += rate * count;
        } else if v.ring {
            // Del sample ya no queda nada: solo lo que el filtro tenga dentro.
            for i in i..stop {
                if let Some(envelope) = &mut envelope {
                    envelope[i] = v.amp() as f32;
                }
                v.level += v.inc;
            }
        } else if turn.is_some_and(|t| t.seam) {
            let ramp = Ramp { pos: v.pos, rate, level: v.level, inc: v.inc, gain: v.gain };
            let peak = if v.smooth { v.peak as f32 } else { 1.0 };
            let envelope = envelope.as_deref_mut().map(|e| &mut e[i..stop]);
            (v.pos, v.level) = seam(left, right, &mut l[i..stop], &mut r[i..stop], envelope, v.smooth, peak, ramp, &v.lap, reader);
        } else if let Some(envelope) = &mut envelope {
            let ramp = Ramp { pos: v.pos, rate, level: v.level, inc: v.inc, gain: [1.0; 2] };
            let peak = if v.smooth { v.peak as f32 } else { 1.0 };
            (v.pos, v.level) = if reader.cubic() {
                split(left, right, &mut l[i..stop], &mut r[i..stop], &mut envelope[i..stop], v.smooth, peak, ramp)
            } else {
                seam(left, right, &mut l[i..stop], &mut r[i..stop], Some(&mut envelope[i..stop]), v.smooth, peak, ramp, &Lap::default(), reader)
            };
        } else if !reader.cubic() {
            let ramp = Ramp { pos: v.pos, rate, level: v.level, inc: v.inc, gain: v.gain };
            let peak = if v.smooth { v.peak as f32 } else { 1.0 };
            (v.pos, v.level) = seam(left, right, &mut l[i..stop], &mut r[i..stop], None, v.smooth, peak, ramp, &Lap::default(), reader);
        } else {
            let ramp = Ramp { pos: v.pos, rate, level: v.level, inc: v.inc, gain: v.gain };
            let (l, r) = (&mut l[i..stop], &mut r[i..stop]);
            (v.pos, v.level) = if v.smooth {
                let gain = v.gain.map(|g| g * v.peak as f32);
                mix::<true>(left, right, l, r, Ramp { gain, ..ramp })
            } else {
                mix::<false>(left, right, l, r, ramp)
            };
        }
        i = stop;
        v.stage_left -= count;
        if v.stage != Stage::Release {
            v.gate_left -= count;
            v.key_left -= count;
        }
        if v.stage_left == 0.0 {
            v.next_stage();
        }
    }
}

struct Ramp {
    pos: f64,
    rate: f64,
    level: f64,
    inc: f64,
    gain: [f32; 2],
}

/// Bucle caliente. Mono o estéreo se decide fuera del bucle: si se comprueba en cada muestra,
/// Chromium tarda entre un 30 y un 75 % más.
#[inline(never)]
fn mix<const SMOOTH: bool>(
    left: &[f32], right: Option<&[f32]>, l: &mut [f32], r: &mut [f32], ramp: Ramp,
) -> (f64, f64) {
    let Ramp { mut pos, rate, mut level, inc, gain: [gain_l, gain_r] } = ramp;
    if let Some(right) = right {
        for (ol, or) in l.iter_mut().zip(r) {
            let k = pos as usize;
            let t = (pos - k as f64) as f32;
            let x = level as f32;
            let g = if SMOOTH { smoothstep(x) } else { x };
            *ol += hermite(left, k, t) * g * gain_l;
            *or += hermite(right, k, t) * g * gain_r;
            pos += rate;
            level += inc;
        }
    } else {
        for (ol, or) in l.iter_mut().zip(r) {
            let k = pos as usize;
            let t = (pos - k as f64) as f32;
            let x = level as f32;
            let g = if SMOOTH { smoothstep(x) } else { x };
            let a = hermite(left, k, t) * g;
            *ol += a * gain_l;
            *or += a * gain_r;
            pos += rate;
            level += inc;
        }
    }
    (pos, level)
}

/// Como `mix`, con el nivel aparte: el filtro va entre los dos.
#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn split(
    left: &[f32], right: Option<&[f32]>, l: &mut [f32], r: &mut [f32], envelope: &mut [f32], smooth: bool, peak: f32, ramp: Ramp,
) -> (f64, f64) {
    let Ramp { mut pos, rate, mut level, inc, .. } = ramp;
    for ((l, r), envelope) in l.iter_mut().zip(r).zip(envelope) {
        let k = pos as usize;
        let t = (pos - k as f64) as f32;
        let x = level as f32;
        *envelope = if smooth { smoothstep(x) * peak } else { x };
        *l = hermite(left, k, t);
        *r = right.map_or(*l, |right| hermite(right, k, t));
        pos += rate;
        level += inc;
    }
    (pos, level)
}

/// La juntura de un bucle, muestra a muestra, y todo lo demás cuando no se lee con la cúbica. Con `envelope`, como `split`; sin él, como `mix`.
#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn seam(
    left: &[f32], right: Option<&[f32]>, l: &mut [f32], r: &mut [f32], mut envelope: Option<&mut [f32]>, smooth: bool, peak: f32, ramp: Ramp,
    lap: &Lap, reader: Reader,
) -> (f64, f64) {
    let Ramp { mut pos, rate, mut level, inc, gain: [gain_l, gain_r] } = ramp;
    for (i, (l, r)) in l.iter_mut().zip(r).enumerate() {
        let a = lap.read(left, pos, reader);
        let b = right.map_or(a, |right| lap.read(right, pos, reader));
        let x = level as f32;
        let g = if smooth { smoothstep(x) * peak } else { x };
        if let Some(envelope) = &mut envelope {
            envelope[i] = g;
            (*l, *r) = (a, b);
        } else {
            *l += a * g * gain_l;
            *r += b * g * gain_r;
        }
        pos += rate;
        level += inc;
    }
    (pos, level)
}

impl Lap {
    #[inline(always)]
    fn read(&self, s: &[f32], pos: f64, reader: Reader) -> f32 {
        if !self.on {
            return reader.of(s, pos);
        }
        let length = self.end - self.start;
        if self.fade > 0.0 {
            let t = ((pos - self.end) / self.fade + 1.0) as f32;
            // Antes del principio del sample no hay nada.
            let before = reader.read(pos - length, |i| if i < 0 { 0.0 } else { s[(i as usize).min(s.len() - 1)] });
            return reader.of(s, pos) * (1.0 - t) + before * t;
        }
        let (start, end) = (self.start as isize, self.end as isize);
        reader.read(pos, |i| {
            let i = if i >= end || (self.wrapped && i < start) { start + (i - start).rem_euclid(end - start) } else { i.max(0) };
            s[i as usize]
        })
    }
}

#[inline(always)]
fn smoothstep(x: f32) -> f32 {
    x * x * (3.0 - 2.0 * x)
}

/// Interpolación cúbica de 4 puntos (Catmull-Rom), repitiendo los extremos.
#[inline(always)]
fn hermite(s: &[f32], k: usize, t: f32) -> f32 {
    let last = s.len() - 1;
    let k = k.min(last);
    let a = s[k.saturating_sub(1)];
    let b = s[k];
    let c = s[(k + 1).min(last)];
    let d = s[(k + 2).min(last)];
    cubic(a, b, c, d, t)
}


#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48000.0;

    fn note() -> Note {
        Note {
            id: 0.0, delay: 0.0, hold: 0.0, declick: 0.0, declick_in: 0.0, bleed: false, when: 0.0, duration: 0.5, note: 60.0, root: 60.0, velocity: 1.0, pan: 0.0, start: 0.0,
            end: f64::INFINITY, attack: 0.0, decay: 0.0, sustain: 1.0, release: 0.0,
            key: f64::INFINITY, gated: true,
        }
    }

    fn render(pcm: &[f32], notes: &[Note], frames: usize, voices: usize) -> (Vec<f32>, usize) {
        let mut s = Sampler::new(SR, voices);
        s.alloc_sample(pcm.len(), 1, SR).copy_from_slice(pcm);
        notes.iter().for_each(|n| s.note_on(n));
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            s.process(l, r, (b * 128) as f64);
        }
        assert_eq!(l, r);
        (l, s.active_voices())
    }

    fn ramp() -> Vec<f32> {
        (0..48000).map(|i| i as f32).collect()
    }

    #[test]
    fn starts_on_exact_frame() {
        let (l, _) = render(&[1.0; 48000], &[Note { when: 1000.0 / SR, ..note() }], 2048, 8);
        assert_eq!((l[999], l[1000]), (0.0, 1.0));
    }

    #[test]
    fn plays_only_the_fragment_and_frees_the_voice() {
        let n = Note { start: 100.0 / SR, end: 200.0 / SR, ..note() };
        let (l, active) = render(&ramp(), &[n], 1024, 8);
        assert_eq!((l[0], l[99], l[100], active), (100.0, 199.0, 0.0, 0));
    }

    #[test]
    fn octave_up_reads_twice_as_fast() {
        let (l, _) = render(&ramp(), &[Note { note: 72.0, ..note() }], 256, 8);
        assert!((l[50] - 100.0).abs() < 1e-3);
    }

    #[test]
    fn linear_adsr() {
        let n = Note { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.1, ..note() };
        let (l, _) = render(&[1.0; 48000], &[n], 48000, 8);
        for (i, want) in [(2400, 0.5), (4800, 1.0), (7200, 0.75), (14400, 0.5), (26400, 0.25), (28900, 0.0)] {
            assert!((l[i] - want).abs() < 0.01, "frame {i}: {} != {want}", l[i]);
        }
    }

    #[test]
    fn tension_bends_attack_decay_and_release() {
        let n = Note { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.1, ..note() };
        let play = |tension: [f64; 3], size: usize| {
            let mut s = dc(8);
            s.set_tension(tension);
            s.note_on(&n);
            let (mut l, mut r) = (vec![0.0; 48000], vec![0.0; 48000]);
            for (b, (l, r)) in l.chunks_mut(size).zip(r.chunks_mut(size)).enumerate() {
                s.process(l, r, (b * size) as f64);
            }
            l
        };
        let straight = play([0.0; 3], 128);
        // En positivo va primero deprisa; en negativo, primero despacio. Los extremos no se mueven.
        let quick = play([0.5, 0.5, 0.5], 128);
        let slow = play([-0.5, -0.5, -0.5], 128);
        for (i, up) in [(2400, true), (7200, false), (26400, false)] {
            let (a, b) = (quick[i] - straight[i], slow[i] - straight[i]);
            assert!(if up { a > 0.1 && b < -0.1 } else { a < -0.05 && b > 0.05 }, "{i}: {a} {b}");
        }
        assert!((quick[2400] - curve(0.5, 0.5) as f32).abs() < 1e-3);
        for l in [&quick, &slow] {
            assert!((l[4800] - 1.0).abs() < 1e-3 && (l[12000] - 0.5).abs() < 1e-3 && l[28801] == 0.0);
            assert!(max_step(&l[..28800]) < 0.002, "{}", max_step(&l[..28800]));
        }
        // Da igual cómo caigan los bloques.
        let off = quick.iter().zip(play([0.5; 3], 100)).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
        assert!(off < 2e-3, "{off}");
    }

    #[test]
    fn tension_changes_live_without_a_jump() {
        let mut s = dc(8);
        s.note_on(&Note { attack: 0.5, declick: DECLICK, ..held(1.0) });
        let p = Params { attack: 0.5, release: 0.1, ..params() };
        let mut l = run(&mut s, 0, 12800);
        for (i, t) in [0.9, -0.9, 0.0].into_iter().enumerate() {
            s.set_tension([t; 3]);
            s.set_params(&p);
            l.extend(run(&mut s, 12800 + i * 2560, 2560));
        }
        l.extend(run(&mut s, 20480, 6400));
        assert!(max_step(&l) < 2e-3, "{}", max_step(&l));
        assert_eq!(l[26000], 1.0);
    }

    #[test]
    fn steals_the_oldest_voice() {
        let notes = [0.1, 0.2, 0.4].map(|velocity| Note { velocity, ..note() });
        let (l, active) = render(&[1.0; 48000], &notes, 128, 2);
        assert!((l[64] - 0.6).abs() < 1e-6);
        assert_eq!(active, 2);
    }

    fn max_step(x: &[f32]) -> f32 {
        x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
    }

    /// Sampler con señal constante, para oír solo la envolvente.
    fn dc(voices: usize) -> Sampler {
        let mut s = Sampler::new(SR, voices);
        s.alloc_sample(96000, 1, SR).fill(1.0);
        s
    }

    fn run(s: &mut Sampler, from: usize, frames: usize) -> Vec<f32> {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            s.process(l, r, (from + b * 128) as f64);
        }
        l
    }

    fn looped(pcm: &[f32], mode: usize, (start, end): (f64, f64), fade: f64) -> Sampler {
        let mut s = Sampler::new(SR, 8);
        s.alloc_sample(pcm.len(), 1, SR).copy_from_slice(pcm);
        s.set_loop(Loop { mode, start: start / SR, end: end / SR, fade });
        s
    }
    fn open(id: f64) -> Note {
        Note { gated: false, declick: 0.0, ..held(id) }
    }

    #[test]
    fn a_loop_repeats_while_the_key_is_down_and_then_plays_to_the_end() {
        let mut s = looped(&ramp()[..1000], 1, (100.0, 200.0), 0.0);
        s.note_on(&open(1.0));
        let l = run(&mut s, 0, 512);
        assert_eq!([0, 199, 200, 299, 300, 450].map(|i| l[i]), [0.0, 199.0, 100.0, 199.0, 100.0, 150.0]);
        // Va por 112; se suelta en 120 y sigue hasta 999.
        s.note_off(1.0, 520.0 / SR);
        let l = run(&mut s, 512, 1024);
        assert_eq!([0, 88, 800, 887, 888].map(|i| l[i]), [112.0, 200.0, 912.0, 999.0, 0.0]);
        assert_eq!(s.active_voices(), 0);
        // Un paso, que suelta enseguida, no se repite.
        let mut s = looped(&ramp()[..1000], 1, (100.0, 200.0), 0.0);
        s.note_on(&Note { key: 50.0 / SR, ..open(1.0) });
        assert_eq!(run(&mut s, 0, 512)[300], 300.0);
    }

    #[test]
    fn a_ping_pong_loop_goes_back_and_forth() {
        let mut s = looped(&ramp()[..1000], 2, (100.0, 201.0), 0.0);
        s.note_on(&open(1.0));
        let l = run(&mut s, 0, 640);
        assert_eq!([199, 200, 201, 299, 300, 301, 400, 401].map(|i| l[i]), [199.0, 200.0, 199.0, 101.0, 100.0, 101.0, 200.0, 199.0]);
        // Iba hacia atrás: llega al inicio y sale hacia delante.
        s.note_off(1.0, 640.0 / SR);
        let before = run(&mut s, 640, 128);
        assert_eq!((before[0], before[60], before[61]), (160.0, 100.0, 101.0));
        let l = run(&mut s, 768, 896);
        assert_eq!((l[0], l[831], l[832], s.active_voices()), (168.0, 999.0, 0.0, 0));
    }

    #[test]
    fn a_loop_goes_on_while_the_envelope_releases() {
        let mut s = looped(&[1.0; 1000], 1, (100.0, 200.0), 0.0);
        s.note_on(&held(1.0));
        assert_eq!(run(&mut s, 0, 12800)[12799], 1.0);
        s.note_off(1.0, 0.0);
        let l = run(&mut s, 12800, 6400);
        assert!((l[2400] - 0.5).abs() < 0.01, "{}", l[2400]);
        assert_eq!((l[4801], s.active_voices()), (0.0, 0));
    }

    /// Un ciclo repetido suena como una onda sin fin, también transpuesto: la interpolación no nota la juntura.
    #[test]
    fn a_single_cycle_has_no_seam() {
        let cycle = |n: usize| (0..n).map(|i| (i as f64 * std::f64::consts::TAU / 64.0).sin() as f32).collect::<Vec<_>>();
        for note in [60.0, 65.3, 79.0, 108.0] {
            let mut s = looped(&cycle(64), 1, (0.0, 64.0), 0.0);
            s.note_on(&Note { note, ..open(1.0) });
            let mut whole = looped(&cycle(65536), 0, (0.0, 0.0), 0.0);
            whole.note_on(&Note { note, ..open(1.0) });
            let (a, b) = (run(&mut s, 0, 2048), run(&mut whole, 0, 2048));
            let off = a.iter().zip(&b).skip(8).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
            assert!(off < 1e-3, "{note}: {off}");
        }
    }

    #[test]
    fn the_crossfade_hides_the_seam_and_leaves_without_a_jump() {
        let pcm: Vec<f32> = (0..4000).map(|i| i as f32 / 4000.0).collect();
        for (fade, most) in [(0.0, 0.3), (0.5, 0.002)] {
            let mut s = looped(&pcm, 1, (1500.0, 2500.0), fade);
            s.note_on(&open(1.0));
            let mut l = run(&mut s, 0, 9088);
            // En mitad del fundido.
            s.note_off(1.0, 9200.0 / SR);
            l.extend(run(&mut s, 9088, 1280));
            let step = max_step(&l);
            assert!(if fade > 0.0 { step < most } else { step > 0.2 && step < most }, "{fade}: {step}");
        }
        // Desde el principio del sample no hay con qué mezclar: se apaga.
        let mut s = looped(&[1.0; 1000], 1, (0.0, 1000.0), 0.5);
        s.note_on(&open(1.0));
        let l = run(&mut s, 0, 1024);
        assert!((l[750] - 0.5).abs() < 0.01 && l[999] < 0.01 && l[1001] == 1.0, "{} {}", l[750], l[999]);
    }

    #[test]
    fn a_loop_changes_live_and_never_hangs() {
        for mode in [1, 2] {
            for (start, end) in [(10.0, 12.0), (0.0, 2.0), (998.0, 1000.0), (0.0, f64::INFINITY), (300.0, 200.0)] {
                let mut s = looped(&ramp()[..1000], 1, (100.0, 900.0), 0.3);
                for note in [0.0, 60.0, 127.0] {
                    s.note_on(&Note { note, ..open(note) });
                }
                run(&mut s, 0, 1024);
                s.set_loop(Loop { mode, start: start / SR, end: end / SR, fade: 1.0 });
                s.note_on(&Note { note: 127.0, ..open(5.0) });
                assert!(run(&mut s, 1024, 4096).iter().all(|x| x.is_finite() && x.abs() < 4000.0));
                s.set_loop(Loop::default());
                run(&mut s, 5120, 48000);
                assert_eq!(s.active_voices(), 0);
            }
        }
    }

    #[test]
    fn a_loop_sounds_the_same_with_the_filter_path() {
        for (mode, fade) in [(1, 0.0), (1, 0.4), (2, 0.0)] {
            let pcm: Vec<f32> = (0..1000).map(|i| (i as f32 * 0.1).sin()).collect();
            let play = |shaped: bool| {
                let mut s = looped(&pcm, mode, (100.0, 637.0), fade);
                if shaped {
                    // Un tono que no se mueve nada, pero obliga a tomar el camino largo.
                    s.set_shape(crate::shape::LFO + crate::shape::PITCH * crate::shape::PER_LFO + 6, 1e-9);
                }
                s.note_on(&Note { note: 63.0, ..open(1.0) });
                run(&mut s, 0, 4096)
            };
            let off = play(false).iter().zip(play(true)).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
            assert!(off < 1e-3, "{mode} {fade}: {off}");
        }
    }

    const DECLICK: f64 = 0.01;

    fn held(id: f64) -> Note {
        Note { id, duration: f64::INFINITY, release: 0.1, declick: DECLICK, ..note() }
    }

    #[test]
    fn note_off_releases_only_that_note() {
        let mut s = dc(8);
        s.note_on(&Note { velocity: 0.25, ..held(1.0) });
        s.note_on(&Note { velocity: 0.5, ..held(2.0) });
        assert_eq!(run(&mut s, 0, 12800)[12799], 0.75);
        s.note_off(2.0, 0.0);
        let l = run(&mut s, 12800, 6400);
        assert!((l[2400] - 0.5).abs() < 0.01, "{}", l[2400]);
        assert_eq!((l[6000], s.active_voices()), (0.25, 1));
    }

    #[test]
    fn delay_and_hold_stages() {
        let n = Note { delay: 0.1, attack: 0.1, hold: 0.1, decay: 0.1, sustain: 0.5, duration: 1.0, ..note() };
        let (l, _) = render(&[1.0; 48000], &[n], 24000, 8);
        for (i, want) in [(4700, 0.0), (7200, 0.5), (9700, 1.0), (14300, 1.0), (16800, 0.75), (20000, 0.5)] {
            assert!((l[i] - want).abs() < 0.01, "frame {i}: {} != {want}", l[i]);
        }
    }

    #[test]
    fn declick_smooths_release_zero_steal_and_stop() {
        // La pendiente máxima de la curva en S es 1,5 veces la de una recta.
        let limit = (1.5 / (DECLICK * SR) + 1e-3) as f32;
        let mut s = dc(1);
        s.note_on(&Note { release: 0.0, attack: 0.01, ..held(1.0) });
        run(&mut s, 0, 1280);
        s.note_off(1.0, 0.0);
        assert!(max_step(&run(&mut s, 1280, 1280)) < limit);

        s.note_on(&Note { attack: 0.01, ..held(2.0) });
        run(&mut s, 2560, 1280);
        s.note_on(&Note { attack: 0.01, ..held(3.0) });
        assert!(max_step(&run(&mut s, 3840, 1280)) < limit * 1.5, "robo");
        assert_eq!(s.active_voices(), 1);

        s.stop_all();
        let l = run(&mut s, 5120, 1280);
        assert!(l[0] > 0.9 && max_step(&l) < limit, "stop");
        assert_eq!(s.active_voices(), 0);
    }

    #[test]
    fn declick_fades_a_trimmed_end_but_not_the_natural_one() {
        let trimmed = Note { end: 0.02, declick: DECLICK, ..note() };
        let (l, _) = render(&[1.0; 48000], &[trimmed], 1280, 8);
        assert!(max_step(&l) < 0.01 && l[470] == 1.0 && l[960] == 0.0);
        let (l, _) = render(&[1.0; 960], &[Note { declick: DECLICK, ..note() }], 1280, 8);
        assert_eq!((l[959], l[960]), (1.0, 0.0));
    }

    #[test]
    fn stopping_discards_notes_not_started_yet() {
        let mut s = dc(8);
        s.note_on(&Note { when: 0.1, ..held(1.0) });
        s.stop_all();
        assert!(run(&mut s, 0, 9600).iter().all(|x| *x == 0.0));
    }

    #[test]
    fn note_off_before_the_first_block_still_sounds() {
        let mut s = dc(8);
        s.note_on(&held(1.0));
        s.note_off(1.0, 0.0);
        let l = run(&mut s, 0, 6400);
        assert!(l[0] == 1.0 && (l[2400] - 0.5).abs() < 0.01 && l[4801] == 0.0, "{} {}", l[0], l[2400]);
        assert_eq!(s.active_voices(), 0);
    }

    #[test]
    fn note_off_cancels_a_note_scheduled_for_later() {
        let mut s = dc(8);
        s.note_on(&Note { when: 0.1, ..held(1.0) });
        s.note_off(1.0, 0.0);
        assert!(run(&mut s, 0, 9600).iter().all(|x| *x == 0.0));
        assert_eq!(s.active_voices(), 0);
    }

    #[test]
    fn a_burst_of_steals_keeps_the_polyphony() {
        let mut s = dc(4);
        for id in 0..200 {
            s.note_on(&held(id as f64));
            run(&mut s, id * 8, 8);
        }
        assert_eq!(s.active_voices(), 4);
        assert_eq!(run(&mut s, 1600, 1280)[1279], 4.0);
    }

    #[test]
    fn the_sample_advances_during_the_delay() {
        let (l, _) = render(&ramp(), &[Note { delay: 0.01, ..note() }], 1280, 8);
        assert_eq!((l[479], l[480]), (0.0, 480.0));
    }

    #[test]
    fn declick_is_s_shaped() {
        let mut s = dc(1);
        s.note_on(&Note { release: 0.0, velocity: 0.8, ..held(1.0) });
        run(&mut s, 0, 1280);
        s.note_off(1.0, 0.0);
        let l = run(&mut s, 1280, 1280);
        for (i, want) in [(0, 0.8), (120, 0.675), (240, 0.4), (360, 0.125), (480, 0.0)] {
            assert!((l[i] - want).abs() < 0.001, "frame {i}: {} != {want}", l[i]);
        }
    }

    #[test]
    fn entering_mid_wave_is_ramped_but_the_sample_start_is_not() {
        let entry = |n: Note| render(&[1.0; 48000], &[n], 1280, 8).0;
        let declick = DECLICK;
        assert_eq!(entry(Note { declick, ..note() })[0], 1.0);
        let cut = entry(Note { start: 0.1, declick, ..note() });
        assert!(cut[0] == 0.0 && max_step(&cut) < 0.03 && cut[60] == 1.0);
        assert!(max_step(&entry(Note { delay: 0.01, declick, ..note() })) < 0.03);
    }

    #[test]
    fn the_entry_ramp_can_soften_the_sample_start_too() {
        let n = Note { declick: DECLICK, declick_in: 0.02, ..note() };
        let (l, _) = render(&[1.0; 48000], &[n], 1280, 8);
        assert!(l[0] < 0.01 && (l[480] - 0.5).abs() < 0.01 && l[960] == 1.0, "{} {} {}", l[0], l[480], l[960]);
        assert!(max_step(&l) < 0.003);
        // A mitad de onda, nunca menos que la rampa propia.
        let n = Note { start: 0.1, declick: DECLICK, declick_in: 0.0001, ..note() };
        let (l, _) = render(&[1.0; 48000], &[n], 1280, 8);
        assert!(max_step(&l) < 0.03 && l[60] == 1.0);
    }

    #[test]
    fn bleeding_fades_after_a_trimmed_end() {
        // Sin sangrar, el fundido acaba en el fin; sangrando, empieza ahí y sigue leyendo el sample.
        let n = || Note { end: 0.02, declick: DECLICK, bleed: true, ..note() };
        let (l, _) = render(&[1.0; 48000], &[n()], 1920, 8);
        assert!(l[959] == 1.0 && l[1200] > 0.4 && l[1200] < 0.6 && l[1440] == 0.0, "{} {} {}", l[959], l[1200], l[1440]);
        assert!(max_step(&l) < 0.01);
        // Si el sample se acaba antes, el fundido cabe en lo que queda.
        let (l, _) = render(&[1.0; 1200], &[n()], 1920, 8);
        assert!(l[700] == 1.0 && l[1200] == 0.0 && max_step(&l) < 0.01);
        // El fin que no recorta nada no se funde.
        let (l, _) = render(&[1.0; 960], &[Note { end: 0.03, ..n() }], 1280, 8);
        assert_eq!((l[959], l[960]), (1.0, 0.0));
    }

    #[test]
    fn bleeding_follows_the_end_moved_live() {
        let mut s = dc(1);
        s.note_on(&Note { end: 1.0, bleed: true, ..held(1.0) });
        run(&mut s, 0, 1280);
        s.set_params(&Params { end: 0.04, ..params() });
        let l = run(&mut s, 1280, 1920);
        // Fin en 1920: suena entero hasta ahí y se funde en los 480 de después.
        assert!(l[639] == 1.0 && l[1120] == 0.0 && max_step(&l) < 0.01, "{} {}", l[639], l[1120]);
    }

    #[test]
    fn zero_sustain_is_silent_until_released() {
        let n = Note { decay: 0.01, sustain: 0.0, duration: 0.02, ..note() };
        let (l, active) = render(&[1.0; 48000], &[n], 1280, 8);
        assert_eq!((l[600], active), (0.0, 0));
    }

    #[test]
    fn note_off_waits_for_its_time_and_keeps_the_duration() {
        let mut s = dc(8);
        // Pulsar y soltar llegan juntos, antes de que la nota empiece.
        s.note_on(&Note { when: 100.0 / SR, release: 0.0, ..held(1.0) });
        s.note_off(1.0, 700.0 / SR);
        let l = run(&mut s, 0, 1280);
        assert_eq!((l[99], l[100], l[700], l[1180]), (0.0, 1.0, 1.0, 0.0));
        assert!(l[701] < 1.0);
    }

    #[test]
    fn retriggering_does_not_extend_the_previous_note() {
        let mut s = dc(8);
        s.note_on(&Note { velocity: 0.25, release: 0.0, ..held(1.0) });
        run(&mut s, 0, 128);
        s.note_off(1.0, 200.0 / SR);
        s.note_on(&Note { velocity: 0.5, when: 300.0 / SR, release: 0.0, ..held(1.0) });
        s.note_off(1.0, 2000.0 / SR);
        let l = run(&mut s, 128, 1280);
        assert_eq!((l[0], l[1000]), (0.25, 0.5));
    }

    #[test]
    fn cut_fades_earlier_notes_at_its_frame_even_with_a_long_release() {
        let mut s = dc(8);
        s.note_on(&Note { release: 1.0, declick: 0.001, ..held(1.0) });
        run(&mut s, 0, 128);
        s.cut(200.0 / SR);
        s.note_on(&Note { velocity: 0.5, when: 200.0 / SR, ..held(2.0) });
        let l = run(&mut s, 128, 1280);
        assert_eq!((l[71], l[200], s.active_voices()), (1.0, 0.5, 1));
        // También a una que ya se estaba soltando despacio.
        s.note_on(&Note { release: 1.0, declick: 0.001, ..held(3.0) });
        s.note_off(3.0, 0.0);
        run(&mut s, 1408, 128);
        s.cut(1536.0 / SR);
        run(&mut s, 1536, 1280);
        assert_eq!(s.active_voices(), 0);
    }

    #[test]
    fn each_note_has_its_own_pan() {
        let mut s = dc(8);
        s.note_on(&Note { pan: -1.0, velocity: 0.5, ..held(1.0) });
        s.note_on(&Note { pan: 0.5, velocity: 0.25, ..held(2.0) });
        let (mut l, mut r) = (vec![0.0; 128], vec![0.0; 128]);
        s.process(&mut l, &mut r, 0.0);
        assert_eq!((l[64], r[64]), (0.625, 0.25));
    }

    #[test]
    fn mix_gains_glide_while_sounding_and_snap_when_silent() {
        let mut s = dc(8);
        s.set_gains(0.5, 0.25);
        s.note_on(&held(1.0));
        let (mut l, mut r) = (vec![0.0; 128], vec![0.0; 128]);
        s.process(&mut l, &mut r, 0.0);
        assert_eq!((l[0], r[0]), (0.5, 0.25));
        s.set_gains(1.0, 0.0);
        let mut all = vec![l[127]];
        for b in 1..40 {
            l.fill(0.0);
            r.fill(0.0);
            s.process(&mut l, &mut r, b as f64 * 128.0);
            all.extend_from_slice(&l);
        }
        assert!(max_step(&all) < 0.002, "{}", max_step(&all));
        assert_eq!((l[127], r[127]), (1.0, 0.0));
    }

    fn params() -> Params {
        Params {
            root: 60.0, end: f64::INFINITY, delay: 0.0, attack: 0.0, hold: 0.0, decay: 0.0,
            sustain: 1.0, release: 0.0, gated: true,
        }
    }

    /// Cambia el sample por uno constante de ese valor.
    fn swap(s: &mut Sampler, value: f32, frames: usize) {
        assert!(s.begin_sample(frames, 1, SR));
        for size in [frames / 3, frames - frames / 3] {
            s.chunk()[..size].fill(value);
            s.push_chunk(size);
        }
        s.commit_sample();
    }

    #[test]
    fn changing_the_sample_lets_old_notes_finish_and_new_ones_use_it() {
        let mut s = dc(8);
        s.note_on(&held(1.0));
        run(&mut s, 0, 128);
        swap(&mut s, 0.25, 30000);
        s.note_on(&held(2.0));
        assert_eq!(run(&mut s, 128, 128)[127], 1.25);
        // Cambiar un mando afecta a las dos, cada una con su sample.
        s.set_params(&params());
        assert_eq!(run(&mut s, 256, 29824)[29823], 1.25);
        assert_eq!(run(&mut s, 30080, 1280)[1279], 1.0);
        s.note_off(1.0, 0.0);
        run(&mut s, 31360, 6400);
        assert!(s.banks[0].data.is_empty(), "el anterior se libera");
        s.note_on(&held(3.0));
        assert_eq!(run(&mut s, 37760, 128)[0], 0.25);
    }

    #[test]
    fn changing_twice_fades_what_still_reads_the_oldest() {
        let mut s = dc(8);
        s.note_on(&held(1.0));
        run(&mut s, 0, 128);
        swap(&mut s, 0.25, 48000);
        s.note_on(&held(2.0));
        run(&mut s, 128, 128);
        assert!(!s.begin_sample(48000, 1, SR));
        assert!(!s.begin_sample(48000, 1, SR), "no reinicia el fundido");
        let l = run(&mut s, 256, 512);
        assert!(max_step(&l) < STEP && l[511] == 0.25);
        swap(&mut s, 0.5, 48000);
        s.note_on(&held(3.0));
        assert_eq!(run(&mut s, 768, 128)[127], 0.75);
    }

    const STEP: f32 = (1.5 / (DECLICK * SR) + 1e-3) as f32;

    #[test]
    fn sustain_changes_live_even_through_zero() {
        let mut s = dc(8);
        s.note_on(&held(1.0));
        run(&mut s, 0, 1280);
        let mut from = 1280;
        for sustain in [0.5, 0.0, 0.8] {
            s.set_params(&Params { sustain, ..params() });
            let l = run(&mut s, from, 1280);
            assert!(max_step(&l) < STEP && (l[1279] - sustain as f32).abs() < 1e-6, "{sustain}: {}", l[1279]);
            from += 1280;
        }
    }

    #[test]
    fn dragging_sustain_does_not_stall_the_glide() {
        let mut s = dc(8);
        s.note_on(&held(1.0));
        run(&mut s, 0, 128);
        let mut l = vec![];
        for i in 1..=50 {
            s.set_params(&Params { decay: 2.0, sustain: 1.0 - i as f64 / 100.0, ..params() });
            l = run(&mut s, i * 128, 128);
        }
        assert!((l[127] - 0.5).abs() < 0.05, "{}", l[127]);
    }

    #[test]
    fn root_changes_the_pitch_live() {
        let mut s = Sampler::new(SR, 8);
        s.alloc_sample(48000, 1, SR).copy_from_slice(&ramp());
        s.note_on(&held(1.0));
        run(&mut s, 0, 1280);
        s.set_params(&Params { root: 48.0, ..params() });
        let l = run(&mut s, 1280, 1280);
        assert_eq!((l[0], l[100]), (1280.0, 1480.0));
    }

    #[test]
    fn release_changes_live() {
        let mut s = dc(8);
        s.note_on(&Note { release: 0.0, ..held(1.0) });
        run(&mut s, 0, 1280);
        s.set_params(&Params { release: 0.1, ..params() });
        s.note_off(1.0, 0.0);
        assert!((run(&mut s, 1280, 6400)[2400] - 0.5).abs() < 0.01);
    }

    #[test]
    fn the_key_only_counts_with_envelope_even_if_it_changes_midway() {
        let at = |frame: f64| frame / SR;
        let short = |gated| Note { key: at(1000.0), gated, release: 0.0, declick: 0.001, ..held(1.0) };
        let mut s = dc(8);
        s.note_on(&short(true));
        let l = run(&mut s, 0, 1280);
        assert_eq!((l[999], l[1100]), (1.0, 0.0));

        // Sin envolvente suena entero. Al encenderla, la que ya ha pasado de su final se suelta.
        let mut s = dc(8);
        s.note_on(&short(false));
        assert_eq!(run(&mut s, 0, 1280)[1279], 1.0);
        s.set_params(&params());
        assert_eq!(run(&mut s, 1280, 128)[127], 0.0);

        // Y la que no ha llegado acaba a su hora.
        let mut s = dc(8);
        s.note_on(&short(false));
        run(&mut s, 0, 128);
        s.set_params(&params());
        let l = run(&mut s, 128, 1280);
        assert_eq!((l[871], l[972]), (1.0, 0.0));

        // Al apagarla, la nota ya no se corta.
        let mut s = dc(8);
        s.note_on(&short(true));
        run(&mut s, 0, 128);
        s.set_params(&Params { gated: false, ..params() });
        assert_eq!(run(&mut s, 128, 1280)[1279], 1.0);

        // Una tecla ya soltada también se apaga al encenderla.
        let mut s = dc(8);
        s.note_on(&Note { key: f64::INFINITY, ..short(false) });
        run(&mut s, 0, 128);
        s.note_off(1.0, 0.0);
        assert_eq!(run(&mut s, 128, 1280)[1279], 1.0);
        s.set_params(&params());
        assert_eq!(run(&mut s, 1408, 128)[127], 0.0);
    }

    #[test]
    fn moving_the_end_behind_the_playhead_fades_out() {
        let mut s = dc(8);
        s.note_on(&held(1.0));
        run(&mut s, 0, 2560);
        s.set_params(&Params { end: 0.01, ..params() });
        let l = run(&mut s, 2560, 1280);
        assert!(l[0] > 0.99 && max_step(&l) < STEP && l[481] == 0.0);
        assert_eq!(s.active_voices(), 0);
    }

    #[test]
    fn attack_and_decay_rescale_what_is_left() {
        let mut s = dc(8);
        s.note_on(&Note { attack: 0.8, decay: 0.8, sustain: 0.0, ..held(1.0) });
        run(&mut s, 0, 19200);
        // A mitad del attack: la mitad que queda dura ahora 0,1 s.
        s.set_params(&Params { attack: 0.2, decay: 0.8, sustain: 0.0, ..params() });
        let l = run(&mut s, 19200, 4800 + 19200);
        assert!((l[2400] - 0.75).abs() < 0.01 && (l[4800] - 1.0).abs() < 0.01 && max_step(&l) < STEP);
        s.set_params(&Params { attack: 0.2, decay: 0.2, sustain: 0.0, ..params() });
        let l = run(&mut s, 43200, 4800);
        assert!((l[0] - 0.5).abs() < 0.01 && (l[2400] - 0.25).abs() < 0.01 && max_step(&l) < STEP);
    }

    #[test]
    fn a_cut_spares_what_starts_at_the_same_time() {
        let mut s = dc(8);
        run(&mut s, 0, 128);
        s.note_on(&Note { velocity: 0.25, when: 128.0 / SR, ..held(1.0) });
        s.note_on(&Note { velocity: 0.5, when: 200.0 / SR, ..held(2.0) });
        s.cut(200.0 / SR);
        let l = run(&mut s, 128, 1280);
        assert_eq!((l[0], l[1000], s.active_voices()), (0.25, 0.5, 1));
    }

    #[test]
    fn the_polyphony_of_a_channel_can_be_limited_and_freed() {
        let mut s = dc(8);
        s.set_polyphony(2);
        (0..4).for_each(|i| s.note_on(&Note { velocity: 0.1, ..held(i as f64) }));
        run(&mut s, 0, 1280);
        assert_eq!(s.active_voices(), 2);
        // Bajarla apaga las que sobran, las más antiguas.
        s.set_polyphony(1);
        run(&mut s, 1280, 1280);
        assert_eq!(s.active_voices(), 1);
        s.set_polyphony(0);
        (0..10).for_each(|i| s.note_on(&Note { velocity: 0.1, ..held(i as f64) }));
        assert_eq!(s.active_voices(), 8);
    }

    use crate::shape::{CUT, CUTOFF, ENVELOPE, FILTER, LFO, PAN, PER_ENVELOPE, PER_LFO, PITCH, RES, RESONANCE, VOLUME};

    /// Un tono de `hz`, con sus ajustes. Lo que no se diga queda como de fábrica: sin mover nada.
    fn shaped(hz: f64, seconds: f64, changes: &[(usize, f64)]) -> Sampler {
        let mut s = Sampler::new(SR, 64);
        let frames = (SR * seconds) as usize;
        for (i, x) in s.alloc_sample(frames, 1, SR).iter_mut().enumerate() {
            *x = if hz == 0.0 { 1.0 } else { (i as f64 * hz / SR * std::f64::consts::TAU).sin() as f32 };
        }
        for &(param, value) in changes {
            s.set_shape(param, value);
        }
        s
    }
    const fn lfo(target: usize, param: usize) -> usize {
        LFO + target * PER_LFO + param
    }
    const fn env(target: usize, param: usize) -> usize {
        ENVELOPE + (target - 1) * PER_ENVELOPE + param
    }
    fn both(s: &mut Sampler, frames: usize) -> [Vec<f32>; 2] {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            s.process(l, r, (b * 128) as f64);
        }
        [l, r]
    }
    fn level(x: &[f32]) -> f64 {
        (x.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / x.len() as f64 * 2.0).sqrt()
    }
    /// Frecuencia, contando los pasos por cero hacia arriba.
    fn pitch(x: &[f32]) -> f64 {
        x.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count() as f64 * SR / x.len() as f64
    }

    #[test]
    fn the_long_way_sounds_the_same_when_nothing_moves() {
        let go = |changes: &[(usize, f64)]| {
            let mut s = shaped(441.0, 0.1, changes);
            for (i, when) in [0.0, 0.0101, 0.02].into_iter().enumerate() {
                s.note_on(&Note { when, note: 60.0 + i as f64 * 5.0, pan: 0.3, velocity: 0.5, attack: 0.003, decay: 0.01, sustain: 0.6, release: 0.005,
                    duration: 0.05, end: 0.06, ..held(i as f64) });
            }
            run(&mut s, 0, 9600)
        };
        // Un LFO que no llega a oírse basta para que vaya por el otro camino.
        let (a, b) = (go(&[]), go(&[(lfo(RES, 6), 1e-9)]));
        assert!(a.iter().any(|x| *x != 0.0));
        for (i, (a, b)) in a.iter().zip(&b).enumerate() {
            assert!((a - b).abs() < 1e-5, "{i}: {a} y {b}");
        }
    }

    #[test]
    fn the_filter_removes_what_it_should() {
        let go = |kind: f64, hz: f64, cutoff: f64| {
            let mut s = shaped(hz, 1.0, &[(FILTER, kind), (CUTOFF, cutoff)]);
            s.note_on(&held(1.0));
            level(&run(&mut s, 0, 24000)[12000..])
        };
        for kind in [1.0, 2.0] {
            assert!((go(kind, 100.0, 1000.0) - 1.0).abs() < 0.02 && go(kind, 8000.0, 1000.0) < 0.03);
        }
        assert!(go(2.0, 4000.0, 1000.0) < go(1.0, 4000.0, 1000.0) * 0.2);
        for kind in [4.0, 5.0] {
            assert!((go(kind, 8000.0, 1000.0) - 1.0).abs() < 0.02 && go(kind, 100.0, 1000.0) < 0.03);
        }
        assert!(go(3.0, 1000.0, 1000.0) > 0.95 && go(3.0, 100.0, 1000.0) < 0.2);
        assert!(go(6.0, 1000.0, 1000.0) < 0.02 && go(6.0, 100.0, 1000.0) > 0.95);
        // Abierto del todo, un paso bajo no toca nada.
        assert!((go(1.0, 12000.0, 20000.0) - 1.0).abs() < 0.02);
    }

    #[test]
    fn the_envelopes_move_each_thing() {
        // El tono baja una octava en 0,2 s y se queda.
        let mut s = shaped(400.0, 4.0, &[(env(PITCH, 0), 12.0), (env(PITCH, 4), 0.2), (env(PITCH, 5), 0.0)]);
        s.note_on(&held(1.0));
        let x = run(&mut s, 0, 24000);
        assert!(pitch(&x[..1200]) > 740.0, "{}", pitch(&x[..1200]));
        assert!((pitch(&x[12000..]) - 400.0).abs() < 6.0);
        // El corte se abre con el ataque y se cierra al soltar.
        let mut s = shaped(4000.0, 4.0, &[(FILTER, 2.0), (CUTOFF, 200.0), (env(CUT, 0), 7.0), (env(CUT, 2), 0.2), (env(CUT, 5), 1.0), (env(CUT, 6), 0.1)]);
        s.note_on(&Note { gated: false, key: 0.4, ..held(1.0) });
        let x = run(&mut s, 0, 48000);
        assert!(level(&x[..1000]) < 0.02 && level(&x[12000..19000]) > 0.9 && level(&x[30000..]) < 0.02);
        // Y el balance.
        let mut s = shaped(0.0, 4.0, &[(env(PAN, 0), 1.0), (env(PAN, 1), 0.1), (env(PAN, 5), 1.0)]);
        s.note_on(&held(1.0));
        let [l, r] = both(&mut s, 9600);
        assert_eq!((l[4000], r[4000]), (1.0, 1.0));
        assert!(l[9000] < 1e-4 && r[9000] == 1.0);
    }

    #[test]
    fn the_lfos_move_each_thing() {
        let lfo_of = |target: usize, rate: f64, amount: f64| vec![(lfo(target, 1), rate), (lfo(target, 6), amount)];
        let mut s = shaped(0.0, 4.0, &lfo_of(VOLUME, 5.0, 1.0));
        s.note_on(&held(1.0));
        let x = run(&mut s, 0, 9600);
        // Un seno de 5 Hz que nunca pasa del nivel puesto.
        assert!((x[2400] - 1.0).abs() < 0.01 && x[7200] < 0.01 && (x[4800] - 0.5).abs() < 0.02);
        assert!(x.iter().all(|x| (0.0..=1.0001).contains(x)));
        let mut s = shaped(0.0, 4.0, &lfo_of(PAN, 5.0, 1.0));
        s.note_on(&held(1.0));
        let [l, r] = both(&mut s, 9600);
        assert!(l[2400] < 0.01 && r[2400] > 0.99 && l[7200] > 0.99 && r[7200] < 0.01);
        // Cuadrada, al compás: media vuelta arriba y media abajo, cada una de cuatro pasos.
        let mut s = shaped(400.0, 4.0, &[(lfo(PITCH, 0), 3.0), (lfo(PITCH, 2), 4.0), (lfo(PITCH, 6), 12.0)]);
        s.set_tempo(0.05);
        s.note_on(&held(1.0));
        let x = run(&mut s, 0, 19200);
        assert!((pitch(&x[..9600]) - 800.0).abs() < 10.0 && (pitch(&x[9600..]) - 200.0).abs() < 10.0);
        // Con espera y entrada, al principio no hace nada.
        let mut s = shaped(0.0, 4.0, &[(lfo(VOLUME, 0), 3.0), (lfo(VOLUME, 1), 0.05), (lfo(VOLUME, 4), 0.1), (lfo(VOLUME, 5), 0.1), (lfo(VOLUME, 6), -1.0)]);
        s.note_on(&held(1.0));
        let x = run(&mut s, 0, 14400);
        assert!(x[4000] == 1.0 && (x[7200] - 0.5).abs() < 0.02 && x[10000] < 0.01);
    }

    #[test]
    fn free_lfos_go_together_and_the_others_start_with_each_note() {
        let late = |mode: f64| {
            let mut s = shaped(0.0, 4.0, &[(lfo(VOLUME, 1), 5.0), (lfo(VOLUME, 3), mode), (lfo(VOLUME, 6), 1.0)]);
            s.note_on(&Note { when: 0.05, ..held(1.0) });
            run(&mut s, 0, 12000)[2450]
        };
        assert!((late(0.0) - 0.5).abs() < 0.03 && late(2.0) > 0.98);
    }

    #[test]
    fn turning_shape_knobs_and_ending_never_click() {
        let mut s = shaped(100.0, 4.0, &[(FILTER, 2.0), (CUTOFF, 8000.0), (RESONANCE, 0.2)]);
        s.note_on(&held(1.0));
        let quiet = max_step(&run(&mut s, 0, 9600));
        for (param, value) in [(CUTOFF, 400.0), (RESONANCE, 0.0), (lfo(VOLUME, 6), 0.5), (env(PAN, 0), 0.5), (CUTOFF, 20000.0)] {
            s.set_shape(param, value);
            let x = run(&mut s, 9600, 4800);
            let step = max_step(&x);
            assert!(step < quiet * 1.6, "{param}: {step} > {quiet}");
        }
        // Al acabarse el sample, lo que resuena en el filtro se apaga poco a poco, y la voz queda libre.
        let mut s = shaped(0.0, 0.1, &[(FILTER, 1.0), (CUTOFF, 120.0), (RESONANCE, 1.0)]);
        s.note_on(&held(1.0));
        let x = run(&mut s, 0, 14400);
        assert!(level(&x[4850..5500]) > 0.3, "{}", level(&x[4850..5500]));
        assert!(max_step(&x[4700..]) < 0.08, "{}", max_step(&x[4700..]));
        assert_eq!((x[9700], s.active_voices()), (0.0, 0));
    }
}
