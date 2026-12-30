//! Lo que hay entre la página y el motor, sea el hilo de audio de un navegador o el de la aplicación de escritorio: los mensajes
//! que son del mixer y no de un canal, y lo que hay que contarle a la página: niveles, medidores, lo que se graba…
//!
//! Los partes salen como los mensajes entran: números seguidos y, aparte, el audio que lleven. Los lee `engines/link.ts`.

use crate::fx::SCOPE;
use crate::mixer::TRACKS;

/// Mensajes de todo, detrás de los de `conductor.rs`. Los números, los mismos que `MAIL` de `mail.ts`.
pub const OPEN: usize = 16;
pub const PING: usize = 17;
const TRACK: usize = 18;
const SENDS: usize = 19;
const EFFECT: usize = 20;
const SWAP: usize = 21;
const VOLUME: usize = 22;
const METERS: usize = 23;
const SCOPES: usize = 24;
const WATCH: usize = 25;
const INPUTS: usize = 26;
const CAPTURE: usize = 27;
const TAPE: usize = 28;
const PRECISION: usize = 29;
const ASIDE: usize = 30;
const SPLIT: usize = 31;

/// Los partes, como `REPORT` de `mail.ts`.
#[derive(Clone, Copy)]
pub enum Report {
    /// Ha llegado todo lo anterior. A quien preguntó: un canal o, con -1, el mixer.
    Pong,
    /// Un canal que ha acabado de cerrarse.
    Closed,
    /// La hora, los dos lados de la general y, de cada pista que suene, su número y sus dos lados.
    Levels,
    /// De cada medidor que se ve: pista, ranura y lo que ha bajado la señal, en dB.
    Meters,
    /// Muestras que tarda en salir lo que toca un canal.
    Latency,
    /// Lo que cuesta calcular el audio, sobre lo que dura.
    Load,
    /// Lo último de un analizador: pista, ranura y frame.
    Scope,
    /// Lo que se graba de la entrada, con su frame, y de la salida.
    Input,
    Output,
    /// Ya no queda nada de lo que se grababa de cada una.
    Captured,
    Taped,
}

/// Cada cuántos segundos se manda el nivel: una vez por fotograma.
const EVERY: f64 = 1.0 / 60.0;
/// Cada cuántos se dice lo que cuesta calcular.
const LOAD_EVERY: f64 = 0.5;
/// Frames de cada trozo de lo que se graba: unos 85 ms.
const CHUNK: usize = 4096;
/// Por debajo no se avisa: es silencio para el medidor.
const SILENCE: f32 = 0.001;

/// Lo que se está grabando, hasta llenar un trozo.
#[derive(Default)]
struct Take {
    on: bool,
    frame: f64,
    sides: [Vec<f32>; 2],
}

impl Take {
    fn add(&mut self, frame: f64, l: &[f32], r: &[f32]) {
        if self.sides[0].is_empty() {
            self.frame = frame;
        }
        self.sides[0].extend_from_slice(l);
        self.sides[1].extend_from_slice(r);
    }
    fn full(&self, frames: usize) -> bool {
        self.sides[0].len() + frames > CHUNK
    }
}

/// Lo que se manda a la página: números y audio.
#[derive(Default)]
pub struct Outbox {
    pub numbers: Vec<f64>,
    pub samples: Vec<f32>,
}

impl Outbox {
    /// Cada uno: qué es, cuántos números y cuántas muestras, y los números.
    pub fn tell(&mut self, kind: Report, numbers: &[f64], samples: &[&[f32]]) {
        let count: usize = samples.iter().map(|s| s.len()).sum();
        self.numbers.extend([kind as usize as f64, numbers.len() as f64, count as f64]);
        self.numbers.extend_from_slice(numbers);
        samples.iter().for_each(|s| self.samples.extend_from_slice(s));
    }
    pub fn clear(&mut self) {
        self.numbers.clear();
        self.samples.clear();
    }
}

