//! Codificador FLAC (RFC 9639): bloques de tamaño fijo, estéreo conjunto, predictores fijos y LPC, y residuo
//! Rice por particiones.

use crate::md5::Md5;

pub const BLOCK: usize = 4096;
/// El máximo con el que cualquier reproductor puede leer el archivo según llega.
const MAX_LPC: usize = 12;
const PRECISION: u32 = 15;
const MAX_PARTITIONS: u32 = 6;

#[derive(Default)]
struct Bits {
    out: Vec<u8>,
    held: u64,
    count: u32,
}

impl Bits {
    /// Los `bits` de abajo de `value`, hasta 32.
    fn put(&mut self, value: u64, bits: u32) {
        self.held = self.held << bits | value & ((1 << bits) - 1);
        self.count += bits;
        while self.count >= 8 {
            self.count -= 8;
            self.out.push((self.held >> self.count) as u8);
        }
    }

    fn signed(&mut self, value: i64, bits: u32) {
        self.put(value as u64, bits);
    }

    fn rice(&mut self, residual: i32, k: u32) {
        let folded = fold(residual);
        let mut high = folded >> k;
        while high >= 32 {
            self.put(0, 32);
            high -= 32;
        }
        self.put(1, high + 1);
        self.put(folded.into(), k);
    }

    fn align(&mut self) {
        if self.count > 0 {
            self.put(0, 8 - self.count);
        }
    }
}

/// Los signos alternados: 0, -1, 1, -2, 2…
fn fold(x: i32) -> u32 {
    ((x << 1) ^ (x >> 31)) as u32
}

fn crc8(data: &[u8]) -> u8 {
    data.iter().fold(0, |crc, b| (0..8).fold(crc ^ b, |c, _| c << 1 ^ if c & 0x80 != 0 { 0x07 } else { 0 }))
}

fn crc16_table() -> [u16; 256] {
    std::array::from_fn(|i| (0..8).fold((i as u16) << 8, |c, _| c << 1 ^ if c & 0x8000 != 0 { 0x8005 } else { 0 }))
}

enum Predictor {
    Constant,
    Verbatim,
    Fixed,
    Lpc { coefficients: Vec<i32>, shift: u32 },
}

struct Subframe {
    predictor: Predictor,
    /// Muestras que van tal cual, antes de poder predecir.
    order: usize,
    residual: Vec<i32>,
    rice: Vec<u32>,
    /// Lo que ocupa, en bits. Aproximado: solo sirve para comparar.
    cost: u64,
}

/// Parte el residuo en trozos, cada uno con su parámetro Rice, del modo que menos ocupe.
fn partition(residual: &[i32], order: usize, limit: u32) -> (Vec<u32>, u64) {
    let block = residual.len() + order;
    let mut most = 0;
    while most < MAX_PARTITIONS && block % (2 << most) == 0 && block >> (most + 1) > order {
        most += 1;
    }
    let size = block >> most;
    let mut sums: Vec<(u64, u64)> = (0..1 << most)
        .map(|i| {
            let part = &residual[(i * size).saturating_sub(order)..(i + 1) * size - order];
            (part.iter().map(|&r| u64::from(fold(r))).sum(), part.len() as u64)
        })
        .collect();
    let mut best = (Vec::new(), u64::MAX);
    loop {
        let mut cost = 0;
        let rice = sums
            .iter()
            .map(|&(sum, count)| {
                let k = (sum / count.max(1) + 1).ilog2().saturating_sub(1);
                let bits = |k: u32| count * u64::from(k + 1) + (sum >> k);
                let k = [k, k + 1].map(|k| k.min(limit)).into_iter().min_by_key(|&k| bits(k)).unwrap();
                cost += 5 + bits(k);
                k
            })
            .collect();
        if cost < best.1 {
            best = (rice, cost);
        }
        if sums.len() == 1 {
            return best;
        }
        sums = sums.chunks_exact(2).map(|p| (p[0].0 + p[1].0, p[0].1 + p[1].1)).collect();
    }
}

