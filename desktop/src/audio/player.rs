//! El motor en el hilo de audio del sistema: aplica lo que manda la página, hace los bloques que pida la tarjeta y le cuenta lo
//! que pasa. Es lo que `src/worklets/dsp.ts` en un navegador, con los mismos mensajes.
//!
//! El motor es uno por programa, y solo lo toca quien tenga el `Player`.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc::{Receiver, Sender};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use super::input::Tap;
use super::shared::{Clock, Ring, Shared};
use super::card::seconds;

/// Cuántos frames se calculan de una vez, como en un navegador: los mandos que se mueven solos van por bloques.
const BLOCK: usize = 128;
/// Muestras de un sample que se copian en cada bloque, para no pararse en uno largo.
const FEED: usize = 262_144;
/// Números que se leen de la página en cada bloque: más, y uno largo tardaría en copiarse.
const READ: usize = 131_072;
/// Muestras de cada ciclo de una tabla de ondas. Como `FRAME` en `wave-tables.ts`.
const FRAME: usize = 2048;

/// Se pide ayuda a los otros núcleos cuando calcular un bloque sin ella llevaría esta parte de lo que dura, y se deja de pedir por
/// debajo de esta otra. Ayudar no sale gratis: quien ayuda espera despierto.
const HELP: f64 = 0.35;
const ALONE: f64 = 0.25;
/// Con ayuda no se sabe lo que se tardaría sin ella: cada tantos segundos se prueba en un bloque.
const PROBE: f64 = 0.5;
/// Lo que cuenta un bloque que tarda más que los de antes, y los segundos en que se olvidan los que tardaron más.
const RISE: f64 = 0.15;
const FALL: f64 = 1.0;

const EVERYONE: usize = usize::MAX;
/// Los que hacen algo más que llegar al motor. Como en `mail.ts`.
const SYNTH: usize = 10;
const CLOSE: usize = 14;
/// El audio, que llega a trozos: qué es, cuántos bytes tiene y sus números, y cada trozo. Como en `native-memory.ts`.
const DATA: usize = 64;
const CHUNK: usize = 65;
/// Lo que lleva cada mensaje delante: cuántos números son, para quién y qué es.
const HEAD: usize = 3;

/// Un audio que está llegando, y lo que es cuando ha llegado entero.
struct Data {
    kind: usize,
    numbers: Vec<f64>,
    bytes: usize,
    words: Vec<f64>,
}

impl Data {
    fn whole(&self) -> bool {
        8 * self.words.len() >= self.bytes
    }
    fn floats(&self) -> &[f32] {
        // SAFETY: hay `bytes` bytes ya escritos, y cualquiera vale como muestra.
        unsafe { std::slice::from_raw_parts(self.words.as_ptr().cast(), self.bytes / 4) }
    }
    fn shorts(&self) -> &[i16] {
        // SAFETY: igual.
        unsafe { std::slice::from_raw_parts(self.words.as_ptr().cast(), self.bytes / 2) }
    }
    fn number(&self, i: usize) -> f64 {
        self.numbers.get(i).copied().unwrap_or(0.0)
    }
}
/// Lo que puede ser. Como `DATA_KINDS` de `native-memory.ts`.
const SAMPLE: usize = 0;
const SWAP: usize = 1;
const TABLE: usize = 2;
const BANK: usize = 3;
const IMPULSE: usize = 4;
/// Un mensaje tan largo que no cabría de una vez.
const MAIL: usize = 5;

/// Lo que se copia a trozos a un canal. De un sample: hasta dónde, si ya hay sitio.
#[derive(Default)]
struct Feeding {
    sample: Option<(Data, Option<usize>)>,
    /// Quien ha preguntado si ya ha llegado: se le contesta cuando esté entero.
    pings: usize,
    bank: Option<(Data, *mut i16, usize)>,
    synth: Option<f64>,
}

/// Lo que ya no hace falta se suelta en otro hilo: devolver memoria puede tardar.
pub type Trash = Box<dyn Send>;

