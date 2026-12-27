//! Quien dirige: qué canal toca qué en cada bloque, lo que se corta, los mandos que se mueven solos y la mezcla. El motor hace el
//! sonido; el anfitrión solo pasa mensajes (`command`), pide bloques (`conduct`, `conduct_end`) y copia la salida.
//!
//! Los mensajes son números seguidos, con el orden que dice cada `read`. Los escribe `engines/mail.ts`.

mod clock;
mod moves;
mod sequencer;

use clock::LiveClock;
use moves::{Automation, Follow, MOVE, Order, read_follows, run_follows};
use sequencer::{Hit, NOTE, Segment, Sequence, Sequencer};

use crate::mixer::{SLOTS, TRACKS};

/// Nota en la que un instrumento suena sin transponer.
const ROOT: f64 = 60.0;
/// Donde empieza el primer trozo de un sample troceado, C5. Como `SLICE_ROOT` en `slicer.ts`.
const SLICE_ROOT: f64 = 60.0;
/// Segundos que se espera al fundido antes de cerrar un canal.
const CLOSING: f64 = 0.05;
/// Vuelta que nunca se repite, en pasos.
const ENDLESS: f64 = 1e9;
/// Números de cada clip: inicio, lo que se salta, lo que dura, ganancia, los dos fundidos, lo que llevaba y lo que dura entero.
const CLIP: usize = 8;

/// Lee números seguidos. Al acabarse da ceros: un mensaje corto no puede romper el audio.
struct Reader<'a>(&'a [f64]);

impl<'a> Reader<'a> {
    fn next(&mut self) -> f64 {
        let Some((first, rest)) = self.0.split_first() else { return 0.0 };
        self.0 = rest;
        *first
    }
    fn on(&mut self) -> bool {
        self.next() != 0.0
    }
    fn take(&mut self, n: usize) -> &'a [f64] {
        let (some, rest) = self.0.split_at(n.min(self.0.len()));
        self.0 = rest;
        some
    }
}

/// Espera, ataque, aguante, caída, sostén y soltar. Con `tempo`, los tiempos van en negras.
#[derive(Clone, Copy, Default)]
struct Envelope {
    times: [f64; 6],
    tempo: bool,
}

const SUSTAIN: usize = 4;

impl Envelope {
    fn read(r: &mut Reader) -> Self {
        Envelope { times: std::array::from_fn(|_| r.next()), tempo: r.on() }
    }
    /// En segundos. Las cuentas, las de `toSteps` en `envelope.ts`.
    fn seconds(&self, step_seconds: f64) -> [f64; 6] {
        if !self.tempo {
            return self.times;
        }
        std::array::from_fn(|i| {
            if i == SUSTAIN {
                return self.times[i];
            }
            let steps = self.times[i] * 4.0;
            step_seconds * if steps < 4.0 { sequencer::round(steps * 4.0) / 4.0 } else { sequencer::round(steps) }
        })
    }
}

/// Una nota del sampler, con lo que no depende de cuándo se toca.
#[derive(Clone, Copy, Default)]
struct Spec {
    id: f64,
    duration: f64,
    note: f64,
    root: f64,
    velocity: f64,
    start: f64,
    end: f64,
    key: f64,
    gated: bool,
    declick: f64,
    declick_in: f64,
    bleed: bool,
    envelope: Envelope,
}

impl Spec {
    fn read(r: &mut Reader) -> Self {
        Spec {
            id: r.next(), duration: r.next(), note: r.next(), root: r.next(), velocity: r.next(), start: r.next(), end: r.next(), key: r.next(),
            gated: r.on(), declick: r.next(), declick_in: r.next(), bleed: r.on(), envelope: Envelope::read(r),
        }
    }
}

/// Lo que se toca: cuándo, cuánto dura la tecla y cómo.
struct Play {
    when: f64,
    key: f64,
    note: f64,
    velocity: f64,
    pan: f64,
    say: f64,
}

/// Los ajustes de un canal que se oyen también en lo que ya suena.
#[derive(Default)]
struct Params {
    end: f64,
    gated: bool,
    envelope: Envelope,
    tensions: [f64; 3],
    from: f64,
    to: f64,
    looped: bool,
    slices: Vec<f64>,
}