/// El predictor fijo que deja menos residuo, con él.
fn fixed(samples: &[i32]) -> (usize, Vec<i32>) {
    let mut now: Vec<i64> = samples.iter().map(|&x| x.into()).collect();
    let mut best = (0, now.clone());
    let mut least = u64::MAX;
    for order in 0..=4.min(samples.len() - 1) {
        if order > 0 {
            now = now.windows(2).map(|w| w[1] - w[0]).collect();
        }
        // Comparar todos sobre las mismas muestras.
        let sum = now[4.min(samples.len() - 1) - order..].iter().map(|r| r.unsigned_abs()).sum();
        if sum < least {
            least = sum;
            best = (order, now.clone());
        }
    }
    (best.0, best.1.into_iter().map(|r| r as i32).collect())
}

/// Los coeficientes de cada orden y la energía que no predicen, por Levinson-Durbin.
fn levinson(correlation: &[f64]) -> Vec<(Vec<f64>, f64)> {
    let mut error = correlation[0];
    let mut now: Vec<f64> = Vec::new();
    let mut all = Vec::new();
    for i in 1..correlation.len() {
        if error <= 0.0 {
            break;
        }
        let reflection = (correlation[i] - now.iter().enumerate().map(|(j, c)| c * correlation[i - 1 - j]).sum::<f64>()) / error;
        let previous = now.clone();
        for (j, c) in now.iter_mut().enumerate() {
            *c -= reflection * previous[i - 2 - j];
        }
        now.push(reflection);
        error *= 1.0 - reflection * reflection;
        all.push((now.clone(), error));
    }
    all
}

fn lpc(samples: &[i32], window: &[f64]) -> Option<(Vec<i32>, u32, Vec<i32>)> {
    let n = samples.len();
    if n <= 4 * MAX_LPC {
        return None;
    }
    let shaped: Vec<f64> = samples.iter().zip(window).map(|(&x, w)| f64::from(x) * w).collect();
    let correlation: Vec<f64> =
        (0..=MAX_LPC).map(|lag| shaped[lag..].iter().zip(&shaped).map(|(a, b)| a * b).sum()).collect();
    // Más orden predice mejor, pero cada coeficiente ocupa lo suyo.
    let cost = |order: usize, error: f64| 0.5 * n as f64 * (error.max(1e-9) / n as f64).log2().max(0.0) + (order as u32 * PRECISION) as f64;
    let (coefficients, _) = levinson(&correlation)
        .into_iter()
        .min_by(|a, b| cost(a.0.len(), a.1).total_cmp(&cost(b.0.len(), b.1)))?;

    let top = coefficients.iter().fold(0.0f64, |m, c| m.max(c.abs()));
    if !top.is_finite() || top == 0.0 {
        return None;
    }
    let shift = (PRECISION as i32 - 2 - top.log2().floor() as i32).min(15);
    if shift < 0 {
        return None;
    }
    let most = (1 << (PRECISION - 1)) - 1;
    let mut left = 0.0;
    let whole: Vec<i32> = coefficients
        .iter()
        .map(|c| {
            // Lo que se pierde al redondear uno se compensa en el siguiente.
            let exact = c * f64::from(1 << shift) + left;
            let rounded = (exact.round() as i32).clamp(-most - 1, most);
            left = exact - f64::from(rounded);
            rounded
        })
        .collect();

    let order = whole.len();
    let mut residual = Vec::with_capacity(n - order);
    for w in samples.windows(order + 1) {
        let guess: i64 = whole.iter().zip(w[..order].iter().rev()).map(|(&c, &x)| i64::from(c) * i64::from(x)).sum();
        let r = i64::from(w[order]) - (guess >> shift);
        // El formato no admite residuos que no quepan en 32 bits.
        if r.abs() > i64::from(i32::MAX >> 1) {
            return None;
        }
        residual.push(r as i32);
    }
    Some((whole, shift as u32, residual))
}

