//! De muestras a un archivo MP3 (MPEG-1, capa III) de caudal fijo.

use crate::analysis::{Bands, Filter, GRANULE, SLOTS, Shape};
use crate::bits::Bits;
use crate::hearing::Hearing;
use crate::quantise::{Block, Coded, Rules};
use crate::tables::RATES;
use std::collections::VecDeque;

/// Muestras de una trama, por canal.
pub const FRAME: usize = 2 * GRANULE;
/// Lo que tarda en salir una muestra al leer el archivo: 481 de las bandas y una mitad de la MDCT.
const DELAY: usize = 481 + GRANULE;
/// De esas, las que pone quien lo lee. Se dan por sabidas en la cabecera.
const DECODER: usize = 529;
/// Lo que hay que tener delante para calcular las bandas de una muestra.
const PAST: usize = 480;
/// Veces que tiene que subir la energía de golpe para partir el bloque.
const ATTACK: f32 = 8.0;

/// Lo más por debajo de lo que se oye que se lleva el ruido, en decibelios. De ahí para abajo no merece la pena.
const FINEST: f32 = -40.0;

/// Una mitad ya en bandas, por canal.
struct Granule {
    bands: Vec<Bands>,
    /// Hay un golpe que pide partir este bloque.
    sharp: bool,
}

pub struct Encoder {
    rate: u32,
    rate_index: usize,
    kbps: u32,
    channels: usize,
    filter: Filter,
    hearing: Hearing,
    rules: Rules,
    /// Líneas que se guardan: las de más arriba se quitan.
    kept: usize,
    pcm: Vec<Vec<f32>>,
    ahead: VecDeque<Granule>,
    /// Energía de los últimos instantes, para ver los golpes, y si el último cae ya en el bloque siguiente.
    recent: VecDeque<f32>,
    late: bool,
    shape: Shape,
    /// El ruido que cabía en la mitad anterior.
    before: Vec<Option<[f32; GRANULE]>>,
    samples: usize,
    frames: usize,
    /// Lo que sobra de dividir el tamaño de las tramas: cuando llega a uno, una lleva un byte más.
    owed: u32,
    /// Lo que piden de media las tramas, en bits.
    usual: f32,
    /// Cabeceras de las tramas sin completar, con lo que les cabe detrás, y lo que va en ellas.
    waiting: VecDeque<(Vec<u8>, usize)>,
    main: VecDeque<u8>,
    /// Bytes ahorrados: los que la trama siguiente puede usar de las anteriores.
    saved: usize,
    bytes: usize,
    crc: u16,
}

impl Encoder {
    /// `rate` es 44100, 48000 o 32000, y `kbps`, uno de los de la norma desde 64: con menos, no cabe la cabecera.
    pub fn new(rate: u32, channels: usize, kbps: u32) -> Self {
        let rate_index = [44100, 48000, 32000].iter().position(|r| *r == rate).expect("frecuencia");
        assert!(RATES[5..].contains(&kbps) && (1..=2).contains(&channels));
        let top = match kbps * 2 / channels as u32 {
            256.. => 20000,
            192.. => 19000,
            160.. => 18000,
            128.. => 16500,
            96.. => 15000,
            _ => 11000,
        };
        Self {
            rate, rate_index, kbps, channels,
            filter: Filter::new(),
            hearing: Hearing::new(rate),
            rules: Rules::new(rate_index),
            kept: (top as usize * 2 * GRANULE / rate as usize).min(GRANULE),
            pcm: vec![vec![0.0; PAST]; channels],
            ahead: VecDeque::from([Granule { bands: vec![[[0.0; 32]; SLOTS]; channels], sharp: false }]),
            recent: VecDeque::from([0.0; 6]),
            late: false,
            shape: Shape::Long,
            before: vec![None; channels],
            samples: 0, frames: 0, owed: 0, usual: 0.0,
            waiting: VecDeque::new(), main: VecDeque::new(), saved: 0, bytes: 0, crc: 0,
        }
    }

    /// Las tramas que ya están completas.
    pub fn push(&mut self, pcm: &[&[f32]]) -> Vec<u8> {
        self.samples += pcm[0].len();
        let mut out = Vec::new();
        self.feed(pcm, &mut out);
        self.count(&out);
        out
    }

