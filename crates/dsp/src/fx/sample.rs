//! Efectos que se calculan una vez sobre el sample entero. Al tocar no gastan nada.

use super::Effect;
use super::distortion::Distortion;
use super::filters::Biquad;
use super::reverb::Reverb;
use std::f64::consts::{PI, TAU};

/// Parámetros, en el orden de `sample-fx.ts`.
pub const PARAMS: usize = 20;
const DC: usize = 0;
const NORMALIZE: usize = 1;
const REVERSE: usize = 2;
const POLARITY: usize = 3;
const FADE_STEREO: usize = 4;
const SWAP: usize = 5;
const FADE_IN: usize = 6;
const FADE_OUT: usize = 7;
const TRIM: usize = 8;
const BOOST: usize = 9;
const CLIP: usize = 10;
const EQ: usize = 11;
const RING: usize = 12;
const RING_FREQ: usize = 13;
const CUT: usize = 14;
const RES: usize = 15;
const ROOM: usize = 16;
const REVERB: usize = 17;
const STEREO: usize = 18;
const POGO: usize = 19;

/// Umbral de `TRIM`, en dB, a partir del cual no hace nada.
const TRIM_OFF: f64 = -96.0;
/// Corte de `CUT`, en Hz, a partir del cual no filtra.
const CUT_OFF: f64 = 19999.0;

/// Todo apagado: el sample queda como estaba.
#[cfg(test)]
const OFF: [f64; PARAMS] = {
    let mut p = [0.0; PARAMS];
    p[TRIM] = TRIM_OFF;
    p[RING_FREQ] = 200.0;
    p[CUT] = 20000.0;
    p[RES] = 0.7;
    p
};

/// Cuánto sube o baja el tono `POGO` en los extremos, en octavas.
const POGO_OCTAVES: f64 = 2.0;
/// En segundos: lo que tarda en apagarse la subida del principio.
const POGO_PUNCH: f64 = 0.04;
/// Fundido al recortar el final, en segundos.
const TRIM_FADE: f64 = 0.002;

type Channels = Vec<Vec<f32>>;

fn gain(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

fn peak(channels: &Channels) -> f32 {
    channels.iter().flatten().fold(0.0, |m, x| m.max(x.abs()))
}

/// Aplica los efectos, siempre en este orden. El sample puede salir más largo y en estéreo.
pub fn render(mut ch: Channels, rate: f64, p: &[f64; PARAMS]) -> Channels {
    if ch[0].is_empty() {
        ch = vec![vec![0.0]];
    }
    let on = |i: usize| p[i] != 0.0;

    if on(DC) {
        for x in &mut ch {
            let mean = (x.iter().map(|x| *x as f64).sum::<f64>() / x.len() as f64) as f32;
            x.iter_mut().for_each(|x| *x -= mean);
        }
    }
    if on(POLARITY) {
        ch.iter_mut().flatten().for_each(|x| *x = -*x);
    }
    if on(SWAP) {
        ch.reverse();
    }
    if on(REVERSE) {
        ch.iter_mut().for_each(|x| x.reverse());
    }
    if on(POGO) {
        ch = pogo(&ch, rate, p[POGO]);
    }
    boost(&mut ch, rate, p[BOOST], on(CLIP));
    if on(EQ) {
        for (high, freq) in [(false, 120.0), (true, 6000.0)] {
            let mut filter = Biquad::new();
            filter.shelf(high, freq, p[EQ], rate);
            in_pairs(&mut ch, |l, r| filter.process(l, r));
        }
    }
    if on(RING) {
        let (mix, step) = (p[RING], TAU * p[RING_FREQ] / rate);
        for x in &mut ch {
            for (i, x) in x.iter_mut().enumerate() {
                *x *= (1.0 - mix + mix * (step * i as f64).sin()) as f32;
            }
        }
    }
    if p[CUT] < CUT_OFF {
        let mut filter = Biquad::new();
        filter.resonant_low_pass(p[CUT], p[RES], rate);
        in_pairs(&mut ch, |l, r| filter.process(l, r));
    }
    if on(REVERB) {
        reverb(&mut ch, rate, p[REVERB], on(ROOM));
    }
    if on(STEREO) {
        let frames = (p[STEREO].abs() * rate).round() as usize;
        let late = (p[STEREO] > 0.0) as usize;
        let [l, r] = stereo(&mut ch);
        let (late, early) = if late == 1 { (r, l) } else { (l, r) };
        late.splice(0..0, std::iter::repeat_n(0.0, frames));
        early.resize(late.len(), 0.0);
    }
    if on(FADE_STEREO) {
        let [l, r] = stereo(&mut ch);
        let last = (l.len() - 1).max(1) as f32;
        for (i, (l, r)) in l.iter_mut().zip(r).enumerate() {
            let at = 2.0 * i as f32 / last;
            *l *= (2.0 - at).min(1.0);
            *r *= at.min(1.0);
        }
    }
    if p[TRIM] > TRIM_OFF {
        trim(&mut ch, rate, p[TRIM]);
    }
    for x in &mut ch {
        let size = |share: f64| (share * x.len() as f64) as usize;
        let (start, end) = (size(p[FADE_IN]), size(p[FADE_OUT]));
        fade(x.iter_mut().take(start), start);
        fade(x.iter_mut().rev().take(end), end);
    }
    let peak = peak(&ch);
    if on(NORMALIZE) && peak > 0.0 {
        ch.iter_mut().flatten().for_each(|x| *x /= peak);
    }
    ch
}

/// Curva en S, de 0 a 1.
fn fade<'a>(samples: impl Iterator<Item = &'a mut f32>, frames: usize) {
    for (i, x) in samples.enumerate() {
        let at = i as f32 / frames as f32;
        *x *= at * at * (3.0 - 2.0 * at);
    }
}

