//! Mezclador: suma los canales en pistas, y las pistas en la salida general (la 0).

use crate::fx::line::Line;
use crate::fx::{Clock, Slot};
use crate::sampler::{GAIN_SMOOTH, apply_gain};

/// La general y 125 pistas.
pub const TRACKS: usize = 126;
/// Un canal que va aquí no es de la canción: con `listen_aside`, suena en su lugar, detrás de los efectos de la general.
pub const ASIDE: usize = TRACKS;
/// Y aquí, la claqueta: con `split_click`, suena por la izquierda y la canción entera por la derecha.
pub const CLICK: usize = TRACKS + 1;
/// Lo que se tarda en pasar de lo uno a lo otro, en segundos.
const ASIDE_FADE: f32 = 0.01;
/// Efectos de cada pista.
pub const SLOTS: usize = 10;
/// Segundos de silencio tras los que los efectos se paran. Más que el delay más largo.
const REST: f64 = 5.0;
const SILENCE: f32 = 1e-6;

/// Lo que una pista manda a otra, después de su volumen.
struct Send {
    to: usize,
    gain: f32,
    target: f32,
    /// Lo que tiene que esperar para llegar a la vez que lo que llega más tarde a esa pista.
    late: Line,
}

impl Send {
    fn new(to: usize, gain: f32, target: f32) -> Self {
        Send { to, gain, target, late: Line::default() }
    }

    /// Se ha apagado del todo.
    fn over(&self) -> bool {
        self.gain == 0.0 && self.target == 0.0
    }
}

struct Track {
    /// Cuánto va de cada lado a cada lado: izquierda de izquierda, izquierda de derecha, y lo mismo a la derecha.
    gains: [f32; 4],
    targets: [f32; 4],
    /// Lo más alto que ha llegado a cada lado, ya con su volumen, desde la última lectura.
    peaks: [f32; 2],
    sounding: bool,
    slots: [Option<Slot>; SLOTS],
    /// Muestras seguidas sin que entre ni salga nada.
    quiet: usize,
    sends: Vec<Send>,
    /// Le llega algo de otras pistas, así que espera a que acaben.
    fed: bool,
    /// Donde se junta lo que le llega en el bloque, de los canales y de otras pistas, si alguna vez le ha llegado algo.
    /// Se pasa por los efectos una sola vez: dos canales en la misma pista no la hacen avanzar dos bloques.
    bus: Option<[Vec<f32>; 2]>,
    /// En este bloque ha entrado algo en `bus`.
    filled: bool,
    /// Algún efecto la escucha por la cadena lateral: guarda lo que ha sonado en el bloque, ya con su volumen.
    heard: bool,
    key: Option<[Vec<f32>; 2]>,
    /// `key` es de este bloque.
    keyed: bool,
    /// Lo que esperan sus canales a lo que le llega de otras pistas, y lo que ha tardado ya lo que entra en ella.
    late: Line,
    arrival: usize,
}

pub struct Mixer {
    tracks: Vec<Track>,
    sum: [Vec<f32>; 2],
    /// Lo que no es de la canción, y cuánto se oye en su lugar: de 0 a 1, y hacia dónde va.
    aside: [Vec<f32>; 2],
    aside_level: f32,
    aside_target: f32,
    click: [Vec<f32>; 2],
    /// Lo que espera a los efectos de la general, para sonar a la vez que la canción.
    click_late: Line,
    click_level: f32,
    click_target: f32,
    /// Para las colas de las pistas en las que ya no entra nada.
    tail: [Vec<f32>; 2],
    scratch: [Vec<f32>; 2],
    /// Las pistas menos la general, cada una detrás de las que le mandan algo.
    order: Vec<usize>,
    /// Cuántas pistas sin ordenar le mandan algo a cada una.
    waiting: Vec<usize>,
    /// Algún envío se ha apagado del todo: hay que volver a ordenar, pero entre bloques: a medias se perdería lo ya recogido.
    stale: bool,
    rate: f64,
    gain_step: f32,
    clock: Clock,
}

const UNITY: [f32; 4] = [1.0, 0.0, 0.0, 1.0];