fn analyse(samples: &[i32], bits: u32, window: &[f64]) -> Subframe {
    let n = samples.len() as u64;
    let plain = |predictor, cost| Subframe { predictor, order: 0, residual: Vec::new(), rice: Vec::new(), cost };
    if samples.iter().all(|x| x == &samples[0]) {
        return plain(Predictor::Constant, 8 + u64::from(bits));
    }
    let limit = if bits > 17 { 30 } else { 14 };
    let finish = |predictor, residual: Vec<i32>, order: usize, extra: u64| {
        let (rice, cost) = partition(&residual, order, limit);
        Subframe { predictor, order, residual, rice, cost: 14 + cost + order as u64 * u64::from(bits) + extra }
    };
    let (order, residual) = fixed(samples);
    let mut best = finish(Predictor::Fixed, residual, order, 0);
    if let Some((coefficients, shift, residual)) = lpc(samples, window) {
        let order = coefficients.len();
        let other = finish(Predictor::Lpc { coefficients, shift }, residual, order, 9 + order as u64 * u64::from(PRECISION));
        if other.cost < best.cost {
            best = other;
        }
    }
    if best.cost < n * u64::from(bits) { best } else { plain(Predictor::Verbatim, 8 + n * u64::from(bits)) }
}

fn write(out: &mut Bits, samples: &[i32], bits: u32, frame: &Subframe) {
    let Subframe { predictor, order, residual, rice, .. } = frame;
    let kind = match predictor {
        Predictor::Constant => 0,
        Predictor::Verbatim => 1,
        Predictor::Fixed => 8 | order,
        Predictor::Lpc { .. } => 32 | (order - 1),
    };
    out.put((kind as u64) << 1, 8);
    let raw = match predictor {
        Predictor::Constant => 1,
        Predictor::Verbatim => samples.len(),
        _ => *order,
    };
    for &x in &samples[..raw] {
        out.signed(x.into(), bits);
    }
    if let Predictor::Lpc { coefficients, shift } = predictor {
        out.put(u64::from(PRECISION - 1), 4);
        out.put(u64::from(*shift), 5);
        for &c in coefficients {
            out.signed(c.into(), PRECISION);
        }
    }
    if rice.is_empty() {
        return;
    }
    let wide = bits > 17;
    out.put(wide.into(), 2);
    out.put(rice.len().ilog2().into(), 4);
    let size = samples.len() / rice.len();
    for (i, &k) in rice.iter().enumerate() {
        out.put(k.into(), if wide { 5 } else { 4 });
        for &r in &residual[(i * size).saturating_sub(*order)..(i + 1) * size - order] {
            out.rice(r, k);
        }
    }
}

/// Cómo dice un trozo su frecuencia: con su número o, desde el 13, escrita detrás, en hercios o en decenas. El 0 es «la de la
/// cabecera del archivo», y hay decodificadores que no lo leen.
fn rate_code(rate: u32) -> (u64, u64) {
    const KNOWN: [u32; 12] = [0, 88_200, 176_400, 192_000, 8_000, 16_000, 22_050, 24_000, 32_000, 44_100, 48_000, 96_000];
    match KNOWN.iter().position(|&r| r == rate) {
        Some(i) => (i as u64, 0),
        None if rate < 65_536 => (13, rate.into()),
        None if rate.is_multiple_of(10) && rate < 655_360 => (14, u64::from(rate / 10)),
        None => (0, 0),
    }
}

/// Un número en el formato de UTF-8, hasta 36 bits.
fn utf8(out: &mut Bits, value: u64) {
    if value < 0x80 {
        return out.put(value, 8);
    }
    let more = (2..7).find(|n| value < 1 << (5 * n + 1)).unwrap_or(7) - 1;
    out.put((0xff00u64 >> (more + 1)) & 0xff | value >> (6 * more), 8);
    for i in (0..more).rev() {
        out.put(0x80 | value >> (6 * i) & 0x3f, 8);
    }
}