/// Un canal: sus notas, sus clips y sus mandos.
struct Part {
    index: usize,
    /// Entrada del mezclador a la que va.
    track: usize,
    close: f64,
    notes: Sequencer,
    /// Los clips de audio de la vuelta, y lo que ya había empezado donde se empieza, que suena una vez.
    clips: Sequencer,
    resumed: Sequencer,
    step: Option<Spec>,
    /// Número del instrumento, si el canal toca uno en vez de su sample.
    synth: Option<usize>,
    gains: [f64; 2],
    /// La nota base, con el afinado ya restado.
    root: f64,
    /// Lo que dura un paso. Parado, lo último que se supo.
    step_seconds: f64,
    cut: bool,
    last_cut: f64,
    /// Grupo que corta cada nota, y el que corta a este canal.
    cut_group: f64,
    cut_by: f64,
    polyphony: usize,
    params: Option<Params>,
    automation: Automation,
    follows: Vec<Follow>,
    /// Ha llegado algo que puede haber movido un mando de los que siguen a un modulador.
    touched: bool,
    bend: f64,
    muted: bool,
}

impl Part {
    fn new(index: usize, rate: f64) -> Self {
        Part {
            index, track: 0, close: f64::INFINITY, notes: Sequencer::new(rate), clips: Sequencer::new(rate), resumed: Sequencer::new(rate),
            step: None, synth: None, gains: [1.0; 2], root: ROOT, step_seconds: 15.0 / 130.0, cut: false, last_cut: -1.0, cut_group: 0.0, cut_by: 0.0,
            polyphony: 0, params: None, automation: Automation::new(rate), follows: Vec::new(), touched: false, bend: 0.0, muted: false,
        }
    }

    fn select(&self) {
        crate::select_channel(self.index);
    }

    /// Da esas órdenes al motor. El canal tiene que estar elegido.
    fn obey(&mut self, orders: &[Order]) {
        for &Order { op, a, b, .. } in orders {
            match op {
                moves::GAINS => {
                    self.gains = [a, b];
                    crate::set_gains(a as f32, b as f32);
                }
                moves::SYNTH => crate::synth_param(a as usize, b),
                moves::SHAPE => crate::sampler_param(a as usize, b),
                moves::MUTE => self.muted = a != 0.0,
                moves::BEND if a != self.bend => {
                    self.bend = a;
                    self.tune();
                }
                _ => {}
            }
        }
    }

    /// Está dentro de la zona de teclas. Lo de fuera ni suena ni corta.
    fn sounds(&self, note: f64) -> bool {
        self.params.as_ref().is_none_or(|p| note >= p.from && note <= p.to)
    }

    /// Pone la nota base, con lo que la desvíen. También cambia lo que está sonando.
    fn tune(&self) {
        crate::synth_tune(ROOT - self.root + self.bend);
        let Some(p) = &self.params else { return };
        let [delay, attack, hold, decay, sustain, release] = p.envelope.seconds(self.step_seconds);
        crate::set_tension(p.tensions[0], p.tensions[1], p.tensions[2]);
        crate::set_params(self.root - self.bend, p.end, delay, attack, hold, decay, sustain, release, f64::from(p.gated));
    }

    fn set_tempo(&mut self, step_seconds: f64) {
        if step_seconds == self.step_seconds {
            return;
        }
        self.step_seconds = step_seconds;
        crate::synth_tempo(step_seconds);
        if self.params.as_ref().is_some_and(|p| p.envelope.tempo) {
            self.tune();
        }
    }

    /// Deja lo que no es un ajuste como si nada se moviera solo. Lo demás lo vuelve a mandar la interfaz.
    fn settle(&mut self) {
        self.muted = false;
        if self.bend != 0.0 {
            self.bend = 0.0;
            self.tune();
        }
    }

    /// El sample, de `start` a `end`.
    fn sound(&self, n: &Spec, p: &Play) {
        let [delay, attack, hold, decay, sustain, release] = n.envelope.seconds(self.step_seconds);
        crate::note_on(n.id, p.when, n.duration, p.note, n.root - self.bend, p.velocity, n.start, n.end, delay, attack, hold, decay, sustain, release,
            n.declick, p.pan, p.key, f64::from(n.gated), n.declick_in, f64::from(n.bleed));
    }