/// Si era mono, copia el canal en el otro lado.
fn stereo(ch: &mut Channels) -> &mut [Vec<f32>; 2] {
    if ch.len() < 2 {
        ch.push(ch[0].clone());
    }
    ch.truncate(2);
    ch.as_mut_slice().try_into().unwrap()
}

/// Para los efectos que trabajan en estéreo. En mono, el otro lado se queda en silencio.
fn in_pairs(ch: &mut Channels, mut f: impl FnMut(&mut [f32], &mut [f32])) {
    if let [l, r, ..] = ch.as_mut_slice() {
        f(l, r);
    } else {
        let mut none = vec![0.0; ch[0].len()];
        f(&mut ch[0], &mut none);
    }
}

fn boost(ch: &mut Channels, rate: f64, db: f64, clip: bool) {
    // Sin nada por encima de 0 dB no hay nada que recortar.
    if clip && peak(ch) as f64 * gain(db) > 1.0 {
        let mut distortion = Distortion::new(rate);
        distortion.set(0, db);
        distortion.set(1, 1.0);
        in_pairs(ch, |l, r| distortion.process(l, r));
    } else if db != 0.0 {
        let gain = gain(db) as f32;
        ch.iter_mut().flatten().for_each(|x| *x *= gain);
    }
}

/// `far`: sala grande y lejana; si no, pequeña y cercana.
fn reverb(ch: &mut Channels, rate: f64, amount: f64, far: bool) {
    let [l, r] = stereo(ch);
    let (size, seconds, predelay, high_cut) = if far { (0.9, 3.0, 0.03, 6000.0) } else { (0.2, 0.5, 0.0, 9000.0) };
    // Hasta que la cola baja unos 95 dB.
    let frames = l.len() + ((seconds * 1.6 + predelay) * rate) as usize;
    l.resize(frames, 0.0);
    r.resize(frames, 0.0);
    let (mut a, mut b) = (l.clone(), r.clone());
    let mut effect = Reverb::new(rate);
    for (i, value) in [size, seconds, predelay, 120.0, high_cut].into_iter().enumerate() {
        effect.set(i, value);
    }
    effect.process(&mut a, &mut b);
    let (dry, wet) = ((2.0 - 2.0 * amount).min(1.0) as f32, (2.0 * amount).min(1.0) as f32);
    for (x, a) in [(l, a), (r, b)] {
        for (x, a) in x.iter_mut().zip(a) {
            *x = *x * dry + a * wet;
        }
    }
}

