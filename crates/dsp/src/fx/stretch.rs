//! Alargar o acortar un sample sin cambiar su tono, o cambiar el tono sin que dure otra cosa. Se calcula una vez, fuera del
//! audio. Dos maneras: `voice` pega trozos de la onda donde mejor encajan (WSOLA), lo mejor para una voz o un
//! instrumento solo; `music` trabaja con el espectro (vocoder de fase con los picos enganchados), para mezclas.

use super::fourier::{Fourier, hann};
use crate::simd::F4;
use std::f64::consts::PI;

type Channels = Vec<Vec<f32>>;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    Voice,
    Music,
}

/// `ratio`: lo que dura lo que sale sobre lo que dura lo que entra. `shift`, en semitonos.
pub fn stretch(ch: &[Vec<f32>], rate: f64, mode: Mode, ratio: f64, shift: f64) -> Channels {
    let frames = ch[0].len();
    let ratio = ratio.clamp(0.1, 10.0);
    let faster = (shift.clamp(-36.0, 36.0) / 12.0).exp2();
    let out = ((frames as f64 * ratio).round() as usize).max(1);
    if frames == 0 {
        return vec![vec![0.0; out]; ch.len()];
    }
    // Para subir el tono se estira de más, y luego se lee más deprisa.
    let long = ratio * faster;
    let stretched = if (long - 1.0).abs() < 1e-9 {
        ch.to_vec()
    } else {
        match mode {
            Mode::Voice => overlap(ch, rate, long),
            Mode::Music => spectral(ch, rate, long),
        }
    };
    if faster == 1.0 {
        return stretched.into_iter().map(|mut x| { x.resize(out, 0.0); x }).collect();
    }
    stretched.iter().map(|x| resample(x, faster, out)).collect()
}

/// Lee `x` a otra velocidad, sin los ecos agudos que daría hacerlo a lo bruto.
fn resample(x: &[f32], speed: f64, out: usize) -> Vec<f32> {
    const HALF: f64 = 16.0;
    // Leyendo más deprisa, lo que no cabe se quita antes.
    let cut = (1.0 / speed).min(1.0);
    let reach = HALF / cut;
    (0..out).map(|i| {
        let at = i as f64 * speed;
        let from = (at - reach).ceil().max(0.0) as usize;
        let to = ((at + reach).floor() as usize).min(x.len().saturating_sub(1));
        let mut sum = 0.0;
        for (k, v) in x.iter().enumerate().take(to + 1).skip(from) {
            let d = at - k as f64;
            let a = PI * d * cut;
            let sinc = if a.abs() < 1e-9 { 1.0 } else { a.sin() / a };
            sum += *v as f64 * sinc * (0.5 + 0.5 * (PI * d / reach).cos());
        }
        (sum * cut) as f32
    }).collect()
}

/// Todos los canales juntos, para decidir igual en los dos.
fn middle(ch: &[Vec<f32>]) -> Vec<f32> {
    (0..ch[0].len()).map(|i| ch.iter().map(|x| x[i]).sum::<f32>() / ch.len() as f32).collect()
}

/// Trozos solapados: cada uno se busca cerca de donde le toca, en el sitio que mejor sigue al anterior.
fn overlap(ch: &[Vec<f32>], rate: f64, ratio: f64) -> Channels {
    let hop = (0.015 * rate).round() as usize;
    let size = hop * 2;
    let search = (0.012 * rate) as isize;
    let window = hann(size);
    let mid = middle(ch);
    let frames = mid.len();
    let out = (frames as f64 * ratio).round() as usize;
    let at = |x: &[f32], i: isize| if i >= 0 && (i as usize) < x.len() { x[i as usize] } else { 0.0 };
    let mut to = vec![vec![0.0f32; out + size]; ch.len()];
    // El primero entra sin fundido: detrás de él no hay nada.
    let mut before: Option<isize> = None;
    let mut place = 0usize;
    while place < out + hop {
        let ideal = ((place as f64 / ratio).round() as isize) - hop as isize;
        let from = match before {
            None => ideal,
            Some(last) => {
                let natural = last + hop as isize;
                // De lejos a cerca: primero de cuatro en cuatro, y después alrededor del mejor.
                let score = |from: isize, every: usize| {
                    let (mut dot, mut energy) = (0.0f64, 1e-9f64);
                    for i in (0..hop).step_by(every) {
                        let (a, b) = (at(&mid, natural + i as isize) as f64, at(&mid, from + i as isize) as f64);
                        dot += a * b;
                        energy += b * b;
                    }
                    dot / energy.sqrt()
                };
                let best = |range: std::ops::RangeInclusive<isize>, step: usize, every: usize| {
                    range.step_by(step).map(|d| (score(ideal + d, every), d)).fold((f64::MIN, 0), |m, x| if x.0 > m.0 { x } else { m }).1
                };
                // Lo que sigue de verdad, si cae dentro, no hay que buscarlo.
                if (natural - ideal).abs() <= 1 {
                    natural
                } else {
                    let near = best(-search..=search, 4, 4);
                    ideal + best((near - 4).max(-search)..=(near + 4).min(search), 1, 2)
                }
            }
        };
        for (to, x) in to.iter_mut().zip(ch) {
            for (i, w) in window.iter().enumerate() {
                let Some(o) = (place + i).checked_sub(hop) else { continue };
                if o < to.len() {
                    to[o] += (at(x, from + i as isize) as f64 * w) as f32;
                }
            }
        }
        before = Some(from);
        place += hop;
    }
    to.iter_mut().for_each(|x| x.truncate(out));
    to
}