    /// Toca una nota, ya sin cortar a nadie.
    fn play(&self, n: &Spec, p: &Play) {
        if self.synth.is_some() {
            return crate::synth_note_on(n.id, p.when, n.duration.min(p.key), p.note, p.velocity, p.pan, p.say);
        }
        // Troceado: la nota dice qué trozo, y suena a su tono.
        let slices = self.params.as_ref().map_or(&[][..], |x| &x.slices);
        if slices.is_empty() {
            return self.sound(n, p);
        }
        let i = p.note - SLICE_ROOT;
        if i >= 0.0 && i.fract() == 0.0 && let Some(&start) = slices.get(i as usize) {
            let end = slices.get(i as usize + 1).copied().unwrap_or(n.end);
            self.sound(&Spec { start, end, ..*n }, &Play { note: n.root, ..*p });
        }
    }

    /// Un clip de audio, o lo que los calla.
    fn clip(&self, hit: &Hit, rate: f64) {
        let [_, skip, seconds, gain, fade_in, fade_out, into, whole] = self.clips_of(hit);
        let when = hit.frame / rate;
        if skip < 0.0 {
            return crate::cut(when);
        }
        let Some(n) = self.step.filter(|_| !self.muted && self.synth.is_none()) else { return };
        // De segundos que se oyen a segundos del sample.
        let speed = ((ROOT - n.root + self.bend) / 12.0).exp2();
        let start = n.start + skip * speed;
        let looped = self.params.as_ref().is_some_and(|p| p.looped);
        let end = if looped { n.end } else { n.end.min(start + seconds * speed) };
        if start >= end {
            return;
        }
        if fade_in > 0.0 || fade_out > 0.0 {
            crate::clip_fade(into, whole, fade_in, fade_out);
        }
        self.sound(&Spec { start, end, ..n }, &Play { when, key: seconds, note: ROOT, velocity: gain, pan: 0.0, say: 0.0 });
    }
    /// Los retomados llevan su lugar detrás de los de la vuelta.
    fn clips_of(&self, hit: &Hit) -> [f64; CLIP] {
        let all = &self.clips.sequence.events;
        let (from, at) = if hit.at < all.len() { (all, hit.at) } else { (&self.resumed.sequence.events, hit.at - all.len()) };
        std::array::from_fn(|i| from.get(at + i).copied().unwrap_or(0.0))
    }
}

/// Todos los canales, el mixer y lo que va con la canción.
pub struct Conductor {
    rate: f64,
    parts: Vec<Option<Part>>,
    /// Los que se han cerrado y aún no se ha dicho.
    closed: Vec<usize>,
    clock: LiveClock,
    /// El frame siguiente al último calculado.
    next: f64,
    /// Los tramos de la canción, para el reloj de los efectos. Llegan antes de tiempo: el primero es el que suena.
    segments: Vec<Segment>,
    automation: Automation,
    follows: Vec<Follow>,
    /// Las ranuras con un modulador al que siga alguien, y lo último que dio cada una.
    controllers: Vec<usize>,
    controls: Vec<f64>,
    touched: bool,
    /// Lo que va al lado izquierdo de una pista, hasta que llega lo del derecho.
    left: [f32; 2],
    /// Para no pedir memoria en cada bloque.
    orders: Vec<Order>,
    hits: Vec<Hit>,
}

/// Mensajes de un canal.
const NOTE_ON: usize = 0;
const NOTE_OFF: usize = 1;
const PARAMS: usize = 2;
const GAINS: usize = 3;
const STEPS: usize = 4;
const CLIPS: usize = 5;
const AUTOMATION: usize = 6;
const TRANSPORT: usize = 7;
const TEMPO: usize = 8;
const SHAPE: usize = 9;
const SYNTH: usize = 10;
const FOLLOW: usize = 11;
const ROUTE: usize = 12;
const STOP: usize = 13;
const CLOSE: usize = 14;
/// Y de todo: la interfaz ha tocado algo. Con un 1, además, algo que puede moverse solo.
pub const TOUCH: usize = 15;

impl Conductor {
    pub fn new(rate: f64) -> Self {
        Conductor {
            rate, parts: Vec::new(), closed: Vec::new(), clock: LiveClock::new(rate), next: 0.0, segments: Vec::new(), automation: Automation::new(rate),
            follows: Vec::new(), controllers: Vec::new(), controls: vec![f64::NAN; TRACKS * SLOTS], touched: false, left: [1.0, 0.0],
            orders: Vec::with_capacity(256), hits: Vec::with_capacity(256),
        }
    }