pub struct Host {
    rate: f64,
    pub out: Outbox,
    watched: bool,
    /// Los medidores de efectos que se ven, y los analizadores: pista y ranura de cada uno.
    meters: Vec<(usize, usize)>,
    scopes: Vec<(usize, usize)>,
    /// Las pistas que escuchan la entrada de audio, y qué lado: 1 los dos, 2 el izquierdo, 3 el derecho.
    inputs: Vec<(usize, usize)>,
    /// Lo que ha entrado en el bloque.
    pub input: [Vec<f32>; 2],
    take: Take,
    tape: Take,
    /// El frame en que se mandó lo último, y el retraso que se dijo.
    reported: f64,
    latency: usize,
    /// Milisegundos calculando, y frames, desde la última vez que se dijo.
    busy: f64,
    worked: f64,
    levels: Vec<f64>,
}

fn pairs(x: &[f64]) -> Vec<(usize, usize)> {
    x.chunks_exact(2).map(|p| (p[0] as usize, p[1] as usize)).collect()
}

impl Host {
    pub fn new(rate: f64, max_block: usize) -> Self {
        Host {
            rate, watched: false, meters: Vec::new(), scopes: Vec::new(), inputs: Vec::new(), input: [vec![0.0; max_block], vec![0.0; max_block]],
            out: Outbox { numbers: Vec::with_capacity(4096), samples: Vec::with_capacity(8 * CHUNK) },
            take: Take::default(), tape: Take::default(), reported: 0.0, latency: 0, busy: 0.0, worked: 0.0, levels: Vec::with_capacity(3 * TRACKS),
        }
    }

    /// Un mensaje de los de aquí. Contesta si ha cambiado algo que puede estar moviéndose solo: con `true`, hay que volver a
    /// ponerlo encima.
    pub fn command(&mut self, kind: usize, x: &[f64]) -> Option<bool> {
        let at = |i: usize| x.get(i).copied().unwrap_or(0.0);
        let n = |i: usize| at(i) as usize;
        match kind {
            TRACK => {
                crate::set_track(n(0), at(1) as f32, at(2) as f32, at(3) as f32, at(4) as f32);
                return Some(true);
            }
            SENDS => {
                crate::clear_sends(n(0));
                x.get(1..).unwrap_or(&[]).chunks_exact(2).for_each(|s| crate::set_send(n(0), s[0] as usize, s[1] as f32));
            }
            EFFECT => {
                crate::set_effect(n(0), n(1), n(2));
                x.iter().skip(4).enumerate().for_each(|(i, v)| crate::set_effect_param(n(0), n(1), i, *v));
                crate::set_effect_wet(n(0), n(1), at(3) as f32);
                return Some(true);
            }
            SWAP => {
                crate::swap_effects(n(0), n(1), n(2));
                return Some(false);
            }
            VOLUME => {
                crate::set_main_volume(at(0) as f32);
                return Some(false);
            }
            PRECISION => crate::resample::choose(n(0)),
            ASIDE => crate::listen_aside(at(0) != 0.0),
            SPLIT => crate::split_click(at(0) != 0.0),
            PING => {
                self.tell_latency();
                self.pong(-1.0);
            }
            METERS => {
                let slots = pairs(x);
                // Lo mismo, solo en los que se empiezan a mirar.
                for &(track, slot) in slots.iter().filter(|s| !self.meters.contains(s)) {
                    crate::take_meter(track, slot);
                }
                self.meters = slots;
            }
            SCOPES => self.scopes = pairs(x),
            INPUTS => self.inputs = pairs(x),
            WATCH => {
                self.watched = at(0) != 0.0;
                // Los picos se juntan aunque nadie mire: lo que sonó antes no se enseña.
                for track in 1..TRACKS {
                    for side in [0, 1] {
                        crate::take_track_peak(track, side);
                    }
                }
            }
            CAPTURE => {
                self.take.on = at(0) != 0.0;
                if !self.take.on {
                    self.send_take();
                    self.out.tell(Report::Captured, &[], &[]);
                }
            }
            TAPE => {
                // Pedirlo otra vez entrega lo que haya sin dejar de grabar.
                let was = std::mem::replace(&mut self.tape.on, at(0) != 0.0);
                if was || !self.tape.on {
                    self.send_tape();
                    self.out.tell(Report::Taped, &[], &[]);
                }
            }
            _ => {}
        }
        None
    }