pub struct Encoder {
    rate: u32,
    channels: usize,
    bits: u32,
    frames: u64,
    blocks: u64,
    smallest: usize,
    largest: usize,
    noise: u32,
    md5: Option<Md5>,
    window: Vec<f64>,
    crc: [u16; 256],
}

fn welch(n: usize) -> Vec<f64> {
    let half = (n as f64 - 1.0) / 2.0;
    (0..n).map(|i| 1.0 - ((i as f64 - half) / half).powi(2)).collect()
}

impl Encoder {
    /// `bits`, 16 o 24; `channels`, 1 o 2.
    pub fn new(rate: u32, channels: usize, bits: u32) -> Self {
        Self {
            rate, channels, bits, frames: 0, blocks: 0, smallest: usize::MAX, largest: 0, noise: 0x9e37_79b9,
            md5: Some(Md5::new()), window: welch(BLOCK), crc: crc16_table(),
        }
    }

    /// Ruido de menos de una unidad a cada lado, para que lo muy flojo no se distorsione.
    fn dither(&mut self) -> f32 {
        let mut next = || {
            self.noise ^= self.noise << 13;
            self.noise ^= self.noise >> 17;
            self.noise ^= self.noise << 5;
            (self.noise >> 8) as f32 / (1 << 24) as f32
        };
        next() - next()
    }

    /// Lo mismo que hace el WAV: 24 bits, a la unidad más cercana; 16, con ruido.
    fn quantise(&mut self, x: f32) -> i32 {
        let top = f64::from((1 << (self.bits - 1)) - 1);
        let noise = if self.bits == 16 { self.dither() } else { 0.0 };
        (f64::from(x.clamp(-1.0, 1.0)) * top + f64::from(noise)).round().clamp(-top, top) as i32
    }

    /// Codifica lo que haya en cada canal. Todas las llamadas menos la última, con un múltiplo de `BLOCK`.
    pub fn push(&mut self, pcm: &[&[f32]]) -> Vec<u8> {
        let length = pcm[0].len();
        let whole: Vec<Vec<i32>> = pcm.iter().map(|c| c.iter().map(|&x| self.quantise(x)).collect()).collect();
        let bytes = self.bits as usize / 8;
        let mut raw = Vec::with_capacity(length * whole.len() * bytes);
        for i in 0..length {
            for channel in &whole {
                raw.extend_from_slice(&channel[i].to_le_bytes()[..bytes]);
            }
        }
        if let Some(md5) = &mut self.md5 {
            md5.update(&raw);
        }
        let mut out = Vec::new();
        for from in (0..length).step_by(BLOCK) {
            let to = length.min(from + BLOCK);
            let block: Vec<&[i32]> = whole.iter().map(|c| &c[from..to]).collect();
            let frame = self.frame(&block);
            self.smallest = self.smallest.min(frame.len());
            self.largest = self.largest.max(frame.len());
            self.frames += (to - from) as u64;
            self.blocks += 1;
            out.extend(frame);
        }
        out
    }