impl Mixer {
    pub fn new(out_rate: f64, max_block: usize) -> Self {
        let track = || Track {
            gains: UNITY, targets: UNITY, peaks: [0.0; 2], sounding: false,
            slots: Default::default(), quiet: usize::MAX,
            sends: vec![Send::new(0, 1.0, 1.0)], fed: false, bus: None, filled: false,
            heard: false, key: None, keyed: false, late: Line::default(), arrival: 0,
        };
        Mixer {
            tracks: (0..TRACKS).map(|_| track()).collect(),
            aside: buffers(max_block), aside_level: 0.0, aside_target: 0.0,
            click: buffers(max_block), click_late: Line::default(), click_level: 0.0, click_target: 0.0,
            sum: buffers(max_block), tail: buffers(max_block), scratch: buffers(max_block),
            order: (1..TRACKS).collect(), waiting: vec![0; TRACKS], stale: false,
            rate: out_rate,
            clock: Clock::STOPPED,
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * out_rate)).exp()) as f32,
        }
    }

    /// Cuánto va de cada lado a cada lado. Si la pista está sonando llega poco a poco, para que no se oigan saltos.
    pub fn set_gains(&mut self, track: usize, gains: [f32; 4]) {
        let t = &mut self.tracks[track];
        t.targets = gains;
        if !t.sounding {
            t.gains = t.targets;
        }
    }

    /// La pista deja de ir a ningún sitio. Lo que se vuelva a pedir con `set_send` sigue sin corte.
    pub fn clear_sends(&mut self, track: usize) {
        let t = &mut self.tracks[track];
        for s in &mut t.sends {
            s.target = 0.0;
            if !t.sounding {
                s.gain = 0.0;
            }
        }
        self.stale = true;
    }

    /// Manda una pista a otra. La general no va a ninguna.
    pub fn set_send(&mut self, track: usize, to: usize, gain: f32) {
        if track == 0 || track == to {
            return;
        }
        let t = &mut self.tracks[track];
        let start = if t.sounding { 0.0 } else { gain };
        if let Some(s) = t.sends.iter_mut().find(|s| s.to == to) {
            s.target = gain;
            if !t.sounding {
                s.gain = gain;
            }
        } else {
            t.sends.push(Send::new(to, start, gain));
        }
        if to > 0 {
            let size = self.sum[0].len();
            self.tracks[to].bus.get_or_insert_with(|| buffers(size));
        }
        self.sort();
    }

    /// La pista que escucha el efecto de esa ranura por la cadena lateral, si escucha a otra.
    fn source(&self, track: usize, slot: usize) -> Option<usize> {
        let s = self.tracks[track].slots[slot].as_ref()?.key();
        (s > 0 && s < TRACKS && s != track).then_some(s)
    }

    /// Ordena las pistas para que cada una espere a las que le mandan algo y a las que escuchan sus efectos.
    /// Solo reserva memoria la primera vez que se escucha una pista.
    fn sort(&mut self) {
        self.stale = false;
        self.waiting.fill(0);
        for t in &mut self.tracks[1..] {
            t.sends.retain(|s| !s.over());
            for s in &t.sends {
                self.waiting[s.to] += 1;
            }
        }
        for t in &mut self.tracks[1..] {
            t.heard = false;
        }
        let size = self.sum[0].len();
        for i in 0..TRACKS {
            for slot in 0..SLOTS {
                if let Some(s) = self.source(i, slot) {
                    let heard = &mut self.tracks[s];
                    heard.heard = true;
                    heard.key.get_or_insert_with(|| buffers(size));
                }
            }
        }
        self.order.clear();
        for (i, t) in self.tracks.iter_mut().enumerate().skip(1) {
            let fed = self.waiting[i] > 0;
            if t.fed && !fed {
                // Que no suene más tarde lo que quedara de un círculo.
                t.bus.iter_mut().flatten().for_each(|b| b.fill(0.0));
                t.filled = false;
            }
            t.fed = fed;
        }
        // Lo que escucha otra pista espera a que esta haya sonado. La general va siempre la última.
        for i in 1..TRACKS {
            for slot in 0..SLOTS {
                if self.source(i, slot).is_some() {
                    self.waiting[i] += 1;
                }
            }
            if self.waiting[i] == 0 {
                self.order.push(i);
            }
        }
        let mut done = 0;
        while done < self.order.len() {
            let from = self.order[done];
            for s in self.tracks[from].sends.iter().filter(|s| s.to > 0) {
                self.waiting[s.to] -= 1;
                if self.waiting[s.to] == 0 {
                    self.order.push(s.to);
                }
            }
            if self.tracks[from].heard {
                for i in 1..TRACKS {
                    for slot in 0..SLOTS {
                        if self.source(i, slot) == Some(from) {
                            self.waiting[i] -= 1;
                            if self.waiting[i] == 0 {
                                self.order.push(i);
                            }
                        }
                    }
                }
            }
            done += 1;
        }
        // Solo quedan si hay un círculo, que puede durar lo que tarda en apagarse un envío.
        // Lo que les llegue tarde suena en el bloque siguiente.
        for i in 1..TRACKS {
            if self.waiting[i] > 0 {
                self.order.push(i);
            }
        }
        self.align();
    }

    /// Reparte las esperas: a cada pista llega todo a la vez, aunque venga por caminos con efectos que retrasan.
    /// Sin ninguno, no hay nada que esperar.
    fn align(&mut self) {
        for t in &mut self.tracks {
            t.arrival = 0;
        }
        for at in 0..self.order.len() {
            let i = self.order[at];
            let leaves = self.tracks[i].leaves();
            for s in 0..self.tracks[i].sends.len() {
                let to = self.tracks[i].sends[s].to;
                self.tracks[to].arrival = self.tracks[to].arrival.max(leaves);
            }
        }
        for at in 0..self.order.len() {
            let i = self.order[at];
            let leaves = self.tracks[i].leaves();
            let mut sends = std::mem::take(&mut self.tracks[i].sends);
            for s in &mut sends {
                // En un círculo, lo que vuelve ya llega tarde.
                s.late.set(self.tracks[s.to].arrival.saturating_sub(leaves));
            }
            self.tracks[i].sends = sends;
        }
        for t in &mut self.tracks {
            t.late.set(t.arrival);
        }
        self.click_late.set(self.latency());
    }

    /// Muestras que tarda en salir por la general lo que toca un canal.
    pub fn latency(&self) -> usize {
        self.tracks[0].leaves()
    }

    /// Pone un efecto en una ranura, o la vacía si es 0. Si ya está ese, lo deja como está.
    pub fn set_effect(&mut self, track: usize, slot: usize, kind: usize) {
        let s = &mut self.tracks[track].slots[slot];
        if s.as_ref().map_or(0, |s| s.kind) != kind {
            let listened = s.as_ref().is_some_and(|s| s.key() > 0);
            let late = s.as_ref().is_some_and(|s| s.latency() > 0);
            *s = Slot::new(kind, self.rate);
            if listened {
                self.sort();
            } else if late {
                self.align();
            }
        }
    }

    /// Dónde escribir la respuesta al impulso del efecto de esa ranura, si la usa.
    pub fn impulse(&mut self, track: usize, slot: usize, frames: usize) -> Option<&mut [f32]> {
        self.tracks[track].slots[slot].as_mut()?.impulse(frames)
    }

    pub fn impulse_ready(&mut self, track: usize, slot: usize) {
        if let Some(s) = &mut self.tracks[track].slots[slot] {
            s.impulse_ready();
        }
    }

    pub fn set_effect_param(&mut self, track: usize, slot: usize, param: usize, value: f64) {
        if let Some(s) = &mut self.tracks[track].slots[slot] {
            let before = (s.key(), s.latency());
            s.set(param, value);
            // Si ahora escucha a otra pista, cambia el orden.
            if s.key() != before.0 {
                self.sort();
            } else if s.latency() != before.1 {
                self.align();
            }
        }
    }

    /// Cuánto del efecto se oye. Con 0 no se calcula.
    pub fn set_effect_wet(&mut self, track: usize, slot: usize, wet: f32) {
        let t = &mut self.tracks[track];
        if let Some(s) = &mut t.slots[slot] {
            let before = s.latency();
            s.set_wet(wet, !t.sounding);
            if s.latency() != before {
                self.align();
            }
        }
    }

    /// Dónde va la canción en el bloque que empieza. Va antes de que entre nada en las pistas.
    pub fn set_clock(&mut self, clock: Clock) {
        self.clock = clock;
    }

    pub fn swap_effects(&mut self, track: usize, a: usize, b: usize) {
        self.tracks[track].slots.swap(a, b);
    }

    /// Entrega lo que entra en una pista, que suena al acabar el bloque, en `finish`. Lo que entra en la 0 va directo,
    /// sin más volumen que el general.
    pub fn add(&mut self, track: usize, l: &[f32], r: &[f32]) {
        if track == 0 {
            return mix(&mut self.sum, l, r);
        }
        if track == ASIDE {
            return mix(&mut self.aside, l, r);
        }
        if track == CLICK {
            return mix(&mut self.click, l, r);
        }
        let size = self.sum[0].len();
        let t = &mut self.tracks[track];
        // La primera vez que le llega algo: no vuelve a reservar memoria.
        mix(t.bus.get_or_insert_with(|| buffers(size)), l, r);
        t.filled = true;
    }

    /// Que se oiga lo que no es de la canción, en vez de ella, o al revés.
    pub fn listen_aside(&mut self, on: bool) {
        self.aside_target = if on { 1.0 } else { 0.0 };
    }

    fn turn_aside(&mut self, l: &mut [f32], r: &mut [f32]) {
        let step = 1.0 / (ASIDE_FADE * self.rate as f32);
        let [al, ar] = &mut self.aside;
        if self.aside_level != 0.0 || self.aside_target != 0.0 {
            for (((l, r), al), ar) in l.iter_mut().zip(&mut *r).zip(&*al).zip(&*ar) {
                self.aside_level += (self.aside_target - self.aside_level).clamp(-step, step);
                *l += (al - *l) * self.aside_level;
                *r += (ar - *r) * self.aside_level;
            }
        }
        al[..l.len()].fill(0.0);
        ar[..l.len()].fill(0.0);
    }

    /// La claqueta por un lado y la canción por el otro, o cada cosa en su sitio.
    pub fn split_click(&mut self, on: bool) {
        self.click_target = if on { 1.0 } else { 0.0 };
    }

    fn turn_click(&mut self, l: &mut [f32], r: &mut [f32]) {
        let step = 1.0 / (ASIDE_FADE * self.rate as f32);
        let [cl, cr] = &mut self.click;
        let (cl, cr) = (&mut cl[..l.len()], &mut cr[..l.len()]);
        if self.click_level != 0.0 || self.click_target != 0.0 {
            self.click_late.process(cl, cr);
            for ((l, r), click) in l.iter_mut().zip(&mut *r).zip(&*cl) {
                self.click_level += (self.click_target - self.click_level).clamp(-step, step);
                let song = (*l + *r) * 0.5;
                *l += (click - *l) * self.click_level;
                *r += (song - *r) * self.click_level;
            }
        }
        cl.fill(0.0);
        cr.fill(0.0);
    }

    /// Da a los efectos de la pista lo que ha sonado en este bloque en las pistas que escuchan.
    fn listen(&mut self, track: usize, frames: usize) {
        for slot in 0..SLOTS {
            let Some(s) = self.source(track, slot) else { continue };
            if !self.tracks[s].keyed {
                continue;
            }
            let key = self.tracks[s].key.take();
            if let (Some([l, r]), Some(effect)) = (&key, &mut self.tracks[track].slots[slot]) {
                effect.listen(&l[..frames], &r[..frames]);
            }
            self.tracks[s].key = key;
        }
    }

    /// Pasa un bloque por una pista y lo manda a donde vaya.
    fn run(&mut self, track: usize, l: &mut [f32], r: &mut [f32]) {
        self.listen(track, l.len());
        let sounds = self.tracks[track].apply(l, r, &mut self.scratch, self.gain_step, self.rate, self.clock);
        let t = &mut self.tracks[track];
        if let (true, true, Some([kl, kr])) = (t.heard, sounds, &mut t.key) {
            kl[..l.len()].copy_from_slice(l);
            kr[..r.len()].copy_from_slice(r);
            t.keyed = true;
        }
        // Fuera de la pista mientras se escribe en las otras. No reserva memoria.
        let mut sends = std::mem::take(&mut self.tracks[track].sends);
        for s in sends.iter_mut().filter(|s| !s.over()) {
            // Callada, puede quedarle algo esperando.
            if !sounds && !s.late.waits() {
                s.gain = s.target;
                continue;
            }
            let [a, b] = &mut self.scratch;
            let (l, r) = if s.late.frames() > 0 {
                let (a, b) = (&mut a[..l.len()], &mut b[..r.len()]);
                a.copy_from_slice(l);
                b.copy_from_slice(r);
                s.late.process(a, b);
                (&*a, &*b)
            } else {
                (&*l, &*r)
            };
            if s.to == 0 {
                mix_at(&mut self.sum, l, r, s, self.gain_step);
            } else if let Some(bus) = &mut self.tracks[s.to].bus {
                mix_at(bus, l, r, s, self.gain_step);
                self.tracks[s.to].filled = true;
            }
            self.stale |= s.over();
        }
        self.tracks[track].sends = sends;
    }

    /// Deja en `l` y `r` la suma del bloque con el volumen general, y queda lista para el siguiente.
    pub fn finish(&mut self, l: &mut [f32], r: &mut [f32]) {
        let frames = l.len();
        // Lo de los canales, antes de que lleguen las demás pistas.
        for (i, t) in self.tracks.iter_mut().enumerate().filter(|(_, t)| t.late.frames() > 0) {
            if let Some([l, r]) = if i == 0 { Some(&mut self.sum) } else { t.bus.as_mut() } {
                t.late.process(&mut l[..frames], &mut r[..frames]);
                t.filled |= t.late.waits();
            }
        }
        for at in 0..self.order.len() {
            let i = self.order[at];
            let t = &mut self.tracks[i];
            let filled = std::mem::take(&mut t.filled);
            // Aunque ya no entre nada, la reverb o el delay pueden seguir sonando.
            // Recién callada, pasa una vez más: los volúmenes que estuvieran de camino llegan ya.
            if !filled && !t.sounding && t.slots.iter().all(Option::is_none) && !t.sends.iter().any(|s| s.late.waits()) {
                continue;
            }
            let own = if filled { t.bus.take() } else { None };
            let from_bus = own.is_some();
            let mut block = own.unwrap_or_else(|| std::mem::take(&mut self.tail));
            let [l, r] = &mut block;
            self.run(i, &mut l[..frames], &mut r[..frames]);
            l[..frames].fill(0.0);
            r[..frames].fill(0.0);
            if from_bus {
                self.tracks[i].bus = Some(block);
            } else {
                self.tail = block;
            }
        }
        for (sum, out) in self.sum.iter_mut().zip([&mut *l, &mut *r]) {
            let sum = &mut sum[..frames];
            out.copy_from_slice(sum);
            sum.fill(0.0);
        }
        self.listen(0, frames);
        self.tracks[0].apply(l, r, &mut self.scratch, self.gain_step, self.rate, self.clock);
        self.turn_aside(l, r);
        self.turn_click(l, r);
        for t in &mut self.tracks {
            t.keyed = false;
        }
        if self.stale {
            self.sort();
        }
    }

    /// Lo más que ha bajado la señal el efecto de esa ranura desde la última vez que se preguntó, en dB. Sin
    /// efecto, o si no es de los que bajan, 0.
    pub fn take_meter(&mut self, track: usize, slot: usize) -> f32 {
        let slot = self.tracks.get_mut(track).and_then(|t| t.slots.get_mut(slot)).and_then(|s| s.as_mut());
        slot.map_or(0.0, |s| s.meter())
    }

    /// Lo que da el modulador de esa ranura en este bloque. Sin uno, un valor negativo.
    pub fn control(&mut self, track: usize, slot: usize, frames: usize) -> f32 {
        let clock = self.clock;
        let slot = self.tracks.get_mut(track).and_then(|t| t.slots.get_mut(slot)).and_then(|s| s.as_mut());
        slot.and_then(|s| s.control(clock, frames)).unwrap_or(-1.0)
    }

    /// Lo último que ha pasado por el analizador de esa ranura, en `out` (`SCOPE` de cada lado). Si no hay uno, `false`.
    pub fn take_scope(&mut self, track: usize, slot: usize, out: &mut [f32]) -> bool {
        let slot = self.tracks.get_mut(track).and_then(|t| t.slots.get_mut(slot)).and_then(|s| s.as_mut());
        slot.is_some_and(|s| s.scope(out))
    }

    /// Pico de un lado de una pista desde la última vez que se preguntó.
    pub fn take_peak(&mut self, track: usize, channel: usize) -> f32 {
        std::mem::take(&mut self.tracks[track].peaks[channel])
    }
}

