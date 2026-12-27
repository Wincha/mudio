//! Lo que suena fuera del motor: un plugin de la aplicación de escritorio, que lleva otro proceso. Aquí es un instrumento o un efecto
//! más, y su primer parámetro es el número con el que está apuntado (`seat`); los demás, el de cada mando suyo más uno, de 0 a 1.
//! Sin nadie apuntado, en un navegador por ejemplo, el instrumento calla y el efecto deja pasar.

use crate::fx::{Clock, Effect};
use crate::instrument::{Instrument, SynthNote};
use crate::slide::Slide;
use std::sync::{Arc, Mutex};

/// Lo que pasa dentro de un bloque. Una nota se conoce por `id`.
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(C, u32)]
pub enum Cue {
    On { at: u32, id: i32, note: f32, velocity: f32 },
    Off { at: u32, id: i32 },
    /// Un mando, de 0 a 1.
    Knob { at: u32, id: u32, value: f32 },
    /// Todo callado, ya.
    Hush,
}

/// Dónde va la canción.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Song {
    pub playing: bool,
    /// En negras.
    pub beats: f64,
    pub tempo: f64,
}

/// Quien hace el sonido.
pub trait Guest: Send {
    /// Muestras que tarda en salir lo que entra.
    fn latency(&self) -> usize;
    /// Cambia el bloque por lo que hace con él. Si no puede, lo dice y no toca nada.
    fn play(&mut self, l: &mut [f32], r: &mut [f32], cues: &[Cue], song: Song) -> bool;
}

type Seat = Arc<Mutex<dyn Guest>>;
static SEATS: Mutex<Vec<(usize, Seat)>> = Mutex::new(Vec::new());

/// Apunta a uno, antes de decirle al motor su número.
pub fn seat(number: usize, guest: impl Guest + 'static) {
    if let Ok(mut all) = SEATS.lock() {
        all.retain(|s| s.0 != number);
        all.push((number, Arc::new(Mutex::new(guest))));
    }
}
pub fn leave(number: usize) {
    // Lo que tarde en soltarse, sin nadie esperando.
    let _gone = SEATS.lock().ok().and_then(|mut all| all.iter().position(|s| s.0 == number).map(|i| all.swap_remove(i)));
}
fn find(number: usize) -> Option<Seat> {
    SEATS.lock().ok()?.iter().find(|s| s.0 == number).map(|s| s.1.clone())
}

/// Pasos de una negra.
const BEAT: f64 = 4.0;

/// Lo común a los dos: con quién habla y lo que le va a decir.
struct Line {
    rate: f64,
    seat: usize,
    guest: Option<Seat>,
    latency: usize,
    cues: Vec<Cue>,
}

impl Line {
    fn new(rate: f64) -> Self {
        Line { rate, seat: 0, guest: None, latency: 0, cues: Vec::with_capacity(256) }
    }
    fn set(&mut self, param: usize, value: f64) {
        if param > 0 {
            // De un mando que se mueve varias veces antes de un bloque vale lo último.
            let id = (param - 1) as u32;
            self.cues.retain(|c| !matches!(c, Cue::Knob { id: other, .. } if *other == id));
            return self.cues.push(Cue::Knob { at: 0, id, value: value as f32 });
        }
        if self.guest.is_none() || self.seat != value as usize {
            self.seat = value as usize;
            self.guest = find(self.seat);
        }
        // Puede haber cambiado: el plugin lo dice, y la página vuelve a mandar su número.
        self.latency = self.guest.as_ref().and_then(|g| g.lock().ok().map(|g| g.latency())).unwrap_or(0);
    }
    fn play(&mut self, l: &mut [f32], r: &mut [f32], clock: Clock) -> bool {
        let song = Song {
            playing: clock.step.is_finite(),
            beats: if clock.step.is_finite() { clock.step / BEAT } else { 0.0 },
            tempo: if clock.step_frames > 0.0 { 60.0 * self.rate / (clock.step_frames * BEAT) } else { 120.0 },
        };
        let played = self.guest.as_ref().is_some_and(|g| g.lock().is_ok_and(|mut g| g.play(l, r, &self.cues, song)));
        self.cues.clear();
        played
    }
}

/// Un plugin que transforma lo que entra.
pub struct GuestEffect {
    line: Line,
    clock: Clock,
}

impl GuestEffect {
    pub fn new(rate: f64) -> Self {
        GuestEffect { line: Line::new(rate), clock: Clock::STOPPED }
    }
}

impl Effect for GuestEffect {
    fn set(&mut self, param: usize, value: f64) {
        self.line.set(param, value);
    }
    fn clock(&mut self, clock: Clock) {
        // Parada, el tempo sigue siendo el que era.
        let step_frames = if clock.step_frames > 0.0 { clock.step_frames } else { self.clock.step_frames };
        self.clock = Clock { step_frames, ..clock };
    }
    fn latency(&self) -> usize {
        self.line.latency
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.line.play(l, r, self.clock);
    }
    fn reset(&mut self) {}
}