    pub fn pong(&mut self, who: f64) {
        self.out.tell(Report::Pong, &[who], &[]);
    }

    pub fn closed(&mut self, channel: usize) {
        self.out.tell(Report::Closed, &[channel as f64], &[]);
    }

    /// Lo que entra, que está en `input`, a las pistas que lo escuchan. Sin `sound`, no hay nada conectado.
    pub fn hear(&mut self, frame: f64, frames: usize, sound: bool) {
        if self.take.on {
            // Sin nada conectado no se manda nada: será silencio.
            if sound {
                self.take.add(frame, &self.input[0][..frames], &self.input[1][..frames]);
            }
            if !sound || self.take.full(frames) {
                self.send_take();
            }
        }
        if !sound {
            return;
        }
        for &(track, side) in &self.inputs {
            let [l, r] = &self.input;
            crate::mix_into(track, &(if side == 3 { r } else { l })[..frames], &(if side == 2 { l } else { r })[..frames]);
        }
    }

    /// Con el bloque hecho, lo que haya que contar.
    pub fn end(&mut self, frame: f64, frames: usize) {
        self.tell_latency();
        if self.tape.on {
            let [l, r] = crate::made(frames);
            self.tape.add(frame, l, r);
            if self.tape.full(frames) {
                self.send_tape();
            }
        }
        if frame - self.reported >= EVERY * self.rate {
            self.reported = frame;
            self.report(frame);
        }
    }

    /// Lo que se ha tardado en hacer un bloque de `frames`, en ms.
    pub fn load(&mut self, ms: f64, frames: usize) {
        self.busy += ms;
        self.worked += frames as f64;
        if self.worked >= LOAD_EVERY * self.rate {
            let load = self.busy / (self.worked / self.rate * 1000.0);
            (self.busy, self.worked) = (0.0, 0.0);
            self.out.tell(Report::Load, &[load], &[]);
        }
    }

    /// Avisa si cambia: también puede hacerlo un mando grabado.
    fn tell_latency(&mut self) {
        let latency = crate::mix_latency();
        if latency != self.latency {
            self.latency = latency;
            self.out.tell(Report::Latency, &[latency as f64], &[]);
        }
    }

    fn send_take(&mut self) {
        let Take { frame, sides: [l, r], .. } = &mut self.take;
        if !l.is_empty() {
            self.out.tell(Report::Input, &[*frame], &[l, r]);
            l.clear();
            r.clear();
        }
    }

    fn send_tape(&mut self) {
        let Take { sides: [l, r], .. } = &mut self.tape;
        if !l.is_empty() {
            self.out.tell(Report::Output, &[], &[l, r]);
            l.clear();
            r.clear();
        }
    }

    fn report(&mut self, frame: f64) {
        let [l, r] = [0, 1].map(crate::take_peak);
        let mut any = l.max(r) > SILENCE;
        self.levels.clear();
        self.levels.extend([frame / self.rate, l as f64, r as f64]);
        if self.watched {
            // Todas, aunque no les llegue nada: puede sonar la cola de un efecto.
            for track in 1..TRACKS {
                let [l, r] = [0, 1].map(|side| crate::take_track_peak(track, side));
                if l.max(r) > SILENCE {
                    self.levels.extend([track as f64, l as f64, r as f64]);
                    any = true;
                }
            }
        }
        if any {
            self.out.tell(Report::Levels, &self.levels, &[]);
        }
        // Siempre, aunque no suene nada: así vuelven a cero.
        if !self.meters.is_empty() {
            self.levels.clear();
            for &(track, slot) in &self.meters {
                self.levels.extend([track as f64, slot as f64, crate::take_meter(track, slot) as f64]);
            }
            self.out.tell(Report::Meters, &self.levels, &[]);
        }
        for &(track, slot) in &self.scopes {
            if let Some(x) = crate::scope_of(track, slot) {
                debug_assert_eq!(x.len(), 2 * SCOPE);
                self.out.tell(Report::Scope, &[track as f64, slot as f64, frame], &[x]);
            }
        }
    }
}