const SPECTRUM: usize = 4096;
/// Cuánto tiene que crecer el sonido de un trozo al siguiente para que sea un golpe.
const HIT: f64 = 2.2;

/// Cuántos trozos se calculan a la vez.
const LANES: usize = 4;
type Bins = Vec<([f32; LANES], [f32; LANES])>;

/// Vocoder de fase. Cada trozo se gira lo justo para seguir al anterior: el giro se mide en los picos del espectro, y todo
/// lo de alrededor gira con ellos, igual en los dos lados. En un golpe no se gira nada, y así no se emborrona.
///
/// Las transformadas van de cuatro trozos en cuatro, con los dos lados en una sola: uno es la parte real y el otro, la imaginaria.
fn spectral(ch: &[Vec<f32>], rate: f64, ratio: f64) -> Channels {
    let n = if rate < 32000.0 { SPECTRUM / 2 } else { SPECTRUM };
    let hop = n / 4;
    let bins = n / 2 + 1;
    let fourier = Fourier::<F4>::new(n);
    let window: Vec<f32> = hann(n).into_iter().map(|w| w as f32).collect();
    let mid = middle(ch);
    let none: Vec<f32> = Vec::new();
    let out = (mid.len() as f64 * ratio).round() as usize;
    let mut to = vec![vec![0.0f32; out + n]; ch.len()];
    let zero = (F4::splat(0.0), F4::splat(0.0));
    let take = |re: &[f32], im: &[f32], from: [isize; LANES], into: &mut [(F4, F4)]| {
        let at = |x: &[f32], k: isize| if k >= 0 && (k as usize) < x.len() { x[k as usize] } else { 0.0 };
        for (i, (into, w)) in into.iter_mut().zip(&window).enumerate() {
            let w = F4::splat(*w);
            let of = |x: &[f32]| if x.is_empty() { zero.0 } else { F4::new(from.map(|f| at(x, f + i as isize))) * w };
            *into = (of(re), of(im));
        }
        fourier.run(into, false);
    };
    // Un par de lados por transformada.
    let mut sides = vec![vec![zero; n]; ch.len().div_ceil(2)];
    let mut behind = vec![zero; n];
    let empty: Bins = vec![([0.0; LANES], [0.0; LANES]); bins];
    let (mut now, mut was, mut turns) = (empty.clone(), empty.clone(), empty);
    let (mut size, mut had_size) = (vec![[0.0f32; LANES]; bins], vec![[0.0f32; LANES]; bins]);
    let mut last = vec![(0.0f32, 0.0f32); bins];
    let mut peaks: Vec<usize> = Vec::with_capacity(bins);
    let mut place = 0usize;
    // Medio trozo antes del principio: así el primero ya suena entero.
    while place < out + n / 2 {
        let from: [isize; LANES] = std::array::from_fn(|lane| ((place + lane * hop) as f64 / ratio).round() as isize - (n / 2) as isize);
        for (pair, side) in ch.chunks(2).zip(&mut sides) {
            take(&pair[0], pair.get(1).unwrap_or(&none), from, side);
        }
        take(&mid, &none, from.map(|f| f - hop as isize), &mut behind);
        let share = F4::splat(0.5 / ch.len() as f32);
        for k in 0..bins {
            // Los dos lados juntos: a cada uno se le saca lo suyo con el punto de enfrente.
            let (mut re, mut im) = zero;
            for side in &sides {
                let (a, b) = (side[k], side[(n - k) % n]);
                re = re + (a.0 + b.0) + (a.1 + b.1);
                im = im + (a.1 - b.1) + (b.0 - a.0);
            }
            let (re, im) = (re * share, im * share);
            let (bre, bim) = behind[k];
            re.store(&mut now[k].0);
            im.store(&mut now[k].1);
            bre.store(&mut was[k].0);
            bim.store(&mut was[k].1);
            (re * re + im * im).sqrt().store(&mut size[k]);
            (bre * bre + bim * bim).sqrt().store(&mut had_size[k]);
        }
        for lane in 0..LANES {
            let (mut grown, mut had) = (0.0f64, 1e-9f64);
            for (size, was) in size.iter().zip(&had_size) {
                grown += (size[lane] - was[lane]).max(0.0) as f64;
                had += was[lane] as f64;
            }
            let mut set = |range: std::ops::Range<usize>, turn: (f32, f32)| {
                for t in &mut turns[range] {
                    t.0[lane] = turn.0;
                    t.1[lane] = turn.1;
                }
            };
            let size = |k: usize| size[k][lane];
            peaks.clear();
            if (place > 0 || lane > 0) && grown <= had * (HIT - 1.0) {
                peaks.extend((2..bins - 2).filter(|&k| size(k) > size(k - 1) && size(k) >= size(k + 1) && size(k) > size(k - 2) && size(k) >= size(k + 2)));
            }
            if peaks.is_empty() {
                set(0..bins, (1.0, 0.0));
            }
            let mut start = 0;
            for (i, &p) in peaks.iter().enumerate() {
                // Hasta el valle con el siguiente pico.
                let end = peaks.get(i + 1).map_or(bins, |&next| (p..next).min_by(|&a, &b| size(a).total_cmp(&size(b))).unwrap_or(p) + 1);
                let (a, b) = (last[p], (was[p].0[lane], was[p].1[lane]));
                let z = (a.0 * b.0 + a.1 * b.1, a.1 * b.0 - a.0 * b.1);
                let len = (z.0 * z.0 + z.1 * z.1).sqrt();
                set(start..end, if len > 1e-12 { (z.0 / len, z.1 / len) } else { (1.0, 0.0) });
                start = end;
            }
            for ((last, x), t) in last.iter_mut().zip(&now).zip(&turns) {
                let (x, t) = ((x.0[lane], x.1[lane]), (t.0[lane], t.1[lane]));
                *last = (x.0 * t.0 - x.1 * t.1, x.0 * t.1 + x.1 * t.0);
            }
        }
        for (pair, side) in to.chunks_mut(2).zip(&mut sides) {
            for (k, turn) in turns.iter().enumerate() {
                let (c, s) = (F4::load(&turn.0), F4::load(&turn.1));
                if k == 0 || k == n / 2 {
                    side[k] = (side[k].0 * c, side[k].1 * c);
                } else {
                    // El de enfrente gira al revés: así cada lado sigue siendo suyo.
                    let (a, b) = (side[k], side[n - k]);
                    side[k] = (a.0 * c - a.1 * s, a.0 * s + a.1 * c);
                    side[n - k] = (b.0 * c + b.1 * s, b.1 * c - b.0 * s);
                }
            }
            fourier.run(side, true);
            // Con cuatro trozos encima, las ventanas al cuadrado suman 1,5.
            let level = 1.0 / (n as f32 * 1.5);
            for (i, (x, w)) in side.iter().zip(&window).enumerate() {
                let w = F4::splat(w * level);
                let mut both = [[0.0; LANES]; 2];
                (x.0 * w).store(&mut both[0]);
                (x.1 * w).store(&mut both[1]);
                for (to, x) in pair.iter_mut().zip(both) {
                    for (lane, x) in x.into_iter().enumerate() {
                        let Some(o) = (place + lane * hop + i).checked_sub(n / 2) else { continue };
                        if let Some(to) = to.get_mut(o) {
                            *to += x;
                        }
                    }
                }
            }
        }
        place += LANES * hop;
    }
    to.iter_mut().for_each(|x| x.truncate(out));
    to
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const SR: f64 = 48000.0;
    const BOTH: [Mode; 2] = [Mode::Voice, Mode::Music];

    fn tone(hz: f64, seconds: f64) -> Vec<f32> {
        (0..(seconds * SR) as usize).map(|i| (0.5 * (TAU * hz * i as f64 / SR).sin()) as f32).collect()
    }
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
    fn inside(x: &[f32]) -> &[f32] {
        &x[x.len() / 5..x.len() * 4 / 5]
    }

    #[test]
    fn dura_otra_cosa_y_suena_al_mismo_tono() {
        for mode in BOTH {
            for ratio in [0.5, 0.8, 1.25, 1.7, 3.0] {
                let out = stretch(&[tone(440.0, 1.0)], SR, mode, ratio, 0.0);
                assert_eq!(out[0].len(), (48000.0 * ratio) as usize);
                let x = inside(&out[0]);
                let right = level(x, 440.0);
                assert!((right - 0.5).abs() < 0.03, "{mode:?} {ratio}: {right}");
                // Y nada en los tonos que saldrían de leerlo más deprisa o más despacio.
                assert!(level(x, 440.0 / ratio) < 0.02 && level(x, 440.0 * ratio) < 0.02, "{mode:?} {ratio}");
            }
        }
    }

    #[test]
    fn cambia_el_tono_y_dura_lo_mismo() {
        for mode in BOTH {
            for shift in [-12.0, 7.0, 12.0] {
                let out = stretch(&[tone(440.0, 1.0)], SR, mode, 1.0, shift);
                assert_eq!(out[0].len(), 48000);
                let hz = 440.0 * (shift / 12.0f64).exp2();
                assert!((level(inside(&out[0]), hz) - 0.5).abs() < 0.05, "{mode:?} {shift}: {}", level(inside(&out[0]), hz));
                assert!(level(inside(&out[0]), 440.0) < 0.02);
            }
        }
    }

    #[test]
    fn un_acorde_conserva_sus_notas_con_el_espectro() {
        let notes = [220.0, 277.18, 329.63, 440.0];
        let chord: Vec<f32> = notes.iter().map(|&hz| tone(hz, 1.5)).fold(vec![0.0; 72000], |mut a, b| { a.iter_mut().zip(b).for_each(|(a, b)| *a += b * 0.4); a });
        let out = stretch(&[chord], SR, Mode::Music, 1.4, 0.0);
        for hz in notes {
            let l = level(inside(&out[0]), hz);
            assert!((l - 0.2).abs() < 0.03, "{hz}: {l}");
        }
    }

    #[test]
    fn los_golpes_siguen_siendo_golpes_y_caen_en_su_sitio() {
        // Uno cada cuarto de segundo, con su caída.
        let hits: Vec<f32> = (0..96000).map(|i| {
            let t = (i % 12000) as f64 / SR;
            ((-t * 60.0).exp() * (TAU * 1800.0 * t).sin()) as f32
        }).collect();
        for mode in BOTH {
            for ratio in [0.75, 1.5] {
                let out = &stretch(std::slice::from_ref(&hits), SR, mode, ratio, 0.0)[0];
                for k in 1..7 {
                    let at = (k as f64 * 12000.0 * ratio) as usize;
                    let part = |from: isize, to: isize| {
                        let x = &out[(at as isize + from) as usize..(at as isize + to) as usize];
                        x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>()
                    };
                    // La fuerza, en los 25 ms de alrededor de donde toca, y no antes.
                    assert!(part(-600, 1200) > 4.0 * part(-2400, -1200), "{mode:?} {ratio} golpe {k}");
                }
            }
        }
    }

    #[test]
    fn los_dos_lados_van_juntos() {
        for mode in BOTH {
            let left = tone(330.0, 1.0);
            let right: Vec<f32> = left.iter().map(|x| x * 0.5).collect();
            let out = stretch(&[left, right], SR, mode, 1.3, 0.0);
            for (l, r) in out[0].iter().zip(&out[1]) {
                assert!((l * 0.5 - r).abs() < 1e-4);
            }
        }
    }

    #[test]
    fn sin_nada_que_hacer_no_toca_nada_y_en_los_extremos_no_se_rompe() {
        let x = tone(440.0, 0.2);
        for mode in BOTH {
            assert_eq!(stretch(std::slice::from_ref(&x), SR, mode, 1.0, 0.0)[0], x);
            for (ratio, shift, frames) in [(0.1, 24.0, 9600), (10.0, -24.0, 9600), (2.0, 0.0, 1), (0.5, 3.0, 100), (1.0, 5.0, 0)] {
                let out = stretch(&[x[..frames].to_vec()], SR, mode, ratio, shift);
                assert_eq!(out[0].len(), ((frames as f64 * ratio).round() as usize).max(1));
                assert!(out[0].iter().all(|v| v.is_finite() && v.abs() < 1.5), "{mode:?} {ratio} {shift} {frames}");
            }
        }
    }
}
