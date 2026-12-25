//! Las notas de una voz sola: dónde empieza y acaba cada una, su tono de verdad y lo fuerte que suena, y el tono en cada mirada. Lo
//! usan pasar una melodía a notas (`core/transcribe.ts`) y el editor de tono (`core/retune.ts`).
//!
//! El tono, con el método de McLeod: la diferencia normalizada entre la señal y ella misma desplazada, con la autocorrelación por
//! FFT. Es el de `core/pitch.ts`, que se queda para lo que se oye en directo; aquí se hacen ocho miradas a la vez.

use super::fourier::Fourier;
use crate::simd::F4;

/// A esta frecuencia se busca el tono: de sobra para una voz o un bajo, y cuesta la mitad.
const RATE: f64 = 22050.0;
/// Cada cuánto se mira, en segundos, y cuánto se escucha cada vez. `HOP` está también en `core/transcribe.ts`.
pub const HOP: f64 = 0.01;
const WINDOW: usize = 1536;
/// Lo que ocupa la autocorrelación: la señal y otros tantos ceros, para que no dé la vuelta.
const SIZE: usize = 4096;
/// Las que se hacen a la vez: cuatro por número, y otras cuatro en la parte imaginaria.
const TOGETHER: usize = 8;

/// Lo más grave que se busca, en Hz: por debajo de la cuerda más grave de un bajo de cinco.
const LOWEST: f64 = 30.0;
/// Lo más bajo que se escucha: por debajo es silencio.
const QUIET: f64 = 1e-4;
/// Cuánto tiene que parecerse la señal a sí misma desplazada para que sea un tono, de 0 a 1.
const CLEAR: f64 = 0.8;
/// De los picos, el primero que llegue a esta parte del más alto: así no se salta una octava.
const FIRST: f64 = 0.9;

/// Lo más corto que cuenta como nota, y el hueco que la corta, en miradas.
const SHORTEST: usize = 6;
const GAP: usize = 4;
/// Cuánto hay que alejarse de una nota, en semitonos, para que sea otra: un vibrato no la cambia.
const LEAVES: f64 = 0.65;
/// Cuánto tiene que subir la fuerza en pocas miradas para que la misma nota se haya vuelto a dar.
const AGAIN: f64 = 2.0;
/// Lo que tiene que llevar sonando para que cuente como otra: una sílaba sube dos veces, en la consonante y en la vocal.
const REPEATS: usize = 10;
/// Hasta dónde se busca hacia atrás el golpe con el que entró una nota: su tono se reconoce algo después, cuando calla la anterior.
const LOOK_BACK: usize = 9;

/// Segundos, semitonos con decimales, y lo fuerte que suena, de 0 a 1 de lo más fuerte.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Span {
    pub start: f64,
    pub end: f64,
    pub pitch: f64,
    pub level: f64,
}

/// A menos muestras, promediando: quita lo más agudo, que no hace falta.
fn decimate(x: &[f32], rate: f64) -> (Vec<f32>, f64) {
    let by = ((rate / RATE) as usize).max(1);
    if by == 1 {
        return (x.to_vec(), rate);
    }
    (x.chunks_exact(by).map(|c| (c.iter().map(|&v| v as f64).sum::<f64>() / by as f64) as f32).collect(), rate / by as f64)
}

/// Lo fuerte que va entre dos muestras; de lo que caiga fuera, silencio.
fn rms(x: &[f32], from: usize, to: usize) -> f64 {
    let sum: f64 = x[from.min(x.len())..to.min(x.len())].iter().map(|&v| v as f64 * v as f64).sum();
    (sum / (to - from).max(1) as f64).sqrt()
}

/// El tono de lo que se oye alrededor de cada sitio, en Hz.
struct Ear {
    rate: f64,
    fourier: Fourier<F4>,
    work: Vec<(F4, F4)>,
    /// Los trozos, uno detrás de otro.
    frames: Vec<[f32; WINDOW]>,
    nsdf: Vec<f64>,
}

impl Ear {
    fn new(rate: f64) -> Self {
        let most = ((rate / LOWEST) as usize).min(WINDOW / 2);
        Ear { rate, fourier: Fourier::new(SIZE), work: vec![(F4::splat(0.0), F4::splat(0.0)); SIZE], frames: vec![[0.0; WINDOW]; TOGETHER], nsdf: vec![0.0; most + 1] }
    }