    pub fn open(&mut self, index: usize) {
        if self.parts.len() <= index {
            self.parts.resize_with(index + 1, || None);
        }
        self.parts[index] = Some(Part::new(index, self.rate));
    }

    /// Los que ya se han cerrado del todo, uno cada vez.
    pub fn take_closed(&mut self) -> Option<usize> {
        self.closed.pop()
    }

    /// Instante, en segundos, en que debe oírse lo pulsado a esa hora. Sin hora, el que se diga.
    fn live(&self, pressed: f64, when: f64) -> f64 {
        if pressed.is_nan() { when } else { self.clock.frame_at(pressed, self.next) / self.rate }
    }

    /// Toca en ese canal, y corta a los que tenga que cortar.
    fn play(&self, part: &Part, n: &Spec, p: &Play) {
        if !part.sounds(p.note) {
            return;
        }
        if part.cut_group > 0.0 {
            for other in self.parts.iter().flatten().chain([part]).filter(|o| o.cut_by == part.cut_group) {
                other.select();
                crate::cut(p.when);
            }
            part.select();
        }
        part.play(n, p);
    }

    /// Un mensaje para ese canal, o para todo si no hay ninguno.
    pub fn command(&mut self, index: Option<usize>, kind: usize, x: &[f64]) {
        let mut orders = std::mem::take(&mut self.orders);
        orders.clear();
        match index {
            None => {
                self.receive(kind, x, &mut orders);
                self.obey(&orders);
            }
            Some(i) => {
                // Fuera de su sitio mientras dura: así puede mirar a los demás.
                if let Some(mut part) = self.parts.get_mut(i).and_then(Option::take) {
                    part.select();
                    self.tell(&mut part, kind, x, &mut orders);
                    part.obey(&orders);
                    self.parts[i] = Some(part);
                }
            }
        }
        self.orders = orders;
    }

    fn tell(&self, part: &mut Part, kind: usize, x: &[f64], orders: &mut Vec<Order>) {
        let mut r = Reader(x);
        part.touched = true;
        match kind {
            NOTE_ON => {
                let (pressed, when) = (r.next(), r.next());
                let n = Spec::read(&mut r);
                let when = self.live(pressed, when);
                self.play(part, &n, &Play { when, key: n.key, note: n.note, velocity: n.velocity, pan: 0.0, say: 0.0 });
            }
            NOTE_OFF => {
                let (pressed, id) = (r.next(), r.next());
                crate::note_off(id, self.live(pressed, 0.0));
            }
            PARAMS => {
                part.root = r.next();
                let (end, gated, envelope) = (r.next(), r.on(), Envelope::read(&mut r));
                let tensions = std::array::from_fn(|_| r.next());
                part.polyphony = r.next() as usize;
                (part.cut_group, part.cut_by) = (r.next(), r.next());
                let (from, to) = (r.next(), r.next());
                let mode = r.next() as usize;
                crate::set_polyphony(part.polyphony);
                crate::set_loop(mode, r.next(), r.next(), r.next());
                part.params = Some(Params { end, gated, envelope, tensions, from, to, looped: mode > 0, slices: r.0.to_vec() });
                part.tune();
            }
            GAINS => {
                part.gains = [r.next(), r.next()];
                crate::set_gains(part.gains[0] as f32, part.gains[1] as f32);
                part.automation.again(orders);
            }
            STEPS => {
                let (length, offset, seed) = (r.next(), r.next(), r.next());
                part.cut = r.on();
                part.step = Some(Spec::read(&mut r));
                part.notes.sequence = Sequence { events: r.0.to_vec(), stride: NOTE, length, offset, seed: Some(seed) };
            }
            CLIPS => {
                let (length, offset, count) = (r.next(), r.next(), r.next());
                part.clips.sequence = Sequence { events: r.take(count as usize).to_vec(), stride: CLIP, length, offset, seed: None };
                part.resumed.sequence = Sequence { events: r.0.to_vec(), stride: CLIP, length: ENDLESS, offset: 0.0, seed: None };
            }
            AUTOMATION => {
                let (length, offset) = (r.next(), r.next());
                part.settle();
                part.automation.set(Sequence { events: r.0.to_vec(), stride: MOVE, length, offset, seed: None }, orders);
            }
            TRANSPORT => {
                let segment = read_segment(&mut r);
                part.automation.follow(segment, orders);
                part.obey(orders);
                orders.clear();
                let players = [&mut part.notes, &mut part.clips, &mut part.resumed];
                if let Some(s) = segment {
                    players.into_iter().for_each(|p| p.add(s));
                    part.set_tempo(s.step_seconds);
                } else {
                    players.into_iter().for_each(Sequencer::stop);
                    crate::stop_all();
                    part.settle();
                }
            }
            TEMPO => part.set_tempo(r.next()),
            SHAPE => {
                x.iter().enumerate().for_each(|(i, v)| crate::sampler_param(i, *v));
                part.automation.again(orders);
            }
            SYNTH => {
                let kind = (!x.is_empty()).then(|| r.next() as usize);
                if kind != part.synth {
                    crate::stop_all();
                }
                if let Some(k) = kind.filter(|_| kind != part.synth) {
                    crate::synth_init(k);
                    crate::set_polyphony(part.polyphony);
                    crate::set_gains(part.gains[0] as f32, part.gains[1] as f32);
                    crate::synth_tune(ROOT - part.root + part.bend);
                    crate::synth_tempo(part.step_seconds);
                }
                part.synth = kind;
                r.0.iter().enumerate().for_each(|(i, v)| crate::synth_param(i, *v));
                part.automation.again(orders);
            }
            FOLLOW => part.follows = read_follows(x),
            ROUTE => part.track = r.next() as usize,
            STOP => crate::stop_all(),
            CLOSE => {
                crate::stop_all();
                part.close = self.next + CLOSING * self.rate;
            }
            _ => {}
        }
    }