/// Quita el final que queda por debajo de ese nivel respecto al pico.
fn trim(ch: &mut Channels, rate: f64, db: f64) {
    let threshold = peak(ch) * gain(db) as f32;
    if threshold == 0.0 {
        return;
    }
    let length = ch[0].len();
    let end = ch.iter().filter_map(|x| x.iter().rposition(|x| x.abs() > threshold)).max().map_or(length, |i| i + 1);
    if end == length {
        return;
    }
    let frames = ((TRIM_FADE * rate) as usize).min(end);
    for x in ch {
        x.truncate(end);
        fade(x.iter_mut().rev().take(frames), frames);
    }
}

/// Cruces por cero del filtro de `pogo` a cada lado, y puntos de su tabla entre dos de ellos.
const ZEROS: usize = 16;
const FINE: usize = 256;

/// Dobla el tono como una cinta que cambia de velocidad. A la izquierda empieza agudo y cae enseguida a
/// su tono: más golpe. A la derecha empieza en su tono y se hunde hacia el final: una cola más grave.
fn pogo(ch: &Channels, rate: f64, amount: f64) -> Channels {
    let table: Vec<f64> = (0..=ZEROS * FINE + 1).map(|i| {
        let x = i as f64 / FINE as f64;
        let sinc = if i == 0 { 1.0 } else { (PI * x).sin() / (PI * x) };
        sinc * (0.5 + 0.5 * (PI * (x / ZEROS as f64).min(1.0)).cos())
    }).collect();
    let kernel = |x: f64| {
        let at = x.abs() * FINE as f64;
        let i = at as usize;
        if i > ZEROS * FINE { 0.0 } else { table[i] + (table[i + 1] - table[i]) * (at - i as f64) }
    };
    let length = ch[0].len();
    let mut out: Channels = ch.iter().map(|_| Vec::with_capacity(length * 2)).collect();
    let (mut pos, mut frame) = (0.0, 0.0);
    while pos < length as f64 {
        let octaves = if amount < 0.0 {
            -amount * (-frame / (POGO_PUNCH * rate)).exp()
        } else {
            -amount * (pos / length as f64).powi(2)
        };
        let speed = (POGO_OCTAVES * octaves).exp2();
        // Al acelerar, lo que ya no cabe se filtra antes.
        let cutoff = (1.0 / speed).min(1.0);
        let reach = ZEROS as f64 / cutoff;
        let from = (pos - reach).ceil().max(0.0) as usize;
        let to = ((pos + reach).floor() as usize).min(length - 1);
        let mut sums = [0.0f64; 2];
        for i in from..=to {
            let weight = kernel((i as f64 - pos) * cutoff);
            for (sum, x) in sums.iter_mut().zip(ch) {
                *sum += x[i] as f64 * weight;
            }
        }
        for (out, sum) in out.iter_mut().zip(sums) {
            out.push((sum * cutoff) as f32);
        }
        pos += speed;
        frame += 1.0;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f64 = 48000.0;

    /// El valor de fábrica de cada parámetro salvo los indicados.
    fn with(changes: &[(usize, f64)]) -> [f64; PARAMS] {
        let mut p = OFF;
        changes.iter().for_each(|(i, v)| p[*i] = *v);
        p
    }

    fn one(pcm: &[f32], changes: &[(usize, f64)]) -> Vec<Vec<f32>> {
        render(vec![pcm.to_vec()], RATE, &with(changes))
    }

    fn sine(freq: f64, seconds: f64, gain: f64) -> Vec<f32> {
        (0..(seconds * RATE) as usize).map(|i| (gain * (TAU * freq * i as f64 / RATE).sin()) as f32).collect()
    }

    fn top(x: &[f32]) -> f32 {
        x.iter().fold(0.0, |m, x| m.max(x.abs()))
    }

    /// Frecuencia media, contando pasos por cero hacia arriba.
    fn pitch(x: &[f32]) -> f64 {
        let ups: Vec<usize> = (1..x.len()).filter(|i| x[i - 1] < 0.0 && x[*i] >= 0.0).collect();
        (ups.len() - 1) as f64 * RATE / (ups[ups.len() - 1] - ups[0]) as f64
    }

    /// Amplitud de una frecuencia.
    fn level(x: &[f32], freq: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (i, x) in x.iter().enumerate() {
            let (sin, cos) = (TAU * freq * i as f64 / RATE).sin_cos();
            re += *x as f64 * cos;
            im += *x as f64 * sin;
        }
        2.0 * re.hypot(im) / x.len() as f64
    }

    #[test]
    fn with_everything_off_nothing_changes() {
        let x = sine(100.0, 0.1, 0.5);
        assert_eq!(one(&x, &[]), [x]);
    }

    #[test]
    fn simple_tools() {
        assert_eq!(one(&[0.5, 1.0, 0.0], &[(DC, 1.0)]), [[0.0, 0.5, -0.5]]);
        assert_eq!(one(&[0.25, -0.5], &[(NORMALIZE, 1.0)]), [[0.5, -1.0]]);
        assert_eq!(one(&[0.0, 0.0], &[(NORMALIZE, 1.0)]), [[0.0, 0.0]]);
        assert_eq!(one(&[1.0, 2.0, 3.0], &[(REVERSE, 1.0)]), [[3.0, 2.0, 1.0]]);
        assert_eq!(one(&[1.0, -2.0], &[(POLARITY, 1.0)]), [[-1.0, 2.0]]);
        let stereo = render(vec![vec![1.0], vec![2.0]], RATE, &with(&[(SWAP, 1.0)]));
        assert_eq!(stereo, [[2.0], [1.0]]);
        assert_eq!(one(&[1.0], &[(SWAP, 1.0)]), [[1.0]], "mono sigue siendo mono");
    }

    #[test]
    fn fade_stereo_goes_from_left_to_right() {
        let out = one(&[1.0; 1001], &[(FADE_STEREO, 1.0)]);
        assert_eq!((out[0][0], out[1][0]), (1.0, 0.0));
        assert_eq!((out[0][500], out[1][500]), (1.0, 1.0));
        assert_eq!((out[0][1000], out[1][1000]), (0.0, 1.0));
    }

    #[test]
    fn fades_start_and_end_in_silence() {
        let x = &one(&[1.0; 1000], &[(FADE_IN, 0.5), (FADE_OUT, 0.25)])[0];
        assert_eq!((x[0], x[600], x[999]), (0.0, 1.0, 0.0));
        assert!((x[250] - 0.5).abs() < 0.01 && (x[875] - 0.5).abs() < 0.01);
    }

    #[test]
    fn trim_removes_only_the_quiet_end() {
        let mut x = vec![0.0f32; 4800];
        x.extend([0.5; 4800]);
        x.extend([0.0001; 9600]);
        assert_eq!(one(&x, &[(TRIM, -60.0)])[0].len(), 9600);
        assert_eq!(one(&x, &[(TRIM, -90.0)])[0].len(), 19200);
        assert_eq!(one(&[0.0; 10], &[(TRIM, -60.0)])[0].len(), 10);
    }

    #[test]
    fn pogo_to_the_left_raises_only_the_start() {
        let x = sine(200.0, 1.0, 0.5);
        let out = &one(&x, &[(POGO, -1.0)])[0];
        assert!(pitch(&out[..960]) > 500.0, "{}", pitch(&out[..960]));
        assert!((pitch(&out[24000..]) - 200.0).abs() < 1.0, "{}", pitch(&out[24000..]));
        assert!(out.len() < x.len());
    }

    #[test]
    fn pogo_to_the_right_sinks_the_end() {
        let x = sine(400.0, 1.0, 0.5);
        let out = &one(&x, &[(POGO, 1.0)])[0];
        assert!((pitch(&out[..4800]) - 400.0).abs() < 8.0, "{}", pitch(&out[..4800]));
        let end = pitch(&out[out.len() - 4800..]);
        assert!(end > 98.0 && end < 125.0, "{end}");
        assert!(out.len() > x.len() && out.len() < 4 * x.len());
    }

    #[test]
    fn pogo_does_not_fold_high_frequencies() {
        // Dos octavas más arriba quedaría por encima de lo que cabe: tiene que desaparecer.
        let out = &one(&sine(15000.0, 0.5, 1.0), &[(POGO, -1.0)])[0];
        assert!(top(&out[40..200]) < 0.01, "{}", top(&out[40..200]));
        assert!(top(&out[out.len() - 2000..]) > 0.95);
    }

    #[test]
    fn boost_and_clip() {
        let x = sine(1000.0, 0.2, 0.5);
        assert!((top(&one(&x, &[(BOOST, 12.0)])[0]) - 2.0).abs() < 0.02);
        let clipped = &one(&x, &[(BOOST, 12.0), (CLIP, 1.0)])[0];
        assert!(top(clipped) < 1.3 && level(&clipped[4800..], 3000.0) > 0.1);
        // Por debajo de 0 dB no toca nada.
        let quiet = &one(&x, &[(CLIP, 1.0)])[0];
        assert!(level(&quiet[4800..], 3000.0) < 0.001);
    }

    #[test]
    fn eq_lifts_or_cuts_both_ends() {
        for (value, up) in [(12.0, true), (-12.0, false)] {
            for (freq, moves) in [(40.0, true), (1000.0, false), (15000.0, true)] {
                let x = sine(freq, 0.5, 0.1);
                let gain = level(&one(&x, &[(EQ, value)])[0][4800..], freq) / 0.1;
                assert!(if !moves { (gain - 1.0).abs() < 0.2 } else if up { gain > 2.5 } else { gain < 0.4 }, "{value} {freq}: {gain}");
            }
        }
    }

    #[test]
    fn ring_modulation_replaces_the_tone_with_its_neighbours() {
        let x = &one(&sine(1000.0, 1.0, 1.0), &[(RING, 1.0), (RING_FREQ, 200.0)])[0];
        assert!((level(x, 800.0) - 0.5).abs() < 0.01 && (level(x, 1200.0) - 0.5).abs() < 0.01 && level(x, 1000.0) < 0.01);
    }

    #[test]
    fn the_filter_cuts_highs_and_rings_at_its_frequency() {
        let at = |freq: f64, q: f64| level(&one(&sine(freq, 0.5, 0.1), &[(CUT, 500.0), (RES, q)])[0][12000..], freq) / 0.1;
        assert!(at(100.0, 0.7) > 0.95 && at(5000.0, 0.7) < 0.02);
        assert!(at(500.0, 8.0) > 6.0);
    }

    #[test]
    fn reverb_adds_a_tail_and_makes_it_stereo() {
        let mut x = vec![0.0; 4800];
        x[0] = 1.0;
        let small = one(&x, &[(REVERB, 0.5)]);
        let big = one(&x, &[(REVERB, 0.5), (ROOM, 1.0)]);
        assert!(small.len() == 2 && small[0] != small[1]);
        assert!(small[0][0] > 0.9, "conserva el golpe: {}", small[0][0]);
        assert!(small[0].len() > x.len() && big[0].len() > 2 * small[0].len());
        // La cola acaba en silencio, no cortada.
        assert!(top(&small[0][small[0].len() - 100..]) < 1e-4);
    }

    #[test]
    fn stereo_delay_moves_one_side() {
        let right_late = one(&[1.0, 0.5], &[(STEREO, 0.001)]);
        assert_eq!((right_late[0][0], right_late[1][0], right_late[1][48]), (1.0, 0.0, 1.0));
        assert_eq!(right_late[0].len(), 50);
        let left_late = one(&[1.0, 0.5], &[(STEREO, -0.001)]);
        assert_eq!((left_late[0][48], left_late[1][0]), (1.0, 1.0));
    }

    #[test]
    fn everything_at_once_stays_finite_and_normalized() {
        let all = [(DC, 1.0), (NORMALIZE, 1.0), (REVERSE, 1.0), (POLARITY, 1.0), (FADE_STEREO, 1.0), (SWAP, 1.0), (FADE_IN, 1.0),
            (FADE_OUT, 1.0), (TRIM, -20.0), (BOOST, 24.0), (CLIP, 1.0), (EQ, 12.0), (RING, 0.5), (RING_FREQ, 5000.0), (CUT, 20.0),
            (RES, 12.0), (ROOM, 1.0), (REVERB, 1.0), (STEREO, 0.02), (POGO, 1.0)];
        for pcm in [vec![], vec![1.0], vec![0.0; 100], sine(60.0, 0.3, 1.0)] {
            for pogo in [-1.0, 1.0] {
                let mut p = with(&all);
                p[POGO] = pogo;
                let out = render(vec![pcm.clone()], RATE, &p);
                assert!(!out[0].is_empty() && out.iter().flatten().all(|x| x.is_finite() && x.abs() <= 1.0001));
            }
        }
    }
}