struct Held {
    id: f64,
    number: i32,
    note: f32,
    velocity: f32,
    /// Frames en que empieza y acaba.
    from: f64,
    to: f64,
    started: bool,
}

/// Segundos callado, sin ninguna tecla, hasta dejar de llamarlo: su delay puede seguir.
const IDLE: f64 = 5.0;
const SILENCE: f32 = 1e-6;

/// Un plugin que se toca.
pub struct GuestInstrument {
    line: Line,
    tune: f64,
    step_frames: f64,
    held: Vec<Held>,
    count: i32,
    gains: [f32; 2],
    targets: [f32; 2],
    gain_step: f32,
    now: f64,
    quiet: f64,
    /// Donde se calcula, para sumarlo después con su volumen.
    sound: [Vec<f32>; 2],
}

impl GuestInstrument {
    pub fn new(rate: f64) -> Self {
        GuestInstrument {
            line: Line::new(rate), tune: 0.0, step_frames: 0.0, held: Vec::with_capacity(128), count: 0, gains: [0.0; 2], targets: [0.0; 2],
            gain_step: (1.0 - (-1.0 / (0.01 * rate)).exp()) as f32, now: 0.0, quiet: f64::INFINITY, sound: [vec![0.0; crate::MAX_BLOCK], vec![0.0; crate::MAX_BLOCK]],
        }
    }
    fn frame(&self, when: f64) -> f64 {
        (when * self.line.rate).round().max(self.now)
    }
}

impl Instrument for GuestInstrument {
    fn set_param(&mut self, param: usize, value: f64) {
        self.line.set(param, value);
    }
    fn set_tune(&mut self, semitones: f64) {
        self.tune = semitones;
    }
    fn set_tempo(&mut self, step_seconds: f64) {
        self.step_frames = step_seconds * self.line.rate;
    }
    fn set_gains(&mut self, left: f32, right: f32) {
        self.targets = [left, right];
        if self.quiet >= IDLE {
            self.gains = self.targets;
        }
    }
    fn note_on(&mut self, n: &SynthNote) {
        let from = self.frame(n.when);
        self.count = (self.count + 1) & i32::MAX;
        self.held.push(Held {
            id: n.id, number: self.count, note: (n.note + self.tune) as f32, velocity: n.velocity.clamp(0.0, 1.0) as f32, from, to: from + (n.key * self.line.rate).round().max(1.0), started: false,
        });
    }
    fn note_off(&mut self, id: f64, when: f64) {
        let at = self.frame(when);
        for h in self.held.iter_mut().filter(|h| h.id == id) {
            h.to = h.to.min(at.max(h.from + 1.0));
        }
    }
    /// Un plugin no sabe cortar en seco: se sueltan sus teclas.
    fn cut(&mut self, when: f64) {
        let at = self.frame(when);
        for h in self.held.iter_mut().filter(|h| h.from < at) {
            h.to = h.to.min(at);
        }
    }
    fn stop_all(&mut self) {
        self.held.clear();
        self.line.cues.push(Cue::Hush);
    }
    /// Todavía no: cada plugin entiende a su manera que una nota cambie de tono.
    fn slide(&mut self, _slide: &mut Slide, _now: f64) {}
    fn process(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) {
        let frames = l.len().min(crate::MAX_BLOCK);
        let end = frame + frames as f64;
        self.now = end;
        let cues = &mut self.line.cues;
        let at = |x: f64| (x - frame).max(0.0) as u32;
        self.held.retain_mut(|h| {
            if !h.started && h.from < end {
                h.started = true;
                cues.push(Cue::On { at: at(h.from), id: h.number, note: h.note, velocity: h.velocity });
            }
            let over = h.to < end;
            if h.started && over {
                cues.push(Cue::Off { at: at(h.to), id: h.number });
            }
            !over
        });
        // En su sitio: los hay que las leen seguidas.
        cues.sort_by_key(|c| match c {
            Cue::Hush => (0, 0),
            // Antes la que acaba: si vuelve a sonar la misma nota, los hay que soltarían la nueva.
            Cue::Off { at, .. } => (*at, 1),
            Cue::Knob { at, .. } => (*at, 2),
            Cue::On { at, .. } => (*at, 3),
        });
        if !cues.is_empty() || self.held.iter().any(|h| h.started) {
            self.quiet = 0.0;
        } else if self.quiet >= IDLE {
            return;
        }
        let mut clock = song_clock(frame);
        if clock.step_frames <= 0.0 {
            clock.step_frames = self.step_frames;
        }
        let [a, b] = &mut self.sound;
        let (a, b) = (&mut a[..frames], &mut b[..frames]);
        a.fill(0.0);
        b.fill(0.0);
        if !self.line.play(a, b, clock) {
            return;
        }
        let peak = a.iter().chain(&*b).fold(0f32, |m, x| m.max(x.abs()));
        self.quiet = if peak > SILENCE { 0.0 } else { self.quiet + frames as f64 / self.line.rate };
        for ((out, sound), (gain, target)) in [l, r].into_iter().zip([a, b]).zip(self.gains.iter_mut().zip(self.targets)) {
            for (out, x) in out.iter_mut().zip(sound) {
                *gain += (target - *gain) * self.gain_step;
                *out += *x * *gain;
            }
            if (target - *gain).abs() < 1e-5 {
                *gain = target;
            }
        }
    }
}