    /// Hasta `TOGETHER` sitios, y el tono de cada uno.
    fn hear(&mut self, x: &[f32], places: &[isize], found: &mut [Option<f64>]) {
        for (frame, &from) in self.frames.iter_mut().zip(places) {
            for (k, v) in frame.iter_mut().enumerate() {
                *v = usize::try_from(from + k as isize).ok().and_then(|i| x.get(i)).copied().unwrap_or(0.0);
            }
        }
        // Cuatro de parte real y cuatro de imaginaria: como cada una es de números reales, luego se separan.
        for (k, at) in self.work.iter_mut().enumerate() {
            let of = |i: usize| if k < WINDOW && i < places.len() { self.frames[i][k] } else { 0.0 };
            *at = (F4::new([of(0), of(1), of(2), of(3)]), F4::new([of(4), of(5), of(6), of(7)]));
        }
        self.fourier.run(&mut self.work, false);
        // El espectro de potencia, que es real y simétrico: otra FFT lo devuelve al tiempo, y sale también real.
        let quarter = F4::splat(0.25);
        for k in 0..=SIZE / 2 {
            let (a, b) = (self.work[k], self.work[(SIZE - k) % SIZE]);
            let (x, y) = ((a.0 + b.0, a.1 - b.1), (a.1 + b.1, b.0 - a.0));
            let power = ((x.0 * x.0 + x.1 * x.1) * quarter, (y.0 * y.0 + y.1 * y.1) * quarter);
            self.work[k] = power;
            self.work[(SIZE - k) % SIZE] = power;
        }
        self.fourier.run(&mut self.work, false);
        for (i, found) in found.iter_mut().enumerate().take(places.len()) {
            *found = self.pitch(i);
        }
    }

    fn pitch(&mut self, which: usize) -> Option<f64> {
        let x = &self.frames[which];
        let energy: f64 = x.iter().map(|&v| v as f64 * v as f64).sum();
        if (energy / WINDOW as f64).sqrt() < QUIET {
            return None;
        }
        let nsdf = &mut self.nsdf;
        let most = nsdf.len() - 1;
        let mut m = 2.0 * energy;
        for (tau, out) in nsdf.iter_mut().enumerate() {
            let mut lanes = [0.0; 4];
            let (re, im) = self.work[tau];
            (if which < 4 { re } else { im }).store(&mut lanes);
            *out = if m > 0.0 { 2.0 * lanes[which % 4] as f64 / SIZE as f64 / m } else { 0.0 };
            let (a, b) = (x[tau] as f64, x[WINDOW - 1 - tau] as f64);
            m -= a * a + b * b;
        }
        // Los picos de cada tramo por encima de cero, después de la primera bajada: el primero que se acerque al más alto.
        let mut peaks = Vec::new();
        let mut tau = 1;
        while tau < most && nsdf[tau] > 0.0 {
            tau += 1;
        }
        while tau < most {
            while tau < most && nsdf[tau] <= 0.0 {
                tau += 1;
            }
            let mut top = tau;
            while tau < most && nsdf[tau] > 0.0 {
                if nsdf[tau] > nsdf[top] {
                    top = tau;
                }
                tau += 1;
            }
            if top < most && nsdf[top] > 0.0 {
                peaks.push(top);
            }
        }
        let highest = peaks.iter().map(|&p| nsdf[p]).fold(0.0, f64::max);
        let chosen = *peaks.iter().find(|&&p| nsdf[p] >= FIRST * highest)?;
        // Entre los puntos de al lado, con una parábola.
        let (a, b, c) = (nsdf[chosen - 1], nsdf[chosen], nsdf[chosen + 1]);
        let bend = a - 2.0 * b + c;
        let shift = if bend < 0.0 { 0.5 * (a - c) / bend } else { 0.0 };
        if b - 0.25 * (a - c) * shift < CLEAR {
            return None;
        }
        Some(self.rate / (chosen as f64 + shift))
    }
}

fn pitch_of(hz: f64) -> f64 {
    69.0 + 12.0 * (hz / 440.0).log2()
}