/// Lo que se le puede pedir desde fuera de la página.
pub enum Order {
    /// De dónde sale lo que entra.
    Input(Option<Tap>),
}

pub struct Player {
    frame: f64,
    shared: Shared,
    /// Avisa a la página de que tiene algo que leer.
    bell: Box<dyn Fn() + Send>,
    orders: Receiver<Order>,
    trash: Sender<Trash>,
    mail: Vec<f64>,
    arriving: Vec<(usize, Data)>,
    feeding: Vec<Feeding>,
    input: Option<Tap>,
    /// De los partes del motor, lo que ya se ha contado: números y muestras.
    told: (usize, usize),
    crew: Crew,
    /// Lo calculado que aún no se ha pedido.
    left: VecDeque<[f32; 2]>,
}

/// Lo que se ha elegido en la configuración: con ayuda cuando pesa, siempre o nunca. En el orden de `CORES` de `core/performance.ts`.
pub static CORES: AtomicU8 = AtomicU8::new(0);
const ALL: u8 = 1;
const ONE: u8 = 2;

/// Si hace falta ayuda.
struct Crew {
    /// Lo que dura un bloque, en segundos.
    block: f64,
    helped: bool,
    /// Sin mirar lo que pesa: fuera del tiempo real, cuanto antes mejor.
    always: bool,
    /// Lo que se tarda sin ayuda, sobre lo que dura, suavizado.
    alone: f64,
    /// Bloques con ayuda desde que se probó sin ella.
    since: f64,
}

impl Crew {
    /// Si el bloque que viene se hace con ayuda.
    fn next(&self) -> bool {
        self.always || (self.helped && self.since * self.block < PROBE)
    }
    /// Lo que ha tardado uno, en segundos.
    fn took(&mut self, helped: bool, seconds: f64) {
        if helped {
            self.since += 1.0;
            return;
        }
        // Lo que ha pasado desde la última prueba.
        let gone = (self.since + 1.0) * self.block;
        self.since = 0.0;
        let load = (seconds / self.block).min(1.0);
        // Al subir, en dos o tres bloques: esperar más sería un corte, y con uno solo valdría cualquier tropiezo.
        self.alone += (load - self.alone) * if load > self.alone { RISE } else { 1.0 - (-gone / FALL).exp() };
        self.helped = self.alone > if self.helped { ALONE } else { HELP };
    }
}
// SAFETY: los punteros son del motor, que solo toca quien tiene el `Player`.
unsafe impl Send for Player {}

fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

impl Player {
    /// Uno cada vez: el motor es de todo el programa. `helpers`, los hilos que ayudan, y lo primero que hace cada uno.
    pub fn new(rate: f64, shared: Shared, bell: Box<dyn Fn() + Send>, orders: Receiver<Order>, trash: Sender<Trash>, helpers: usize, start: fn()) -> Self {
        dsp::init(rate);
        dsp::set_helpers(helpers, start);
        Player {
            frame: 0.0, shared, bell, orders, trash, mail: Vec::with_capacity(4096), arriving: Vec::new(), feeding: Vec::new(), input: None,
            told: (0, 0), crew: Crew { block: BLOCK as f64 / rate, always: false, helped: false, alone: 0.0, since: 0.0 }, left: VecDeque::with_capacity(2 * BLOCK),
        }
    }

    /// El frame que toca pedir.
    pub fn frame(&self) -> f64 {
        self.frame - self.left.len() as f64
    }

    #[cfg_attr(not(windows), expect(dead_code))]
    pub fn always_helped(&mut self) {
        self.crew.always = true;
    }

    /// Aplica lo que quepa de lo que haya llegado, sin calcular nada: para tenerlo todo antes de empezar. Si ya no queda nada.
    #[cfg_attr(not(windows), expect(dead_code))]
    pub fn load(&mut self) -> bool {
        self.read();
        self.feed();
        self.shared.inbox().len() == 0 && self.feeding.iter().all(|f| f.sample.is_none() && f.bank.is_none())
    }