fn buffers(size: usize) -> [Vec<f32>; 2] {
    [vec![0.0; size], vec![0.0; size]]
}

fn mix(sum: &mut [Vec<f32>; 2], l: &[f32], r: &[f32]) {
    for (sum, x) in sum.iter_mut().zip([l, r]) {
        for (s, x) in sum.iter_mut().zip(x) {
            *s += *x;
        }
    }
}

/// Como `mix`, con el nivel de un envío, que si cambia llega poco a poco.
fn mix_at(sum: &mut [Vec<f32>; 2], l: &[f32], r: &[f32], send: &mut Send, step: f32) {
    if send.gain == send.target {
        if send.gain == 1.0 {
            return mix(sum, l, r);
        }
        for (sum, x) in sum.iter_mut().zip([l, r]) {
            for (s, x) in sum.iter_mut().zip(x) {
                *s += *x * send.gain;
            }
        }
        return;
    }
    let [left, right] = sum;
    for (((sl, sr), l), r) in left.iter_mut().zip(right).zip(l).zip(r) {
        send.gain += (send.target - send.gain) * step;
        *sl += *l * send.gain;
        *sr += *r * send.gain;
    }
    if (send.target - send.gain).abs() < 1e-4 {
        send.gain = send.target;
    }
}

/// Reparte los dos lados entre los dos lados. Si cambia, llega poco a poco.
fn apply_matrix(l: &mut [f32], r: &mut [f32], gains: &mut [f32; 4], targets: &[f32; 4], step: f32) {
    if [gains[1], gains[2], targets[1], targets[2]] == [0.0; 4] {
        apply_gain(l, &mut gains[0], targets[0], step);
        return apply_gain(r, &mut gains[3], targets[3], step);
    }
    let moving = gains != targets;
    for (l, r) in l.iter_mut().zip(r) {
        if moving {
            for (gain, target) in gains.iter_mut().zip(targets) {
                *gain += (target - *gain) * step;
            }
        }
        (*l, *r) = (gains[0] * *l + gains[1] * *r, gains[2] * *l + gains[3] * *r);
    }
    for (gain, target) in gains.iter_mut().zip(targets) {
        if (target - *gain).abs() < 1e-4 {
            *gain = *target;
        }
    }
}