/// Dónde va la canción en el bloque que se calcula, y el frame en que empieza: los instrumentos no lo reciben de otra manera.
static CLOCK: Mutex<(f64, Clock)> = Mutex::new((0.0, Clock::STOPPED));

pub fn set_clock(frame: f64, clock: Clock) {
    if let Ok(mut now) = CLOCK.lock() {
        *now = (frame, clock);
    }
}
fn song_clock(frame: f64) -> Clock {
    let (start, clock) = CLOCK.lock().map_or((0.0, Clock::STOPPED), |c| *c);
    if clock.step_frames > 0.0 { Clock { step: clock.step + (frame - start) / clock.step_frames, ..clock } } else { clock }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{Sender, channel};

    /// Da el doble de lo que entra, más lo que valga su último mando, y cuenta lo que le dicen.
    struct Echo {
        said: Sender<(Vec<Cue>, Song)>,
        add: f32,
        late: usize,
    }
    impl Guest for Echo {
        fn latency(&self) -> usize {
            self.late
        }
        fn play(&mut self, l: &mut [f32], r: &mut [f32], cues: &[Cue], song: Song) -> bool {
            for c in cues {
                if let Cue::Knob { value, .. } = c {
                    self.add = *value;
                }
            }
            self.said.send((cues.to_vec(), song)).unwrap();
            l.iter_mut().chain(r).for_each(|x| *x = 2.0 * *x + self.add);
            true
        }
    }

    #[test]
    fn an_effect_goes_through_whoever_is_seated() {
        let (said, heard) = channel();
        let mut e = GuestEffect::new(48000.0);
        let run = |e: &mut GuestEffect| {
            let (mut l, mut r) = ([0.5; 8], [0.25; 8]);
            e.process(&mut l, &mut r);
            (l[7], r[7])
        };
        // Sin nadie deja pasar, y sigue preguntando cada vez que se le dice el número.
        e.set(0, 1001.0);
        assert_eq!((run(&mut e), e.latency()), ((0.5, 0.25), 0));
        seat(1001, Echo { said, add: 0.0, late: 64 });
        e.set(0, 1001.0);
        e.clock(Clock { step: 6.0, step_frames: 6000.0 });
        assert_eq!((run(&mut e), e.latency()), ((1.0, 0.5), 64));
        assert_eq!(heard.recv().unwrap(), (vec![], Song { playing: true, beats: 1.5, tempo: 120.0 }));
        // Un mando movido dos veces va una, con lo último.
        e.set(8, 0.1);
        e.set(8, 0.5);
        assert_eq!(run(&mut e), (1.5, 1.0));
        assert_eq!(heard.recv().unwrap().0, [Cue::Knob { at: 0, id: 7, value: 0.5 }]);
        leave(1001);
        assert!(find(1001).is_none());
    }

    #[test]
    fn an_instrument_gets_its_notes_in_place() {
        let (said, heard) = channel();
        seat(1002, Echo { said, add: 0.5, late: 0 });
        let mut i = GuestInstrument::new(1000.0);
        i.set_param(0, 1002.0);
        i.set_gains(1.0, 0.5);
        i.set_tune(0.5);
        let mut frame = 0.0;
        let mut block = |i: &mut GuestInstrument| {
            let (mut l, mut r) = ([0.0; 100], [0.0; 100]);
            i.process(&mut l, &mut r, frame);
            frame += 100.0;
            (l[99], r[99])
        };
        // Sin nada que tocar ni se le llama.
        assert_eq!(block(&mut i), (0.0, 0.0));
        assert!(heard.try_recv().is_err());
        i.note_on(&SynthNote { id: 1.0, when: 0.130, key: 0.1, note: 60.0, velocity: 0.8, pan: 0.0, say: 0.0 });
        i.note_on(&SynthNote { id: 2.0, when: 0.110, key: f64::INFINITY, note: 64.0, velocity: 1.0, pan: 0.0, say: 0.0 });
        assert_eq!(block(&mut i), (0.5, 0.25));
        let on = |at, id, note, velocity| Cue::On { at, id, note, velocity };
        assert_eq!(heard.recv().unwrap().0, [on(10, 2, 64.5, 1.0), on(30, 1, 60.5, 0.8)]);
        block(&mut i);
        assert_eq!(heard.recv().unwrap().0, [Cue::Off { at: 30, id: 1 }]);
        i.note_off(2.0, 0.0);
        block(&mut i);
        assert_eq!(heard.recv().unwrap().0, [Cue::Off { at: 0, id: 2 }]);
        i.stop_all();
        block(&mut i);
        assert_eq!(heard.recv().unwrap().0, [Cue::Hush]);
        leave(1002);
    }
}