    fn receive(&mut self, kind: usize, x: &[f64], orders: &mut Vec<Order>) {
        let mut r = Reader(x);
        self.touched = true;
        match kind {
            AUTOMATION => {
                let (length, offset) = (r.next(), r.next());
                self.automation.set(Sequence { events: r.0.to_vec(), stride: MOVE, length, offset, seed: None }, orders);
            }
            FOLLOW => {
                let count = r.next() as usize;
                self.controllers = r.take(count).iter().map(|x| *x as usize).collect();
                self.follows = read_follows(r.0);
                self.controls.fill(f64::NAN);
            }
            TRANSPORT => {
                let segment = read_segment(&mut r);
                self.automation.follow(segment, orders);
                match segment {
                    Some(s) => self.segments.push(s),
                    None => self.segments.clear(),
                }
            }
            TOUCH if r.on() => self.automation.again(orders),
            _ => {}
        }
    }

    /// Las órdenes del mixer.
    fn obey(&mut self, orders: &[Order]) {
        for &Order { op, a, b, c } in orders {
            let (track, slot) = (a as usize / SLOTS, a as usize % SLOTS);
            match op {
                moves::TRACK_LEFT => self.left = [b as f32, c as f32],
                moves::TRACK_RIGHT => crate::set_track(a as usize, self.left[0], self.left[1], b as f32, c as f32),
                moves::EFFECT => crate::set_effect_param(track, slot, b as usize, c),
                moves::WET => crate::set_effect_wet(track, slot, b as f32),
                moves::VOLUME => crate::set_main_volume(a as f32),
                _ => {}
            }
        }
    }

    /// Prepara lo que empieza en el bloque en ese canal.
    fn schedule(&mut self, i: usize, frame: f64, frames: usize) {
        let Some(mut part) = self.parts[i].take() else { return };
        part.select();
        let mut orders = std::mem::take(&mut self.orders);
        orders.clear();
        part.automation.process(frame, frames, &mut orders);
        part.obey(&orders);
        orders.clear();
        run_follows(&mut part.follows, &self.controls, std::mem::take(&mut part.touched), &mut orders);
        part.obey(&orders);
        self.orders = orders;

        let mut hits = std::mem::take(&mut self.hits);
        hits.clear();
        // Antes que las notas: al retomar los clips se calla lo que sonaba, y lo que empieza a la vez no.
        part.resumed.process(frame, frames, &mut hits);
        let behind = part.clips.sequence.events.len();
        hits.iter_mut().for_each(|h| h.at += behind);
        part.clips.process(frame, frames, &mut hits);
        hits.iter().for_each(|h| part.clip(h, self.rate));
        hits.clear();
        part.notes.process(frame, frames, &mut hits);
        for h in &hits {
            self.hit(&mut part, h);
        }
        self.hits = hits;
        self.parts[i] = Some(part);
    }