impl Track {
    /// Lo que ha tardado ya en salir de ella lo que toca un canal.
    fn leaves(&self) -> usize {
        self.arrival + self.slots.iter().flatten().map(Slot::latency).sum::<usize>()
    }

    /// Pasa el bloque por los efectos y por el volumen. Si no hay nada que oír, contesta `false`.
    fn apply(&mut self, l: &mut [f32], r: &mut [f32], scratch: &mut [Vec<f32>; 2], step: f32, rate: f64, clock: Clock) -> bool {
        let above = |l: &[f32], r: &[f32], floor: f32| l.iter().chain(r).any(|x| x.abs() > floor);
        let mut sounds = above(l, r, 0.0);
        if self.slots.iter().any(Option::is_some) {
            if sounds {
                self.quiet = 0;
            }
            if self.quiet < (REST * rate) as usize {
                for slot in self.slots.iter_mut().flatten() {
                    slot.process(l, r, scratch, clock);
                }
                self.quiet = if above(l, r, SILENCE) { 0 } else { self.quiet + l.len() };
                sounds = true;
            }
        }
        self.sounding = sounds;
        if !sounds {
            self.gains = self.targets;
            return false;
        }
        apply_matrix(l, r, &mut self.gains, &self.targets, step);
        for (peak, x) in self.peaks.iter_mut().zip([l, r]) {
            *peak = x.iter().fold(*peak, |peak, x| peak.max(x.abs()));
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(mixer: &mut Mixer, inputs: &[(usize, f32, f32)]) -> [Vec<f32>; 2] {
        for &(track, l, r) in inputs {
            mixer.add(track, &mut [l; 128], &mut [r; 128]);
        }
        let mut out = [vec![9.0; 128], vec![9.0; 128]];
        let [l, r] = &mut out;
        mixer.finish(l, r);
        out
    }

    #[test]
    fn at_unity_is_a_plain_sum_and_keeps_nothing_for_the_next_block() {
        let mut m = Mixer::new(48000.0, 4096);
        assert_eq!(run(&mut m, &[(0, 0.25, 0.0), (1, 0.25, 0.5), (125, 0.125, 0.25)]), [vec![0.625; 128], vec![0.75; 128]]);
        assert_eq!(run(&mut m, &[]), [vec![0.0; 128], vec![0.0; 128]]);
    }

    #[test]
    fn what_is_not_in_the_song_plays_instead_of_it_and_past_the_master() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_gains(0, [0.5, 0.0, 0.0, 0.5]);
        // Sin pedirlo, no se oye, ni se queda para después.
        assert_eq!(run(&mut m, &[(1, 0.5, 0.5), (ASIDE, 0.75, 0.75)])[0], [0.25; 128]);
        m.listen_aside(true);
        let first = run(&mut m, &[(1, 0.5, 0.5), (ASIDE, 0.75, 0.25)]);
        // Pasa de lo uno a lo otro sin saltos.
        assert!(first[0].windows(2).all(|w| w[1] >= w[0] && w[1] - w[0] < 0.01));
        for _ in 0..4 {
            run(&mut m, &[(1, 0.5, 0.5), (ASIDE, 0.75, 0.25)]);
        }
        assert_eq!(run(&mut m, &[(1, 0.5, 0.5), (ASIDE, 0.75, 0.25)]), [vec![0.75; 128], vec![0.25; 128]]);
        m.listen_aside(false);
        for _ in 0..5 {
            run(&mut m, &[(1, 0.5, 0.5), (ASIDE, 0.75, 0.25)]);
        }
        assert_eq!(run(&mut m, &[(1, 0.5, 0.5), (ASIDE, 0.75, 0.25)]), [vec![0.25; 128], vec![0.25; 128]]);
    }

    #[test]
    fn the_click_goes_to_the_left_and_the_song_to_the_right() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_gains(0, [0.5, 0.0, 0.0, 0.5]);
        // Sin pedirlo, no se oye ni se queda para después.
        assert_eq!(run(&mut m, &[(1, 0.5, 0.25), (CLICK, 0.75, 0.75)]), [vec![0.25; 128], vec![0.125; 128]]);
        m.split_click(true);
        let first = run(&mut m, &[(1, 0.5, 0.25), (CLICK, 0.75, 0.75)]);
        assert!(first[0].windows(2).all(|w| (w[1] - w[0]).abs() < 0.01));
        for _ in 0..4 {
            run(&mut m, &[(1, 0.5, 0.25), (CLICK, 0.75, 0.75)]);
        }
        assert_eq!(run(&mut m, &[(1, 0.5, 0.25), (CLICK, 0.75, 0.75)]), [vec![0.75; 128], vec![0.1875; 128]]);
        m.split_click(false);
        for _ in 0..5 {
            run(&mut m, &[(1, 0.5, 0.25)]);
        }
        assert_eq!(run(&mut m, &[(1, 0.5, 0.25)]), [vec![0.25; 128], vec![0.125; 128]]);
    }