    /// Lo que queda. Después solo falta `header`.
    pub fn finish(&mut self) -> Vec<u8> {
        let mut out = Vec::new();
        let total = (self.samples + DELAY).div_ceil(FRAME);
        let silence = [0.0; FRAME];
        while self.frames < total {
            self.feed(&vec![&silence[..]; self.channels], &mut out);
        }
        // Lo que se haya quedado sin sitio propio va en la última, y lo que falte son ceros.
        while let Some((head, room)) = self.waiting.pop_front() {
            out.extend(head);
            out.extend((0..room).map(|_| self.main.pop_front().unwrap_or(0)));
        }
        self.count(&out);
        out
    }

    fn count(&mut self, out: &[u8]) {
        self.bytes += out.len();
        self.crc = crc(self.crc, out);
    }

    fn feed(&mut self, pcm: &[&[f32]], out: &mut Vec<u8>) {
        for (held, new) in self.pcm.iter_mut().zip(pcm) {
            held.extend_from_slice(new);
        }
        let mut from = 0;
        while self.pcm[0].len() >= from + PAST + GRANULE {
            let bands: Vec<Bands> = (0..self.channels)
                .map(|c| {
                    let mut bands = [[0.0; 32]; SLOTS];
                    self.filter.split(&self.pcm[c][from..from + PAST + GRANULE], &mut bands);
                    bands
                })
                .collect();
            from += GRANULE;
            let sharp = self.listen(&bands);
            self.ahead.push_back(Granule { bands, sharp });
            // Para saber cómo acaba una trama hay que ver lo que viene detrás.
            if self.ahead.len() == 4 && self.frames < (self.samples + DELAY).div_ceil(FRAME) {
                self.frame(out);
                self.ahead.drain(..2);
            }
        }
        for held in &mut self.pcm {
            held.drain(..from);
        }
    }

    /// Busca un golpe: un salto de energía por encima de los graves. Si cae al final, es cosa del bloque siguiente.
    fn listen(&mut self, bands: &[Bands]) -> bool {
        let mut sharp = std::mem::take(&mut self.late);
        for part in 0..SLOTS / 3 {
            let energy: f32 =
                bands.iter().flat_map(|b| &b[part * 3..part * 3 + 3]).flat_map(|row| &row[1..]).map(|x| x * x).sum();
            let mean = self.recent.iter().sum::<f32>() / self.recent.len() as f32;
            if energy > ATTACK * mean + 1e-7 {
                if part < 4 { sharp = true } else { self.late = true }
            }
            self.recent.pop_front();
            self.recent.push_back(energy);
        }
        sharp
    }