    /// Una nota escrita, que empieza ahí.
    fn hit(&self, part: &mut Part, h: &Hit) {
        let [_, length, note, gain, pan, _, say, slides] = std::array::from_fn(|i| part.notes.sequence.events[h.at + i]);
        let when = h.frame / self.rate;
        let key = if length == 0.0 { 1.0 } else { length } * h.step_seconds;
        if slides != 0.0 {
            return crate::slide(when, note, key);
        }
        let Some(n) = part.step.filter(|_| !part.muted && part.sounds(note)) else { return };
        // Solo cortan los pasos del rack, y una vez por golpe: lo que suena a la vez no se corta entre sí.
        if part.cut && length == 0.0 && h.frame != part.last_cut {
            crate::cut(when);
            part.last_cut = h.frame;
        }
        self.play(part, &n, &Play { when, key, note, velocity: gain, pan, say });
    }

    /// Dice a los efectos en qué paso empieza el bloque. Antes de que empiece la canción, como parada.
    fn tick(&mut self, frame: f64) {
        let now = frame / self.rate;
        while self.segments.len() > 1 && self.segments[1].time <= now {
            self.segments.remove(0);
        }
        match self.segments.first().filter(|s| now >= s.time) {
            Some(s) => crate::mix_clock(now * self.rate, s.step + (now - s.time) / s.step_seconds, s.step_seconds * self.rate),
            None => crate::mix_clock(now * self.rate, f64::NAN, 0.0),
        }
    }

    /// Todo lo que suena en el bloque, cada canal en su pista.
    pub fn conduct(&mut self, frame: f64, frames: usize) {
        let mut orders = std::mem::take(&mut self.orders);
        orders.clear();
        self.automation.process(frame, frames, &mut orders);
        self.obey(&orders);
        orders.clear();
        run_follows(&mut self.follows, &self.controls, std::mem::take(&mut self.touched), &mut orders);
        self.obey(&orders);
        self.orders = orders;
        self.tick(frame);
        // Todos antes de que suene ninguno, porque se cortan entre sí.
        for i in 0..self.parts.len() {
            self.schedule(i, frame, frames);
        }
        #[cfg(not(target_arch = "wasm32"))]
        crate::process_all(frame, frames);
        for i in 0..self.parts.len() {
            let Some(part) = &self.parts[i] else { continue };
            part.select();
            crate::process_into(part.track, frame, frames);
            if frame >= part.close {
                crate::close_channel(i);
                self.parts[i] = None;
                self.closed.push(i);
            }
        }
        self.next = frame + frames as f64;
    }

    /// Un canal suelto, sin mixer: lo que suena se queda en la salida. Contesta si ha acabado de cerrarse.
    pub fn conduct_alone(&mut self, i: usize, frame: f64, frames: usize, now: f64) -> bool {
        // El nodo puede echar a andar antes de que llegue el mensaje que lo abre.
        let open = self.parts.get(i).is_some_and(Option::is_some);
        if open {
            self.schedule(i, frame, frames);
        }
        self.next = frame + frames as f64;
        self.clock.observe(self.next, now);
        let Some(part) = self.parts.get(i).and_then(Option::as_ref) else { return false };
        part.select();
        crate::process(frame, frames);
        frame >= part.close
    }

    /// Con todo ya en sus pistas, la mezcla. `now`: la hora, en ms.
    pub fn end(&mut self, frames: usize, now: f64) {
        crate::mix_end(frames);
        for &place in &self.controllers {
            let value = crate::mix_control(place / SLOTS, place % SLOTS, frames) as f64;
            if let Some(control) = self.controls.get_mut(place) {
                *control = if value >= 0.0 { value } else { f64::NAN };
            }
        }
        self.clock.observe(self.next, now);
    }
}

/// El tramo que venga. Sin nada, la canción se para.
fn read_segment(r: &mut Reader) -> Option<Segment> {
    (!r.0.is_empty()).then(|| Segment { time: r.next(), step: r.next(), step_seconds: r.next() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_canal_suelto_espera_callado_a_que_lo_abran() {
        let mut c = Conductor::new(48000.0);
        for i in 0..4 {
            assert!(!c.conduct_alone(0, i as f64 * 128.0, 128, 0.0));
        }
    }
}