/// Las notas, y el tono en cada mirada, en semitonos.
pub fn listen(source: &[f32], source_rate: f64) -> (Vec<Span>, Vec<Option<f64>>) {
    let (x, rate) = decimate(source, source_rate);
    let hop = (rate * HOP).round() as usize;
    let count = x.len().div_ceil(hop);
    let levels: Vec<f64> = (0..count).map(|i| rms(&x, i * hop, (i + 1) * hop)).collect();
    let loudest = levels.iter().copied().fold(0.0, f64::max);
    if loudest < 1e-4 {
        return (Vec::new(), Vec::new());
    }

    let mut pitches = vec![None; count];
    // Lo que queda sonando muy por debajo no es otra nota.
    let worth: Vec<usize> = (0..count).filter(|&i| levels[i] >= loudest * 0.03).collect();
    let mut ear = Ear::new(rate);
    for some in worth.chunks(TOGETHER) {
        let places: Vec<isize> = some.iter().map(|i| (i * hop + hop / 2) as isize - (WINDOW / 2) as isize).collect();
        let mut found = [None; TOGETHER];
        ear.hear(&x, &places, &mut found);
        for (&i, hz) in some.iter().zip(found) {
            pitches[i] = hz.map(pitch_of);
        }
    }
    // Una mirada suelta que se equivoca de octava no cuenta: vale la del medio de cinco.
    let steady: Vec<Option<f64>> = (0..count)
        .map(|i| {
            pitches[i]?;
            let mut near: Vec<f64> = pitches[i.saturating_sub(2)..(i + 3).min(count)].iter().flatten().copied().collect();
            near.sort_by(f64::total_cmp);
            Some(near[near.len() / 2])
        })
        .collect();
    let spans = spans(&x, hop, rate, &levels, loudest, &steady);
    (spans, steady)
}

/// Una nota mientras se escucha.
struct Open {
    from: usize,
    /// Desde cuándo se reconoce su tono, y la última mirada en la que ha sonado.
    known: usize,
    last: usize,
    sum: f64,
    heard: usize,
    peak: f64,
    /// Miradas seguidas que ya suenan a otra cosa.
    away: usize,
}

impl Open {
    fn new(from: usize, known: usize) -> Self {
        Open { from, known, last: known, sum: 0.0, heard: 0, peak: 0.0, away: 0 }
    }

    fn add(&mut self, pitch: f64) {
        self.sum += pitch;
        self.heard += 1;
    }

    fn close(&self, to: usize, loudest: f64) -> Option<Span> {
        let pitch = self.sum / self.heard as f64;
        (to >= self.known + SHORTEST && (0.0..=127.0).contains(&pitch))
            .then(|| Span { start: self.from as f64 * HOP, end: to as f64 * HOP, pitch, level: self.peak / loudest })
    }
}