    /// Aplica lo que haya llegado.
    fn read(&mut self) {
        while let Ok(order) = self.orders.try_recv() {
            match order {
                Order::Input(tap) => {
                    if let Some(old) = std::mem::replace(&mut self.input, tap) {
                        let _ = self.trash.send(Box::new(old));
                    }
                }
            }
        }
        let shared = self.shared;
        let ring = shared.inbox();
        let mut read = 0;
        while read < READ && ring.len() >= HEAD {
            let mut head = [0.0; HEAD];
            ring.peek(0, &mut head);
            // La página escribe cada uno entero antes de decirlo.
            let size = (head[0] as usize).max(HEAD);
            self.receive(&ring, if head[1] < 0.0 { EVERYONE } else { head[1] as usize }, head[2] as usize, size - HEAD);
            ring.skip(size);
            read += size;
        }
    }

    fn receive(&mut self, ring: &Ring<'_>, to: usize, kind: usize, count: usize) {
        if kind == CHUNK {
            let Some(i) = self.arriving.iter().position(|a| a.0 == to) else { return };
            let words = &mut self.arriving[i].1.words;
            let from = words.len();
            words.resize(from + count, 0.0);
            ring.peek(HEAD, &mut words[from..]);
        } else {
            let mut numbers = std::mem::take(&mut self.mail);
            numbers.resize(count, 0.0);
            ring.peek(HEAD, &mut numbers);
            if kind == DATA {
                let bytes = numbers[1] as usize;
                let data = Data { kind: numbers[0] as usize, numbers: numbers[2..].to_vec(), bytes, words: Vec::with_capacity(bytes.div_ceil(8)) };
                self.arriving.retain(|a| a.0 != to);
                self.arriving.push((to, data));
            } else {
                self.command(to, kind, &numbers);
            }
            self.mail = numbers;
            if kind != DATA {
                return;
            }
        }
        if let Some(i) = self.arriving.iter().position(|a| a.0 == to && a.1.whole()) {
            let (_, data) = self.arriving.swap_remove(i);
            self.accept(to, data);
        }
    }

    fn channel(&mut self, to: usize) -> &mut Feeding {
        if self.feeding.len() <= to {
            self.feeding.resize_with(to + 1, Feeding::default);
        }
        &mut self.feeding[to]
    }

    fn command(&mut self, to: usize, kind: usize, numbers: &[f64]) {
        if to != EVERYONE {
            let c = self.channel(to);
            // Otro instrumento, u otro canal: lo que estuviera llegando ya no es para nadie.
            if kind == SYNTH && c.synth != numbers.first().copied() {
                c.synth = numbers.first().copied();
                c.bank = None;
            }
            if kind == CLOSE || kind == dsp::host::OPEN {
                *c = Feeding::default();
            }
            if kind == dsp::host::PING && c.sample.is_some() {
                c.pings += 1;
                return;
            }
        }
        let at = dsp::mail_ptr(numbers.len());
        // SAFETY: el motor acaba de hacer sitio para esos números.
        unsafe { at.copy_from_nonoverlapping(numbers.as_ptr(), numbers.len()) };
        dsp::command(to, kind);
    }

    /// Un audio que ha llegado entero.
    fn accept(&mut self, to: usize, data: Data) {
        if to != EVERYONE {
            dsp::select_channel(to);
        }
        match data.kind {
            SAMPLE | SWAP => {
                let old = self.channel(to).sample.replace((data, None));
                self.drop_later(old);
                // Uno corto queda puesto ya, antes de la próxima nota.
                return self.feed_sample(to);
            }
            TABLE => {
                let table = data.floats();
                let at = dsp::synth_table(data.number(0) as usize, table.len() / FRAME);
                if !at.is_null() {
                    // SAFETY: igual.
                    unsafe { at.copy_from_nonoverlapping(table.as_ptr(), table.len()) };
                }
            }
            BANK => {
                let at = dsp::synth_bank(data.numbers.len() / dsp::multi::ZONE, data.shorts().len());
                self.channel(to).bank = (!at.is_null()).then_some((data, at, 0));
                return self.feed_bank(to);
            }
            IMPULSE => {
                let (track, slot, sides) = (data.number(0) as usize, data.number(1) as usize, data.floats());
                let at = dsp::effect_impulse(track, slot, sides.len() / 2);
                if !at.is_null() {
                    // SAFETY: igual: los dos lados seguidos.
                    unsafe { at.copy_from_nonoverlapping(sides.as_ptr(), sides.len()) };
                    dsp::effect_impulse_ready(track, slot);
                }
            }
            MAIL => self.command(to, data.number(0) as usize, &data.words),
            _ => {}
        }
        self.drop_later(data);
    }