    fn frame(&self, block: &[&[i32]]) -> Vec<u8> {
        let n = block[0].len();
        let own;
        let window = if n == BLOCK { &self.window } else {
            own = welch(n);
            &own
        };
        let mut parts: Vec<(Vec<i32>, u32, Subframe)> =
            block.iter().map(|c| (c.to_vec(), self.bits, analyse(c, self.bits, window))).collect();
        let mut layout = self.channels as u64 - 1;
        if let [left, right] = block {
            let side: Vec<i32> = left.iter().zip(*right).map(|(l, r)| l - r).collect();
            let mid: Vec<i32> = left.iter().zip(*right).map(|(l, r)| (l + r) >> 1).collect();
            let s = analyse(&side, self.bits + 1, window);
            let m = analyse(&mid, self.bits, window);
            let (l, r) = (parts[0].2.cost, parts[1].2.cost);
            let costs = [(l + r, 1), (l + s.cost, 8), (s.cost + r, 9), (m.cost + s.cost, 10)];
            layout = costs.into_iter().min().unwrap().1;
            let side = (side, self.bits + 1, s);
            match layout {
                8 => parts[1] = side,
                9 => parts[0] = side,
                10 => parts = vec![(mid, self.bits, m), side],
                _ => {}
            }
        }

        let mut out = Bits::default();
        out.put(0xfff8, 16);
        out.put(if n == BLOCK { 12 } else { 7 }, 4);
        let (rate, written) = rate_code(self.rate);
        out.put(rate, 4);
        out.put(layout, 4);
        out.put(if self.bits == 16 { 4 } else { 6 }, 3);
        out.put(0, 1);
        utf8(&mut out, self.blocks);
        if n != BLOCK {
            out.put(n as u64 - 1, 16);
        }
        out.put(written, if rate >= 13 { 16 } else { 0 });
        out.put(crc8(&out.out).into(), 8);
        for (samples, bits, frame) in &parts {
            write(&mut out, samples, *bits, frame);
        }
        out.align();
        let crc = out.out.iter().fold(0u16, |c, b| c << 8 ^ self.crc[usize::from((c >> 8) as u8 ^ b)]);
        out.put(crc.into(), 16);
        out.out
    }

    /// El principio del archivo. Se sabe al final: lleva la duración y la comprobación.
    pub fn header(&mut self) -> Vec<u8> {
        let mut out = Bits::default();
        out.out.extend_from_slice(b"fLaC");
        // El único bloque de datos, de 34 bytes.
        out.put(0x80, 8);
        out.put(34, 24);
        out.put(BLOCK as u64, 16);
        out.put(BLOCK as u64, 16);
        out.put(if self.blocks > 0 { self.smallest as u64 } else { 0 }, 24);
        out.put(self.largest as u64, 24);
        out.put(self.rate.into(), 20);
        out.put(self.channels as u64 - 1, 3);
        out.put(u64::from(self.bits) - 1, 5);
        out.put(self.frames >> 32, 4);
        out.put(self.frames & 0xffff_ffff, 32);
        if let Some(md5) = self.md5.take() {
            out.out.extend(md5.finish());
        }
        out.out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encode(pcm: &[&[f32]], bits: u32) -> Vec<u8> {
        let mut encoder = Encoder::new(48_000, pcm.len(), bits);
        let mut body = Vec::new();
        // En dos veces, como lo pide la aplicación.
        let cut = pcm[0].len().min(2 * BLOCK);
        for (from, to) in [(0, cut), (cut, pcm[0].len())] {
            if to > from {
                body.extend(encoder.push(&pcm.iter().map(|c| &c[from..to]).collect::<Vec<_>>()));
            }
        }
        [encoder.header(), body].concat()
    }

    /// Con el decodificador ajeno, que comprueba además los CRC.
    fn decode(file: &[u8]) -> (claxon::metadata::StreamInfo, Vec<i32>) {
        let mut reader = claxon::FlacReader::new(file).unwrap();
        (reader.streaminfo(), reader.samples().map(Result::unwrap).collect())
    }

    /// Muestras que no necesitan redondeo, para poder comparar exacto.
    fn check(pcm: &[Vec<f32>]) -> f64 {
        let file = encode(&pcm.iter().map(|c| &c[..]).collect::<Vec<_>>(), 24);
        let (info, back) = decode(&file);
        assert_eq!((info.sample_rate, info.channels, info.bits_per_sample), (48_000, pcm.len() as u32, 24));
        assert_eq!(info.samples, Some(pcm[0].len() as u64));
        let wanted = (0..pcm[0].len()).flat_map(|i| pcm.iter().map(move |c| (f64::from(c[i]) * 8_388_607.0).round() as i32));
        assert!(back.into_iter().eq(wanted));
        file.len() as f64 / (pcm[0].len() * pcm.len() * 3) as f64
    }

    fn noise(seed: u32, n: usize) -> Vec<f32> {
        let mut x = seed;
        (0..n).map(|_| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            x as i32 as f32 / 2_147_483_648.0
        }).collect()
    }
    fn tone(n: usize, f: f32, level: f32) -> Vec<f32> {
        (0..n).map(|i| (i as f32 * f).sin() * level).collect()
    }