    /// Codifica las dos mitades que tocan (`ahead` 1 y 2).
    fn frame(&mut self, out: &mut Vec<u8>) {
        let mut shapes = [Shape::Long; 2];
        let mut lines = vec![[[0.0f32; GRANULE]; 2]; self.channels];
        let mut room = vec![[[0.0f32; GRANULE]; 2]; self.channels];
        for g in 0..2 {
            let after = matches!(self.shape, Shape::Short | Shape::Start);
            let next = self.ahead[g + 2].sharp;
            let shape = match (self.ahead[g + 1].sharp || self.shape == Shape::Start || after && next, after, next) {
                (true, ..) => Shape::Short,
                (_, true, _) => Shape::Stop,
                (_, _, true) => Shape::Start,
                _ => Shape::Long,
            };
            (self.shape, shapes[g]) = (shape, shape);
            for c in 0..self.channels {
                let lines = &mut lines[c][g];
                self.filter.lines(&self.ahead[g].bands[c], &self.ahead[g + 1].bands[c], shape, lines);
                lines[self.kept..].fill(0.0);
                let room = &mut room[c][g];
                if shape == Shape::Short {
                    self.hearing.short(lines, room);
                    self.before[c] = None;
                } else {
                    self.hearing.long(lines, room);
                    let now = *room;
                    // Lo que sube deprisa no tapa lo de antes.
                    if let Some(before) = &self.before[c] {
                        room.iter_mut().zip(before).for_each(|(r, b)| *r = r.min(3.0 * b));
                    }
                    self.before[c] = Some(now);
                }
            }
        }
        let middle = self.channels == 2 && join(&mut lines, &mut room);
        let mut blocks: Vec<Block> = (0..2)
            .flat_map(|g| (0..self.channels).map(move |c| (g, c)))
            .map(|(g, c)| Block::new(&self.rules, shapes[g], &lines[c][g], &room[c][g]))
            .collect();

        let size = 144000 * self.kbps;
        self.owed += size % self.rate;
        let padded = self.owed >= self.rate;
        self.owed -= if padded { self.rate } else { 0 };
        let side = if self.channels == 1 { 17 } else { 32 };
        let own = (size / self.rate) as usize + usize::from(padded) - 4 - side;
        // Lo ahorrado no puede pasar de lo que cabe en la cabecera ni de lo que guarda quien lo lee.
        let most = 511.min(1440usize.saturating_sub(own + 4 + side));
        let coded = self.fit(&mut blocks, own * 8, most * 8);

        let mut head = Bits::default();
        head.put(0xfffb, 16);
        head.put(RATES.iter().position(|r| *r == self.kbps).unwrap() as u32, 4);
        head.put(self.rate_index as u32, 2);
        head.put(u32::from(padded), 1);
        head.put(0, 1);
        head.put(if self.channels == 1 { 3 } else { 1 }, 2);
        head.put(if middle { 2 } else { 0 }, 2);
        head.put(0b0100, 4);
        head.put(self.saved as u32, 9);
        head.put(0, if self.channels == 1 { 5 } else { 3 });
        head.put(0, 4 * self.channels as u32);
        let mut main = Bits::default();
        for block in &coded {
            block.describe(&mut head);
            let from = main.len();
            block.write(&self.rules, &mut main);
            debug_assert_eq!(main.len() - from, block.bits);
        }
        main.close();
        // Lo que no cabe en lo ahorrado se va en ceros.
        while self.saved + own - main.bytes.len() > most {
            main.bytes.push(0);
        }
        self.saved = self.saved + own - main.bytes.len();
        self.main.extend(main.bytes);
        self.waiting.push_back((head.bytes, own));
        self.frames += 1;
        while self.waiting.front().is_some_and(|w| w.1 <= self.main.len()) {
            let (head, room) = self.waiting.pop_front().unwrap();
            out.extend(head);
            out.extend(self.main.drain(..room));
        }
    }

    /// Reparte los bits: el mismo margen sobre lo que se oye en toda la trama, tan bueno como quepa.
    fn fit(&mut self, blocks: &mut [Block], own: usize, most: usize) -> Vec<Coded> {
        let rules = &self.rules;
        let total = |coded: &[Coded]| coded.iter().map(|c| c.bits).sum::<usize>();
        let mut code = |db: f32| -> Vec<Coded> {
            let slack = 10f32.powf(db / 10.0);
            blocks.iter_mut().map(|b| b.code(rules, slack)).collect()
        };
        let first = code(0.0);
        let need = total(&first) as f32;
        if self.usual == 0.0 {
            self.usual = need;
        }
        // Las tramas difíciles gastan de lo ahorrado, y las fáciles lo reponen.
        let share = (need / self.usual.max(1.0)).clamp(0.6, 2.5);
        if need > 100.0 {
            self.usual += 0.03 * (need - self.usual);
        }
        let saved = self.saved * 8;
        let goal = own as f32 * share + 0.25 * (saved as f32 - 0.7 * most as f32);
        let limit = goal.clamp((own * 6 / 10) as f32, (own + saved) as f32) as usize;
        // El último byte se rellena.
        let limit = limit.max((own + saved).saturating_sub(most)) & !7;
        let fits = |coded: &[Coded]| total(coded) <= limit && coded.iter().all(|c| c.bits < 4096);

        // Cada bit de más o de menos por línea son unos 6 dB: se va al sitio en pocos saltos, y al final, por mitades.
        let (mut good, mut bad): (Option<(f32, Vec<Coded>)>, Option<f32>) = (None, None);
        let (mut db, mut coded) = (0.0, first);
        for _ in 0..12 {
            let bits = total(&coded) as f32;
            let jump = (bits - limit as f32) / blocks_of(&coded) * 6.0;
            if fits(&coded) {
                let near = bits > limit as f32 * 0.99;
                good = Some((db, coded));
                if near || db <= FINEST {
                    break;
                }
            } else {
                bad = Some(db);
            }
            db = match (&good, bad) {
                (Some((good, _)), Some(bad)) if good - bad < 0.2 => break,
                (Some((good, _)), Some(bad)) => (db + jump).clamp(bad + 0.25 * (good - bad), bad + 0.75 * (good - bad)),
                (Some(_), None) => (db + jump.min(-0.5)).max(FINEST),
                _ => db + jump.max(1.0),
            };
            coded = code(db);
        }
        match good {
            Some((_, coded)) => coded,
            None => (3..).map(|i| code(i as f32 * 20.0)).find(|c| fits(c)).unwrap(),
        }
    }