    fn drop_later(&self, old: impl Send + 'static) {
        let _ = self.trash.send(Box::new(old));
    }

    /// Un trozo del sample nuevo.
    fn feed_sample(&mut self, to: usize) {
        let Some((x, at)) = &mut self.feeding[to].sample else { return };
        let (frames, sides) = (x.number(1) as usize, x.number(2) as usize);
        if at.is_none() {
            if dsp::begin_sample(frames, sides, x.number(0)) == 0 {
                return;
            }
            *at = Some(0);
        }
        let done = at.get_or_insert(0);
        let mut space = dsp::chunk_size();
        // Un lado acaba donde empieza el otro, y cada trozo es de uno solo.
        while space > 0 && *done < frames * sides {
            let count = space.min(frames - *done % frames);
            // SAFETY: cabe hasta `chunk_size`.
            unsafe { dsp::chunk_ptr().copy_from_nonoverlapping(x.floats()[*done..].as_ptr(), count) };
            dsp::push_chunk(count);
            *done += count;
            space -= count;
        }
        if *done >= frames * sides {
            dsp::commit_sample();
            let c = &mut self.feeding[to];
            let (old, pings) = (c.sample.take(), std::mem::take(&mut c.pings));
            self.drop_later(old);
            (0..pings).for_each(|_| dsp::command(to, dsp::host::PING));
        }
    }

    /// Un trozo de los samples de un instrumento.
    fn feed_bank(&mut self, to: usize) {
        let Some((x, at, done)) = &mut self.feeding[to].bank else { return };
        let pcm = x.shorts();
        let count = FEED.min(pcm.len() - *done);
        // SAFETY: `synth_bank` hizo sitio para todo, y no se mueve hasta que se le pida otro.
        unsafe { at.add(*done).copy_from_nonoverlapping(pcm[*done..].as_ptr(), count) };
        *done += count;
        if *done < pcm.len() {
            return;
        }
        // SAFETY: igual, para las zonas.
        unsafe { dsp::synth_bank_zones().copy_from_nonoverlapping(x.numbers.as_ptr(), x.numbers.len()) };
        dsp::synth_bank_ready();
        if let Some((old, ..)) = self.feeding[to].bank.take() {
            self.drop_later(old);
        }
    }

    fn feed(&mut self) {
        for i in 0..self.feeding.len() {
            if self.feeding[i].sample.is_some() || self.feeding[i].bank.is_some() {
                dsp::select_channel(i);
                self.feed_sample(i);
                self.feed_bank(i);
            }
        }
    }

    /// Llena lo que pide la tarjeta, intercalado: los dos primeros canales; los demás, callados.
    pub fn render(&mut self, out: &mut [f32], channels: usize) {
        if let Some(tap) = &mut self.input {
            tap.begin(out.len() / channels, seconds());
        }
        for place in out.chunks_exact_mut(channels) {
            if self.left.is_empty() {
                self.block();
            }
            let [l, r] = self.left.pop_front().unwrap_or_default();
            place.fill(0.0);
            if channels == 1 {
                place[0] = (l + r) / 2.0;
            } else {
                (place[0], place[1]) = (l, r);
            }
        }
    }