    #[test]
    fn vuelve_exactamente_lo_mismo() {
        let n = 3 * BLOCK + 1234;
        // Lo previsible ocupa poco; el ruido, lo que ocupe, pero nunca más que sin comprimir.
        assert!(check(&[tone(n, 0.05, 0.8), tone(n, 0.05, 0.7)]) < 0.5);
        assert!(check(&[vec![0.0; n], vec![0.5; n]]) < 0.01);
        assert!(check(&[noise(1, n), noise(2, n)]) < 1.01);
        // Los dos lados iguales cuestan como uno.
        let quiet: Vec<f32> = noise(3, n).iter().map(|x| x * 0.1).collect();
        let one = check(&[quiet.clone()]);
        assert!(check(&[quiet.clone(), quiet]) < one * 0.6);
    }

    /// Dejarlo en «la de la cabecera del archivo» también vale, pero hay decodificadores que no lo leen.
    #[test]
    fn cada_trozo_dice_su_frecuencia() {
        let pcm = tone(BLOCK + 100, 0.1, 0.5);
        for rate in [8_000, 11_025, 16_000, 22_050, 24_000, 32_000, 37_800, 44_100, 48_000, 88_200, 96_000, 176_400, 192_000, 352_800] {
            let mut encoder = Encoder::new(rate, 1, 16);
            let body = encoder.push(&[&pcm]);
            assert_ne!(body[2] & 15, 0, "{rate}");
            let (info, back) = decode(&[encoder.header(), body].concat());
            assert_eq!((info.sample_rate, back.len()), (rate, pcm.len()));
        }
    }

    #[test]
    fn aguanta_los_extremos() {
        for n in [1, 2, 5, 17, 60, BLOCK - 1, BLOCK, BLOCK + 1, 2 * BLOCK + 3] {
            let square: Vec<f32> = (0..n).map(|i| if i / 3 % 2 == 0 { 1.0 } else { -1.0 }).collect();
            let flip: Vec<f32> = square.iter().map(|x| -x).collect();
            check(&[square, flip]);
            check(&[noise(7, n)]);
        }
        // Un golpe suelto en medio del silencio.
        let mut click = vec![0.0; BLOCK];
        click[2000] = 1.0;
        click[2001] = -1.0;
        check(&[click.clone(), click]);
    }

    #[test]
    fn a_16_bits_lleva_ruido_de_una_unidad_y_no_se_pasa() {
        let (info, back) = decode(&encode(&[&vec![0.3 / 32767.0; 100_000]], 16));
        assert_eq!(info.bits_per_sample, 16);
        let mean = back.iter().sum::<i32>() as f64 / back.len() as f64;
        assert!((mean - 0.3).abs() < 0.02, "{mean}");
        assert!(back.iter().all(|x| x.abs() <= 2));
        let (_, loud) = decode(&encode(&[&tone(9000, 1.3, 4.0)], 16));
        assert!(loud.iter().all(|x| x.abs() <= 32767));
    }

    #[test]
    fn la_comprobacion_es_la_del_audio() {
        let pcm = tone(5000, 0.1, 0.5);
        let file = encode(&[&pcm], 24);
        let (_, back) = decode(&file);
        let mut md5 = Md5::new();
        for x in back {
            md5.update(&x.to_le_bytes()[..3]);
        }
        assert_eq!(file[26..42], md5.finish());
    }

    #[test]
    fn los_numeros_de_bloque_largos_se_escriben_como_utf8() {
        for (x, bytes) in [(0x7f, vec![0x7f]), (0x80, vec![0xc2, 0x80]), (0x800, vec![0xe0, 0xa0, 0x80]), (0x1_0000, vec![0xf0, 0x90, 0x80, 0x80])] {
            let mut out = Bits::default();
            utf8(&mut out, x);
            assert_eq!(out.out, bytes);
        }
    }
}