    /// La primera trama, que no suena: cuánto dura y por dónde empieza y acaba la música.
    pub fn header(&self) -> Vec<u8> {
        let side = if self.channels == 1 { 17 } else { 32 };
        let size = (144000 * self.kbps / self.rate) as usize;
        let mut out = Bits::default();
        out.put(0xfffb, 16);
        out.put(RATES.iter().position(|r| *r == self.kbps).unwrap() as u32, 4);
        out.put(self.rate_index as u32, 2);
        out.put(0, 2);
        out.put(if self.channels == 1 { 0xc4 } else { 0x44 }, 8);
        let mut out = out.bytes;
        out.resize(4 + side, 0);
        out.extend(b"Info");
        out.extend(15u32.to_be_bytes());
        out.extend((self.frames as u32).to_be_bytes());
        out.extend(((self.bytes + size) as u32).to_be_bytes());
        out.extend((0..100).map(|i| (i * 256 / 100) as u8));
        out.extend(100u32.to_be_bytes());
        out.extend(b"mudio    ");
        // Caudal fijo, y hasta dónde llega de agudo.
        out.push(1);
        out.push((self.kept * self.rate as usize / 2 / GRANULE / 100) as u8);
        out.extend([0; 9]);
        out.push(self.kbps.min(255) as u8);
        let delay = DELAY - DECODER;
        let after = (self.frames * FRAME).saturating_sub(self.samples + delay);
        out.extend(&((delay << 12 | after) as u32).to_be_bytes()[1..]);
        out.extend([0; 4]);
        out.extend(((self.bytes + size) as u32).to_be_bytes());
        out.extend(self.crc.to_be_bytes());
        let own = crc(0, &out);
        out.extend(own.to_be_bytes());
        out.resize(size, 0);
        out
    }
}

/// Líneas que no son cero.
fn blocks_of(coded: &[Coded]) -> f32 {
    coded.iter().map(|c| c.plan.pairs * 2).sum::<usize>().max(100) as f32
}

/// Si sale a cuenta, cambia izquierda y derecha por el centro y los lados.
fn join(lines: &mut [[[f32; GRANULE]; 2]], room: &mut [[[f32; GRANULE]; 2]]) -> bool {
    let cost = |x: f32, room: f32| (1.0 + x * x / room).log2();
    let (mut apart, mut together) = (0.0, 0.0);
    for g in 0..2 {
        for i in 0..GRANULE {
            let (l, r) = (lines[0][g][i], lines[1][g][i]);
            let least = room[0][g][i].min(room[1][g][i]);
            apart += cost(l, room[0][g][i]) + cost(r, room[1][g][i]);
            together += cost((l + r) * 0.5f32.sqrt(), least) + cost((l - r) * 0.5f32.sqrt(), least);
        }
    }
    if together >= apart {
        return false;
    }
    let (left, right) = lines.split_at_mut(1);
    let (first, second) = room.split_at_mut(1);
    for g in 0..2 {
        for i in 0..GRANULE {
            let (l, r) = (&mut left[0][g][i], &mut right[0][g][i]);
            (*l, *r) = ((*l + *r) * 0.5f32.sqrt(), (*l - *r) * 0.5f32.sqrt());
            let (a, b) = (&mut first[0][g][i], &mut second[0][g][i]);
            *a = a.min(*b);
            *b = *a;
        }
    }
    true
}

/// La suma de comprobación de la cabecera.
fn crc(mut held: u16, bytes: &[u8]) -> u16 {
    for byte in bytes {
        held ^= *byte as u16;
        for _ in 0..8 {
            held = held >> 1 ^ if held & 1 == 1 { 0xa001 } else { 0 };
        }
    }
    held
}