    fn block(&mut self) {
        let began = Instant::now();
        self.read();
        self.feed();
        let helped = match CORES.load(Ordering::Relaxed) {
            ALL => true,
            ONE if !self.crew.always => false,
            _ => self.crew.next(),
        };
        dsp::use_helpers(helped);
        dsp::conduct(self.frame, BLOCK);
        let sound = self.input.as_mut().is_some_and(|tap| {
            // SAFETY: `BLOCK` cabe en la entrada del motor, y nadie más la toca.
            let [l, r] = [0, 1].map(|side| unsafe { std::slice::from_raw_parts_mut(dsp::in_ptr(side), BLOCK) });
            tap.read(l, r);
            true
        });
        dsp::hear(BLOCK, u32::from(sound));
        dsp::conduct_end(BLOCK, now_ms());
        self.frame += BLOCK as f64;
        // SAFETY: igual con la salida, mientras se copia.
        let [l, r] = [0, 1].map(|side| unsafe { std::slice::from_raw_parts(dsp::out_ptr(side), BLOCK) });
        self.left.extend(l.iter().zip(r).map(|(l, r)| [*l, *r]));
        self.shared.show(l, r);
        let seconds = began.elapsed().as_secs_f64();
        self.crew.took(helped, seconds);
        dsp::report_load(seconds * 1000.0, BLOCK);
        self.tell();
    }

    /// Cuenta a la página lo que tenga que contar el motor. Lo que no quepa, en el siguiente bloque.
    fn tell(&mut self) {
        let (count, samples) = (dsp::reports(), dsp::report_samples());
        if count == 0 {
            return;
        }
        // SAFETY: son del motor, que no los cambia hasta `reports_sent` o hasta que haga otro bloque.
        let (numbers, samples) = unsafe { (std::slice::from_raw_parts(dsp::reports_ptr(), count), std::slice::from_raw_parts(dsp::report_samples_ptr(), samples)) };
        let shared = self.shared;
        let ring = shared.outbox();
        let (mut at, mut sample) = self.told;
        while at < count {
            // Qué es, cuántos números y cuántas muestras, y los números.
            let next = at + 3 + numbers[at + 1] as usize;
            let heard = &samples[sample..sample + numbers[at + 2] as usize];
            let words = &mut self.mail;
            words.clear();
            words.resize(heard.len().div_ceil(2), 0.0);
            // SAFETY: cada hueco son dos muestras.
            unsafe { words.as_mut_ptr().cast::<f32>().copy_from_nonoverlapping(heard.as_ptr(), heard.len()) };
            if !ring.push(&[&[(1 + next - at + words.len()) as f64], &numbers[at..next], words]) {
                break;
            }
            (at, sample) = (next, sample + heard.len());
        }
        self.told = (at, sample);
        if at == count {
            dsp::reports_sent();
            self.told = (0, 0);
        }
        if shared.waiting() {
            (self.bell)();
        }
    }

    /// Dice por dónde va el audio.
    pub fn tick(&mut self, clock: Clock) {
        let input = self.input.as_ref().map_or(0.0, |tap| tap.latency());
        self.shared.tick(Clock { made: self.frame(), input, ..clock });
    }
}

#[cfg(test)]
mod tests {
    use super::super::shared::tests::Memory;
    use super::*;
    use std::sync::mpsc::channel;

    /// Los números de los partes que haya, por lo que son. Como `REPORT` en `mail.ts`.
    fn reports(shared: Shared) -> Vec<(usize, Vec<f64>)> {
        let ring = shared.outbox();
        let mut all = Vec::new();
        while ring.len() > 0 {
            let mut size = [0.0];
            ring.peek(0, &mut size);
            let mut one = vec![0.0; size[0] as usize - 1];
            ring.peek(1, &mut one);
            ring.skip(1 + one.len());
            all.push((one[0] as usize, one[3..3 + one[1] as usize].to_vec()));
        }
        all
    }