fn spans(x: &[f32], hop: usize, rate: f64, levels: &[f64], loudest: f64, steady: &[Option<f64>]) -> Vec<Span> {
    let least = |x: &[f64]| x.iter().copied().fold(f64::INFINITY, f64::min);
    let most = |x: &[f64]| x.iter().copied().fold(0.0, f64::max);
    // Lo fuerte que va, en periodos enteros: con un trozo cualquiera, un bajo subiría y bajaría en cada vuelta de la onda.
    let force: Vec<f64> = (0..steady.len())
        .map(|i| {
            let Some(p) = steady[i] else { return levels[i] };
            let period = rate / (440.0 * 2f64.powf((p - 69.0) / 12.0));
            rms(x, i * hop, i * hop + ((hop as f64 / period).ceil() * period).round() as usize)
        })
        .collect();
    // La diferencia entre muestras: el golpe de una nota nueva trae agudos, aunque debajo siga sonando la de antes.
    let edge: Vec<f64> = (0..steady.len())
        .map(|i| {
            let sum: f64 = ((i * hop).max(1)..((i + 1) * hop).min(x.len())).map(|k| (x[k] as f64 - x[k - 1] as f64).powi(2)).sum();
            (sum / hop as f64).sqrt() + loudest * 1e-3
        })
        .collect();
    // Dónde entró de verdad la nota que se reconoce en `i`, sin pasar de `first`.
    let entry = |i: usize, first: usize| {
        let (mut best, mut rise) = (i, 1.5);
        for k in first.max(i.saturating_sub(LOOK_BACK)).max(1)..=i {
            let up = edge[k] / most(&edge[k.saturating_sub(2)..k]);
            if up > rise {
                (best, rise) = (k, up);
            }
        }
        best
    };

    let mut out = Vec::new();
    let mut open: Option<Open> = None;
    // La última mirada que ha sonado: antes no puede empezar otra nota.
    let mut last = 0;
    for (i, p) in steady.iter().enumerate() {
        let Some(p) = *p else {
            if let Some(o) = open.take_if(|o| i - o.last >= GAP) {
                out.extend(o.close(o.last + 1, loudest));
            }
            continue;
        };
        let o = match &mut open {
            None => open.insert(Open::new(entry(i, last + 1), i)),
            Some(o) if i - o.from >= REPEATS && force[i] > loudest * 0.1 && force[i] > AGAIN * least(&force[o.from.max(i - 3)..i]) => {
                out.extend(o.close(i, loudest));
                *o = Open::new(i, i);
                o
            }
            Some(o) if o.heard > 0 && (p - o.sum / o.heard as f64).abs() > LEAVES => {
                o.away += 1;
                if o.away < GAP {
                    // Otra nota, si no es solo un momento.
                    o.last = i;
                    last = i;
                    continue;
                }
                // Empieza donde se fue de la de antes.
                let first = i + 1 - o.away;
                let start = entry(first, o.from + 1);
                out.extend(o.close(start, loudest));
                *o = Open::new(start, first);
                steady[first..i].iter().flatten().for_each(|&p| o.add(p));
                o
            }
            Some(o) => {
                o.away = 0;
                o
            }
        };
        o.add(p);
        o.peak = o.peak.max(levels[i]);
        o.last = i;
        last = i;
    }
    if let Some(o) = open {
        out.extend(o.close(o.last + 1, loudest));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const AT: f64 = 48000.0;
    fn hz(note: f64) -> f64 {
        440.0 * 2f64.powf((note - 69.0) / 12.0)
    }
    /// Notas con armónicos que se apagan un poco: su altura, principio y final, en segundos.
    fn sung(notes: &[(f64, f64, f64)], seconds: f64, vibrato: f64) -> Vec<f32> {
        let mut x = vec![0.0; (seconds * AT) as usize];
        for &(note, start, end) in notes {
            let mut phase = 0.0;
            for i in (start * AT) as usize..(end * AT) as usize {
                let t = i as f64 / AT - start;
                phase += TAU * hz(note + vibrato * (TAU * 5.5 * t).sin()) / AT;
                let env = 1f64.min(t / 0.005).min((end - start - t) / 0.01) * (-1.2 * t).exp();
                x[i] += (1..=6).map(|h| 0.25 * env * (phase * h as f64).sin() / h as f64).sum::<f64>() as f32;
            }
        }
        x
    }

    #[test]
    fn cada_nota_donde_suena_y_con_su_tono_de_verdad() {
        let notes = [(57.3, 0.1, 0.6), (59.8, 0.8, 1.4), (59.8, 1.4, 1.9), (31.0, 2.1, 2.9), (76.2, 3.0, 3.4)];
        for vibrato in [0.0, 0.3] {
            let (spans, contour) = listen(&sung(&notes, 3.6, vibrato), AT);
            assert_eq!(spans.len(), notes.len(), "{spans:?}");
            for (s, n) in spans.iter().zip(notes) {
                assert!((s.pitch - n.0).abs() < 0.1 && (s.start - n.1).abs() < 0.04 && (s.end - n.2).abs() < 0.08, "{s:?} {n:?}");
            }
            assert_eq!(contour.len(), 360);
            assert!((contour[35].unwrap() - 57.3).abs() < 0.4 && contour[70].is_none());
        }
    }

    #[test]
    fn silencio_ruido_y_nada_no_son_notas() {
        let mut seed = 1u32;
        let noise: Vec<f32> = std::iter::repeat_with(|| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            0.3 * (seed as i32 as f32 / i32::MAX as f32)
        })
        .take(48000)
        .collect();
        for x in [vec![], vec![0.0; 48000], noise] {
            assert_eq!(listen(&x, AT).0, []);
        }
    }

    /// Uno cualquiera de los ocho que se hacen a la vez da lo mismo que solo.
    #[test]
    fn hacerlas_a_la_vez_no_las_mezcla() {
        let notes: Vec<_> = (0..8).map(|i| (45.0 + 4.3 * i as f64, 0.2 * i as f64, 0.2 * (i + 1) as f64)).collect();
        let x: Vec<f32> = sung(&notes, 1.7, 0.0).iter().enumerate().map(|(i, v)| v * if i < 38400 { 1.0 } else { 0.05 }).collect();
        let places: Vec<isize> = (0..8).map(|i| 9600 * i + 3000).collect();
        let mut ear = Ear::new(AT);
        let mut all = [None; TOGETHER];
        ear.hear(&x, &places, &mut all);
        for (i, &place) in places.iter().enumerate() {
            let mut one = [None; TOGETHER];
            ear.hear(&x, &[place], &mut one);
            let (one, all) = (one[0].unwrap(), all[i].unwrap());
            assert!((one / all - 1.0).abs() < 1e-3 && (one / hz(notes[i].0) - 1.0).abs() < 5e-3, "{i}: {one} {all}");
        }
    }
}