    #[test]
    fn the_click_waits_for_the_effects_of_the_master() {
        // El recortador (27) retrasa lo que pasa por él.
        let mut m = Mixer::new(48000.0, 4096);
        m.set_effect(0, 0, 27);
        m.set_effect_wet(0, 0, 1.0);
        m.split_click(true);
        for _ in 0..8 {
            run(&mut m, &[]);
        }
        let late = m.latency();
        assert!(late > 0 && late < 128, "{late}");
        let out = run(&mut m, &[(CLICK, 0.5, 0.5)]);
        assert_eq!(out[0].iter().position(|v| *v != 0.0), Some(late));
    }

    #[test]
    fn each_track_has_its_own_gains_and_the_master_affects_all() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_gains(2, [0.5, 0.0, 0.0, 0.0]);
        m.set_gains(0, [1.0, 0.0, 0.0, 0.5]);
        assert_eq!(run(&mut m, &[(1, 0.25, 0.5), (2, 0.5, 0.5)]), [vec![0.5; 128], vec![0.25; 128]]);
    }

    #[test]
    fn each_side_can_take_from_the_other() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_gains(1, [0.5, 0.5, -1.0, 0.0]);
        assert_eq!(run(&mut m, &[(1, 0.25, 0.5)]), [vec![0.375; 128], vec![-0.25; 128]]);
        // Volver a lo normal, ya sonando, llega poco a poco y acaba exacto.
        m.set_gains(1, [1.0, 0.0, 0.0, 1.0]);
        let mut last = [0.375, -0.25];
        for _ in 0..400 {
            let out = run(&mut m, &[(1, 0.25, 0.5)]);
            for (last, x) in last.iter_mut().zip(&out) {
                assert!((x[0] - *last).abs() < 0.01);
                *last = x[127];
            }
        }
        assert_eq!(last, [0.25, 0.5]);
    }

    /// Cambia los envíos de una pista por estos.
    fn route(m: &mut Mixer, track: usize, sends: &[(usize, f32)]) {
        m.clear_sends(track);
        for &(to, gain) in sends {
            m.set_send(track, to, gain);
        }
    }

    #[test]
    fn a_track_can_go_to_others_in_any_order_with_its_own_level() {
        let mut m = Mixer::new(48000.0, 4096);
        // La 5 pasa por la 2, y la 2 por la 9, que además suena con lo suyo. Nada llega dos veces.
        route(&mut m, 5, &[(2, 0.5)]);
        route(&mut m, 2, &[(9, 1.0)]);
        m.set_gains(9, [0.5, 0.0, 0.0, 0.5]);
        for _ in 0..3 {
            assert_eq!(run(&mut m, &[(5, 0.5, 0.25), (9, 0.25, 0.25)]), [vec![0.25; 128], vec![0.1875; 128]]);
        }
        assert_eq!([2, 5, 9].map(|t| m.take_peak(t, 0)), [0.25, 0.5, 0.25]);
        // A la general y a otra a la vez, y a ninguna.
        route(&mut m, 5, &[(0, 1.0), (2, 0.5)]);
        for _ in 0..400 {
            run(&mut m, &[(5, 0.5, 0.5)]);
        }
        assert_eq!(run(&mut m, &[(5, 0.5, 0.5)])[0], vec![0.625; 128]);
        route(&mut m, 5, &[]);
        let first = run(&mut m, &[(5, 0.5, 0.5)])[0].clone();
        assert!(first[0] > 0.6 && first[127] < first[0], "se apaga poco a poco");
        for _ in 0..400 {
            run(&mut m, &[(5, 0.5, 0.5)]);
        }
        assert_eq!(run(&mut m, &[(5, 0.5, 0.5)])[0], vec![0.0; 128]);
    }

    #[test]
    fn a_shared_effect_keeps_sounding_after_what_feeds_it() {
        let mut m = with_delay(7);
        route(&mut m, 1, &[(0, 1.0), (7, 1.0)]);
        let heard = last_heard(&mut m, 1);
        assert!((8..60).contains(&heard), "{heard}");
        assert!(!m.tracks[7].sounding);
        assert_eq!(last_heard(&mut m, 1), heard);
    }

    #[test]
    fn the_end_of_a_send_does_not_swallow_what_the_other_track_had() {
        let mut m = Mixer::new(48000.0, 4096);
        // La 2 recoge lo suyo antes de que la 5 acabe de apagar su envío, y la 6 viene después.
        route(&mut m, 5, &[(2, 1.0)]);
        let inputs = [(2, 0.5, 0.5), (5, 0.25, 0.25), (6, 0.0, 0.0)];
        run(&mut m, &inputs);
        route(&mut m, 5, &[]);
        for _ in 0..400 {
            assert!(run(&mut m, &inputs)[0].iter().all(|x| *x >= 0.5));
        }
    }

    #[test]
    fn turning_a_route_around_ends_in_order_and_a_loop_does_not_blow_up() {
        let mut m = Mixer::new(48000.0, 4096);
        route(&mut m, 1, &[(2, 1.0)]);
        run(&mut m, &[(1, 0.25, 0.25)]);
        // Mientras se apaga el envío viejo hay un círculo. Al acabar, sin retraso.
        route(&mut m, 1, &[(0, 1.0)]);
        route(&mut m, 2, &[(1, 1.0)]);
        for _ in 0..400 {
            run(&mut m, &[(1, 0.25, 0.25), (2, 0.25, 0.25)]);
        }
        run(&mut m, &[]);
        run(&mut m, &[]);
        assert_eq!(run(&mut m, &[(2, 0.5, 0.5)])[0], vec![0.5; 128]);
        // Un círculo de verdad no se puede pedir desde fuera, pero si llega, no se sale de madre.
        route(&mut m, 1, &[(0, 1.0), (2, 0.5)]);
        for _ in 0..2000 {
            assert!(run(&mut m, &[(2, 0.25, 0.25)])[0].iter().all(|x| x.abs() < 1.0));
        }
    }

    #[test]
    fn changes_glide_while_sounding_and_end_exactly() {
        let mut m = Mixer::new(48000.0, 4096);
        run(&mut m, &[(1, 1.0, 1.0)]);
        m.set_gains(1, [0.0; 4]);
        let mut last = 1.0;
        for _ in 0..400 {
            for x in &run(&mut m, &[(1, 1.0, 1.0)])[0] {
                assert!(last - x < 0.01 && *x <= last);
                last = *x;
            }
        }
        assert_eq!(last, 0.0);
    }

    #[test]
    fn peaks_are_measured_after_the_gain_and_forgotten_when_read() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_gains(3, [0.5, 0.0, 0.0, 1.0]);
        run(&mut m, &[(3, -0.5, 0.125)]);
        assert_eq!([m.take_peak(3, 0), m.take_peak(3, 1), m.take_peak(0, 0)], [0.25, 0.125, 0.25]);
        assert_eq!([m.take_peak(3, 0), m.take_peak(4, 0)], [0.0, 0.0]);
    }

    fn with_delay(track: usize) -> Mixer {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_effect(track, 2, 3);
        for (i, v) in [0.1, 0.5, 20000.0, 0.0].into_iter().enumerate() {
            m.set_effect_param(track, 2, i, v);
        }
        m.set_effect_wet(track, 2, 0.5);
        m
    }

    /// Último bloque en el que se oye algo después de un golpe.
    fn last_heard(m: &mut Mixer, track: usize) -> usize {
        run(m, &[(track, 0.5, 0.5)]);
        (0..4000).filter(|_| run(m, &[])[0].iter().any(|x| x.abs() > 1e-4)).count()
    }

    #[test]
    fn several_channels_in_one_track_go_through_its_effects_once() {
        // Dos canales en la misma pista suenan como uno con su suma: sus efectos avanzan un bloque, no dos.
        let (mut one, mut two) = (with_delay(1), with_delay(1));
        assert_eq!(run(&mut one, &[(1, 0.5, 0.25)]), run(&mut two, &[(1, 0.25, 0.125), (1, 0.25, 0.125)]));
        for block in 0..100 {
            assert_eq!(run(&mut one, &[]), run(&mut two, &[]), "bloque {block}");
        }
        assert_eq!(one.take_peak(1, 0), two.take_peak(1, 0));
    }

    /// Un compresor en la pista `track` que escucha a `source` y baja mucho, enseguida.
    fn ducking(m: &mut Mixer, track: usize, source: usize) {
        m.set_effect(track, 0, 6);
        for (i, v) in [-30.0, 20.0, 0.0001, 0.01, 0.0, 0.0, source as f64].into_iter().enumerate() {
            m.set_effect_param(track, 0, i, v);
        }
        m.set_effect_wet(track, 0, 1.0);
    }

    #[test]
    fn a_compressor_can_listen_to_another_track_whatever_the_order() {
        // El bajo (2) baja cuando suena el bombo (9), aunque el bombo entre después y no vaya a la general.
        let mut m = Mixer::new(48000.0, 4096);
        ducking(&mut m, 2, 9);
        route(&mut m, 9, &[]);
        let out = run(&mut m, &[(2, 0.1, 0.1), (9, 0.9, 0.9)]);
        assert!(out[0][127] < 0.01, "{}", out[0][127]);
        // Sin bombo, vuelve.
        for _ in 0..100 {
            run(&mut m, &[(2, 0.1, 0.1)]);
        }
        assert_eq!(run(&mut m, &[(2, 0.1, 0.1)])[0][127], 0.1);
        // La general también puede escuchar a una pista.
        let mut m = Mixer::new(48000.0, 4096);
        ducking(&mut m, 0, 9);
        route(&mut m, 9, &[]);
        assert!(run(&mut m, &[(2, 0.1, 0.1), (9, 0.9, 0.9)])[0][127] < 0.01);
        // Y si deja de escuchar, se oye a sí misma: el bajo, a -20 dB, pasa 10 del umbral y con 20:1 baja 9,5.
        m.set_effect_param(0, 0, 6, 0.0);
        for _ in 0..100 {
            run(&mut m, &[(2, 0.1, 0.1), (9, 0.9, 0.9)]);
        }
        let own = run(&mut m, &[(2, 0.1, 0.1), (9, 0.9, 0.9)])[0][127];
        assert!((own - 0.1 * 10f32.powf(-9.5 / 20.0)).abs() < 1e-4, "{own}");
    }

    #[test]
    fn the_meter_of_a_slot_says_how_much_its_effect_went_down() {
        let mut m = Mixer::new(48000.0, 4096);
        ducking(&mut m, 2, 0);
        for _ in 0..100 {
            run(&mut m, &[(2, 0.1, 0.1)]);
        }
        // A -20 dB, 10 por encima del umbral: con 20:1 baja 9,5.
        let meter = m.take_meter(2, 0);
        assert!((meter - 9.5).abs() < 0.01, "{meter}");
        assert_eq!(m.take_meter(2, 0), 0.0);
        // Sin efecto, o fuera de la lista: nada.
        assert_eq!([m.take_meter(2, 1), m.take_meter(3, 0), m.take_meter(999, 0), m.take_meter(2, 99)], [0.0; 4]);
    }

    #[test]
    fn an_analyzer_slot_gives_what_went_through_it() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_effect(2, 1, 16);
        m.set_effect_wet(2, 1, 1.0);
        m.set_effect(3, 0, 6);
        run(&mut m, &[(2, 0.25, -0.5)]);
        let mut out = vec![9.0; 2 * crate::fx::SCOPE];
        assert!(m.take_scope(2, 1, &mut out));
        assert_eq!([out[crate::fx::SCOPE - 1], out[2 * crate::fx::SCOPE - 1]], [0.25, -0.5]);
        // Sin analizador, o fuera de la lista: nada.
        assert!(![(2, 0), (3, 0), (999, 0), (2, 99)].iter().any(|&(t, s)| m.take_scope(t, s, &mut out)));
    }

    #[test]
    fn effects_keep_sounding_after_the_input_ends_and_then_rest() {
        for track in [0, 5] {
            let mut m = with_delay(track);
            let heard = last_heard(&mut m, track);
            assert!((8..60).contains(&heard), "{heard}");
            assert!(!m.tracks[track].sounding);
            // Dormida, despierta con el siguiente sonido.
            assert_eq!(last_heard(&mut m, track), heard);
        }
    }

    #[test]
    fn effects_go_before_the_fader() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_effect(1, 0, 2);
        for (i, v) in [24.0, 1.0, 20000.0, 0.0].into_iter().enumerate() {
            m.set_effect_param(1, 0, i, v);
        }
        m.set_effect_wet(1, 0, 1.0);
        m.set_gains(1, [0.25, 0.0, 0.0, 0.25]);
        let mut loudest = 0f32;
        for block in 0..50 {
            let mut l: Vec<f32> = (0..128).map(|i| ((block * 128 + i) as f32 * 0.05).sin() * 0.5).collect();
            let mut r = l.clone();
            m.add(1, &mut l, &mut r);
            m.finish(&mut l, &mut r);
            loudest = l.iter().fold(loudest, |m, x| m.max(x.abs()));
        }
        assert!((0.24..0.32).contains(&loudest), "{loudest}");
    }

    #[test]
    fn off_changes_nothing_and_setting_the_same_effect_again_keeps_it() {
        let mut m = with_delay(5);
        m.set_effect_wet(5, 2, 0.0);
        assert_eq!(run(&mut m, &[(5, 0.5, 0.25)]), [vec![0.5; 128], vec![0.25; 128]]);
        let mut m = with_delay(5);
        run(&mut m, &[(5, 0.5, 0.5)]);
        m.set_effect(5, 2, 3);
        m.swap_effects(5, 2, 7);
        assert!((0..200).any(|_| run(&mut m, &[])[0][0].abs() > 0.1));
        m.set_effect(5, 7, 0);
        assert_eq!(run(&mut m, &[]), [vec![0.0; 128], vec![0.0; 128]]);
    }

    /// Un golpe de una muestra en esas pistas, y dónde sale cada cosa y con cuánta fuerza.
    fn click(m: &mut Mixer, tracks: &[usize]) -> Vec<(usize, f32)> {
        let mut out = Vec::new();
        for block in 0..30 {
            if block == 0 {
                for &t in tracks {
                    let mut x = [0.0; 128];
                    x[0] = 0.25;
                    m.add(t, &x, &x);
                }
            }
            let (mut l, mut r) = ([0.0; 128], [0.0; 128]);
            m.finish(&mut l, &mut r);
            out.extend(l.iter().enumerate().filter(|(_, x)| x.abs() > 1e-3).map(|(i, x)| (block * 128 + i, *x)));
        }
        out
    }

    #[test]
    fn what_goes_through_a_slow_effect_comes_out_with_the_rest() {
        let mut m = Mixer::new(48000.0, 4096);
        assert_eq!(click(&mut m, &[0, 1, 2]), [(0, 0.75)]);
        // El limitador que mira 5 ms por delante, solo en la 2; la 3 pasa por la 2, y la 1 no.
        m.set_effect(2, 0, 13);
        [0.0, 0.0, 0.1, 0.005].iter().enumerate().for_each(|(i, v)| m.set_effect_param(2, 0, i, *v));
        assert_eq!(m.latency(), 0, "sin encender no retrasa");
        m.set_effect_wet(2, 0, 1.0);
        route(&mut m, 3, &[(2, 1.0)]);
        assert_eq!(m.latency(), 240);
        for _ in 0..2 {
            let heard = click(&mut m, &[0, 1, 2, 3]);
            assert_eq!(heard.len(), 1, "{heard:?}");
            assert!(heard[0].0 == 240 && (heard[0].1 - 1.0).abs() < 1e-3, "{heard:?}");
        }
        // Dos seguidos suman, y a medias con la señal original no hay eco.
        m.set_effect(0, 0, 13);
        m.set_effect_param(0, 0, 3, 0.0025);
        m.set_effect_wet(0, 0, 0.5);
        assert_eq!(m.latency(), 360);
        let heard = click(&mut m, &[1, 3]);
        assert!(heard.len() == 1 && heard[0].0 == 360, "{heard:?}");
        m.set_effect_wet(2, 0, 0.0);
        m.set_effect(0, 0, 0);
        assert_eq!(m.latency(), 0);
        // Al apagarse tarda un momento, para que no se oiga un salto.
        (0..60).for_each(|_| drop(run(&mut m, &[])));
        assert_eq!(click(&mut m, &[0, 1, 2, 3]).iter().map(|x| x.0).collect::<Vec<_>>(), [0]);
    }
}