    #[test]
    fn lo_que_manda_la_pagina_suena_y_lo_que_pide_se_contesta() {
        let _one = super::super::ENGINE.lock();
        const PONG: usize = 0;
        const CLOSED: usize = 1;
        const NOTE: usize = 0;
        let mut memory = Memory::new();
        let shared = memory.shared();
        let ((_orders, inbox), (trash, thrown), (ring, rung)) = (channel(), channel(), channel());
        let mut player = Player::new(48000.0, shared, Box::new(move || ring.send(()).unwrap()), inbox, trash, 2, || {});
        let page = shared.inbox();
        let send = |to: f64, kind: usize, numbers: &[f64]| assert!(page.push(&[&[(HEAD + numbers.len()) as f64, to, kind as f64], numbers]));
        let mut out = vec![0.0; 2 * BLOCK];
        // Un sample largo, que llega a trozos y se copia a trozos: hasta que no está entero, no se contesta.
        const CHUNKS: usize = 4;
        let sample = vec![0.5f32; CHUNKS * dsp::chunk_size()];
        send(0.0, dsp::host::OPEN, &[8.0]);
        send(0.0, DATA, &[SAMPLE as f64, 4.0 * sample.len() as f64, 48000.0, sample.len() as f64, 1.0]);
        for part in sample.chunks(1000) {
            let words: Vec<f64> = part.chunks(2).map(|p| f64::from_bits(u64::from(p[0].to_bits()) | u64::from(p[1].to_bits()) << 32)).collect();
            send(0.0, CHUNK, &words);
        }
        send(0.0, dsp::host::PING, &[]);
        // La página espera un aviso.
        shared.ask();
        let pong = |r: &[(usize, Vec<f64>)]| r.iter().any(|r| *r == (PONG, vec![0.0]));
        for _ in 1..CHUNKS {
            player.render(&mut out, 2);
            assert!(!pong(&reports(shared)));
        }
        player.render(&mut out, 2);
        assert!(pong(&reports(shared)));
        assert_eq!(rung.try_iter().count(), 1);
        assert!(thrown.try_iter().count() > 0);
        assert!(out.iter().all(|x| *x == 0.0));
        // Una nota al tono del sample: sale tal cual, por los dos lados.
        send(0.0, NOTE, &[f64::NAN, 0.0, 60.0, 9.0, 60.0, 60.0, 1.0, 0.0, 9.0, f64::INFINITY, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        // Lo que pide la tarjeta no tiene por qué ser un bloque justo.
        let mut odd = vec![0.0; 2 * 441];
        (0..10).for_each(|_| player.render(&mut odd, 2));
        assert_eq!(player.frame(), ((CHUNKS * BLOCK) + 4410) as f64);
        assert!(odd.iter().all(|x| *x > 0.1), "{:?}", &odd[..8]);
        send(0.0, CLOSE, &[]);
        (0..100).for_each(|_| player.render(&mut out, 2));
        assert!(reports(shared).iter().any(|r| *r == (CLOSED, vec![0.0])));
        assert!(out.iter().all(|x| *x == 0.0));
    }

    #[test]
    fn se_pide_ayuda_solo_cuando_pesa_y_se_deja_de_pedir_cuando_ya_no() {
        let mut crew = Crew { block: 0.002, always: false, helped: false, alone: 0.0, since: 0.0 };
        let run = |crew: &mut Crew, load: f64, seconds: f64| {
            let mut helped = 0;
            let blocks = (seconds / crew.block) as usize;
            for _ in 0..blocks {
                let with = crew.next();
                helped += usize::from(with);
                crew.took(with, crew.block * if with { load / 3.0 } else { load });
            }
            helped as f64 / blocks as f64
        };
        assert_eq!(run(&mut crew, 0.2, 5.0), 0.0);
        // Un bloque suelto que tarda mucho más no cuenta: abrir una canción, o el sistema, que se ha ido a otra cosa.
        crew.took(false, crew.block * 9.0);
        assert_eq!(run(&mut crew, 0.1, 1.0), 0.0);
        // Una canción que pesa: en unos bloques ya la tiene, y casi nunca se prueba sin ella.
        assert!(run(&mut crew, 0.8, 0.1) > 0.9);
        assert!(run(&mut crew, 0.8, 5.0) > 0.99);
        // Al dejar de pesar la suelta en un par de segundos.
        run(&mut crew, 0.05, 2.0);
        assert_eq!(run(&mut crew, 0.05, 1.0), 0.0);
    }
}
