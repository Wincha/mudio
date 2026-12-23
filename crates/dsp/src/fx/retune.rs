//! Mover de tono las notas de una voz ya grabada, una a una. Se calcula una vez, fuera del audio, con PSOLA: se marca cada
//! periodo de la voz y se vuelven a pegar más juntos o más separados. Cada trozo conserva su forma, y con ella el timbre
//! de quien canta; leer más deprisa, en cambio, lo haría sonar más pequeño. Lo que no es de una nota que cambie no se toca.

use std::f64::consts::PI;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Note {
    /// En segundos.
    pub start: f64,
    pub end: f64,
    /// La que suena, en semitonos con decimales, y la que tiene que sonar.
    pub pitch: f64,
    pub to: f64,
    /// Cuánto queda de lo que el tono se mueve dentro de la nota: 0, plana; 1, como se cantó.
    pub keep: f64,
}

impl Note {
    fn changes(&self) -> bool {
        (self.to - self.pitch).abs() > 1e-6 || (self.keep - 1.0).abs() > 1e-6
    }
}

/// Las notas más juntas que esto se calculan de una vez, para que no se note la unión.
const JOINED: f64 = 0.03;
/// Lo que se sigue antes de una nota y después: su entrada y su final también son suyos.
const BEFORE: f64 = 0.02;
const AFTER: f64 = 0.06;
/// Lo que tarda en pasar del cambio de una nota al de la siguiente, a cada lado.
const TURN: f64 = 0.02;
/// Cuánto tiene que parecerse un periodo al siguiente para que sea voz, y no una consonante.
const VOICED: f64 = 0.55;
/// Con esto, el siguiente periodo se da por bueno sin buscar más lejos.
const SURE: f64 = 0.8;

struct Mark {
    at: f64,
    period: f64,
    voiced: bool,
}

/// `notes`, en orden y sin pisarse.
pub fn retune(ch: &[Vec<f32>], rate: f64, notes: &[Note]) -> Vec<Vec<f32>> {
    let mut out = ch.to_vec();
    let frames = ch[0].len();
    if frames == 0 {
        return out;
    }
    let mid: Vec<f32> = (0..frames).map(|i| ch.iter().map(|x| x[i]).sum::<f32>() / ch.len() as f32).collect();
    let mut first = 0;
    while first < notes.len() {
        let mut last = first;
        while last + 1 < notes.len() && notes[last + 1].start - notes[last].end < JOINED {
            last += 1;
        }
        let run = &notes[first..=last];
        if run.iter().any(Note::changes) {
            let floor = if first > 0 { notes[first - 1].end } else { 0.0 };
            let roof = notes.get(last + 1).map_or(f64::MAX, |n| n.start);
            let from = (run[0].start - BEFORE).max(floor) * rate;
            let to = ((run[run.len() - 1].end + AFTER).min(roof) * rate).min(frames as f64 - 1.0);
            let marks = track(&mid, rate, run, from, to);
            paste(ch, &mut out, &marks, &shifts(&marks, rate, run), rate, to);
        }
        first = last + 1;
    }
    out
}

/// La nota de ese instante, o la más cercana.
fn at(run: &[Note], seconds: f64) -> &Note {
    run.iter().rev().find(|n| n.start <= seconds).unwrap_or(&run[0])
}

fn read(x: &[f32], i: isize) -> f64 {
    if i >= 0 && (i as usize) < x.len() { x[i as usize] as f64 } else { 0.0 }
}

/// Marca cada periodo, siguiendo la onda. Sabiendo ya la nota, no se puede equivocar de octava.
fn track(x: &[f32], rate: f64, run: &[Note], from: f64, to: f64) -> Vec<Mark> {
    let mut marks: Vec<Mark> = Vec::new();
    let expected = |at_frame: f64| rate / (440.0 * ((at(run, at_frame / rate).pitch - 69.0) / 12.0).exp2());
    // Se empieza en lo más alto del primer periodo: el trozo se corta donde menos suena.
    let start = from.max(0.0) as usize;
    let mut pos = (start..(start + expected(from) as usize + 1).min(x.len()))
        .max_by(|&a, &b| x[a].abs().total_cmp(&x[b].abs())).unwrap_or(start) as f64;
    let mut known: Option<f64> = None;
    while pos <= to {
        let due = expected(pos);
        let near = known.and_then(|p| search(x, pos, due, p * 0.9, p * 1.1)).filter(|(_, score)| *score >= SURE);
        let found = near.or_else(|| search(x, pos, due, due * 0.76, due * 1.32)).filter(|(_, score)| *score >= VOICED);
        let period = found.map_or(due, |(p, _)| p);
        known = found.map(|(p, _)| p);
        marks.push(Mark { at: pos, period, voiced: found.is_some() });
        pos += period;
    }
    marks
}

/// El periodo de `least` a `most` muestras con el que la onda más se parece a la que viene detrás, y cuánto se parece.
fn search(x: &[f32], pos: f64, due: f64, least: f64, most: f64) -> Option<(f64, f64)> {
    let middle = pos.round() as isize;
    let half = (due / 2.0) as isize;
    let score = |lag: isize, every: usize| {
        let (mut dot, mut a2, mut b2) = (0.0, 1e-9, 1e-9);
        for i in (-half..=half).step_by(every) {
            let (a, b) = (read(x, middle + i), read(x, middle + i + lag));
            dot += a * b;
            a2 += a * a;
            b2 += b * b;
        }
        dot / (a2 * b2).sqrt()
    };
    let (least, most) = ((least as isize).max(2), most.ceil() as isize);
    let every = (due / 90.0).max(1.0) as usize;
    let pick = |range: std::ops::RangeInclusive<isize>, step: usize, every: usize| {
        range.step_by(step).map(|lag| (score(lag, every), lag)).max_by(|a, b| a.0.total_cmp(&b.0))
    };
    let (_, rough) = pick(least..=most, every, every)?;
    let reach = every as isize;
    let (best, lag) = pick((rough - reach).max(2)..=rough + reach, 1, 1)?;
    // Entre muestras, con una parábola.
    let (a, c) = (score(lag - 1, 1), score(lag + 1, 1));
    let bend = a - 2.0 * best + c;
    let shift = if bend < -1e-12 { (0.5 * (a - c) / bend).clamp(-0.5, 0.5) } else { 0.0 };
    Some((lag as f64 + shift, best))
}

/// Lo que se mueve cada periodo, en semitonos. Las consonantes, nada.
fn shifts(marks: &[Mark], rate: f64, run: &[Note]) -> Vec<f64> {
    let heard: Vec<f64> = marks.iter().map(|m| 69.0 + 12.0 * (rate / m.period / 440.0).log2()).collect();
    marks.iter().enumerate().map(|(i, m)| {
        if !m.voiced {
            return 0.0;
        }
        let seconds = m.at / rate;
        let note = at(run, seconds);
        // El cambio de una nota a la siguiente, poco a poco.
        let (mut whole, mut weight) = (0.0, 0.0);
        for k in -4..=4 {
            let n = at(run, seconds + TURN * k as f64 / 4.0);
            whole += n.to - n.pitch;
            weight += 1.0;
        }
        // El tono de ahora, sin el temblor de la medida.
        let around = i.saturating_sub(2)..(i + 3).min(marks.len());
        let (sum, n) = around.filter(|&k| marks[k].voiced).fold((0.0, 0.0), |(s, n), k| (s + heard[k], n + 1.0));
        (whole / weight + (note.keep - 1.0) * (sum / n - note.pitch)).clamp(-24.0, 24.0)
    }).collect()
}

/// Muestras a cada lado con las que se lee entre dos.
const TAPS: isize = 8;

/// Vuelve a pegar los periodos a la distancia que les toca. Sin mover nada, sale lo mismo que entró.
fn paste(ch: &[Vec<f32>], out: &mut [Vec<f32>], marks: &[Mark], shifts: &[f64], rate: f64, to: f64) {
    if marks.len() < 3 {
        return;
    }
    let base = (marks[0].at - marks[0].period).floor() as isize;
    let size = (to - base as f64 + 2.0 * marks.iter().fold(0.0, |m: f64, x| m.max(x.period))) as usize + 4;
    let mut wet = vec![vec![0.0f64; size]; ch.len()];
    let last = marks[marks.len() - 1].at;
    let mut i = 0;
    let mut t = marks[0].at;
    let mut end = t;
    while t <= last + 1e-6 {
        while i + 1 < marks.len() && (marks[i + 1].at - t).abs() <= (marks[i].at - t).abs() {
            i += 1;
        }
        let m = &marks[i];
        let left = if i > 0 { m.at - marks[i - 1].at } else { m.period };
        let factor = (shifts[i] / 12.0).exp2();
        // Más juntos suman más: así suena igual de fuerte.
        let gain = factor.sqrt().recip();
        let (a, b) = ((t - left).ceil() as isize, (t + m.period).floor() as isize);
        let by = m.at - t;
        let whole = by.round();
        let part = by - whole;
        // Lo mismo para todas las muestras del trozo.
        let taps: Option<Vec<f64>> = (part.abs() > 1e-6).then(|| (1 - TAPS..=TAPS).map(|k| {
            let d = part - k as f64;
            let edge = TAPS as f64 + 0.5;
            if d.abs() < 1e-9 { 1.0 } else { (PI * d).sin() / (PI * d) * (0.5 + 0.5 * (PI * d / edge).cos()) }
        }).collect());
        for o in a..=b {
            let place = o - base;
            if place < 0 || place as usize >= size {
                continue;
            }
            let d = o as f64 - t;
            let w = gain * (0.5 + 0.5 * (PI * d / if d < 0.0 { left } else { m.period }).cos());
            let from = o + whole as isize;
            for (wet, x) in wet.iter_mut().zip(ch) {
                let v = match &taps {
                    None => read(x, from),
                    Some(taps) => taps.iter().zip(1 - TAPS..).map(|(w, k)| w * read(x, from + k)).sum(),
                };
                wet[place as usize] += v * w;
            }
        }
        end = t;
        t += m.period / factor;
    }
    let from = marks[0].at.ceil() as usize;
    let until = (end as usize).min(ch[0].len() - 1);
    if until <= from {
        return;
    }
    // Tan fuerte como se cantó: al moverse, los armónicos caen más o menos cerca de las resonancias.
    let hop = (rate * 0.01) as usize;
    let blocks = (until - from) / hop + 1;
    let energy = |at: &dyn Fn(usize, usize) -> f64| -> Vec<f64> {
        let each: Vec<f64> = (0..blocks).map(|b| {
            (from + b * hop..(from + (b + 1) * hop).min(until)).map(|o| (0..ch.len()).map(|c| at(c, o).powi(2)).sum::<f64>()).sum()
        }).collect();
        (0..blocks).map(|b| each[b.saturating_sub(2)..(b + 3).min(blocks)].iter().sum()).collect()
    };
    let was = energy(&|c, o| ch[c][o] as f64);
    let now = energy(&|c, o| wet[c][(o as isize - base) as usize]);
    let level: Vec<f64> = was.iter().zip(&now).map(|(was, now)| if *now > 1e-9 { (was / now).sqrt().clamp(0.6, 1.6) } else { 1.0 }).collect();
    // Entra y sale en un periodo, sobre lo que ya había.
    let (rise, fall) = (marks[0].period, marks[marks.len() - 1].period);
    for o in from..=until {
        // De la mitad de un trozo a la del siguiente.
        let place = ((o - from) as f64 / hop as f64 - 0.5).clamp(0.0, (blocks - 1) as f64);
        let (block, part) = (place as usize, place.fract());
        let level = level[block] + (level[(block + 1).min(blocks - 1)] - level[block]) * part;
        let g = ((o as f64 - marks[0].at) / rise).min((end - o as f64) / fall).clamp(0.0, 1.0);
        for (out, wet) in out.iter_mut().zip(&wet) {
            let place = (o as isize - base) as usize;
            out[o] = (out[o] as f64 * (1.0 - g) + wet[place] * level * g) as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const SR: f64 = 48000.0;

    /// Una vocal: un golpe por periodo, con resonancias en 700 y 1200 Hz. `pitch` da la nota en cada segundo.
    fn voice(seconds: f64, pitch: impl Fn(f64) -> f64) -> Vec<f32> {
        let mut phase = 0.0;
        let mut poles = [(700.0, 80.0, 0.0, 0.0), (1200.0, 100.0, 0.0, 0.0)];
        (0..(seconds * SR) as usize).map(|i| {
            phase += 440.0 * ((pitch(i as f64 / SR) - 69.0) / 12.0).exp2() / SR;
            let hit = if phase >= 1.0 { phase -= 1.0; 1.0 } else { 0.0 };
            let mut y = 0.0;
            for (hz, width, a, b) in &mut poles {
                let r = (-PI * *width / SR).exp();
                let v = hit + 2.0 * r * (TAU * *hz / SR).cos() * *a - r * r * *b;
                *b = *a;
                *a = v;
                y += v * 0.06;
            }
            y as f32
        }).collect()
    }
    fn heard(x: &[f32], near: f64) -> f64 {
        let due = SR / (440.0 * ((near - 69.0) / 12.0).exp2());
        // Tres periodos seguidos, buscando con un margen de seis semitonos.
        let (lag, score) = search(x, x.len() as f64 / 2.0, due * 2.0, due * 0.72, due * 1.4).unwrap();
        assert!(score > 0.8, "{score}");
        69.0 + 12.0 * (SR / lag / 440.0).log2()
    }
    fn level(x: &[f32], hz: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in x.iter().enumerate() {
            let w = 0.5 - 0.5 * (TAU * i as f64 / x.len() as f64).cos();
            let (s, c) = (TAU * hz * i as f64 / SR).sin_cos();
            re += *v as f64 * w * c;
            im += *v as f64 * w * s;
        }
        re.hypot(im) * 4.0 / x.len() as f64
    }
    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }
    const fn note(start: f64, end: f64, pitch: f64, to: f64, keep: f64) -> Note {
        Note { start, end, pitch, to, keep }
    }
    fn piece(x: &[f32], from: f64, to: f64) -> &[f32] {
        &x[(from * SR) as usize..(to * SR) as usize]
    }

    #[test]
    fn sin_cambios_no_toca_nada() {
        let x = voice(0.5, |_| 57.0);
        assert_eq!(retune(std::slice::from_ref(&x), SR, &[note(0.0, 0.5, 57.0, 57.0, 1.0)])[0], x);
        assert_eq!(retune(std::slice::from_ref(&x), SR, &[])[0], x);
    }

    #[test]
    fn lleva_cada_nota_a_la_suya_y_deja_lo_demas() {
        // Tres notas separadas por silencios; solo se mueve la de en medio.
        let x: Vec<f32> = [52.3, 57.0, 60.4].iter().flat_map(|&p| {
            let mut v = voice(0.5, |_| p);
            v.extend(vec![0.0; 9600]);
            v
        }).collect();
        for to in [50.0, 55.0, 56.5, 59.0, 64.0] {
            let notes = [note(0.0, 0.5, 52.3, 52.3, 1.0), note(0.7, 1.2, 57.0, to, 1.0), note(1.4, 1.9, 60.4, 60.4, 1.0)];
            let out = &retune(std::slice::from_ref(&x), SR, &notes)[0];
            assert_eq!(out.len(), x.len());
            assert_eq!(piece(out, 0.0, 0.65), piece(&x, 0.0, 0.65));
            assert_eq!(piece(out, 1.4, 2.0), piece(&x, 1.4, 2.0));
            let now = heard(piece(out, 0.8, 1.1), to);
            assert!((now - to).abs() < 0.05, "{to}: {now}");
            let ratio = rms(piece(out, 0.8, 1.1)) / rms(piece(&x, 0.8, 1.1));
            assert!((0.93..1.07).contains(&ratio), "{to}: {ratio}");
        }
    }

    #[test]
    fn conserva_el_timbre_de_la_voz() {
        let x = voice(1.0, |_| 45.0);
        let out = &retune(std::slice::from_ref(&x), SR, &[note(0.0, 1.0, 45.0, 52.0, 1.0)])[0];
        // Lo más fuerte de la vocal sigue en 700 Hz, no a siete semitonos de allí.
        let around = |x: &[f32], hz: f64| (0..60).map(|k| level(piece(x, 0.3, 0.7), hz - 90.0 + 3.0 * k as f64)).fold(0.0, f64::max);
        let (kept, moved) = (around(out, 700.0), around(out, 700.0 * (7.0f64 / 12.0).exp2()));
        assert!(kept > 2.0 * moved, "{kept} {moved}");
    }

    #[test]
    fn aplana_el_vibrato_o_lo_deja() {
        let sung = |t: f64| 57.0 + 0.6 * (TAU * 5.0 * t).sin();
        let x = voice(1.2, sung);
        let swing = |keep: f64| {
            let out = &retune(std::slice::from_ref(&x), SR, &[note(0.0, 1.2, 57.0, 58.0, keep)])[0];
            let all: Vec<f64> = (0..60).map(|k| heard(piece(out, 0.2 + 0.01 * k as f64, 0.26 + 0.01 * k as f64), 58.0)).collect();
            let (low, high) = all.iter().fold((f64::MAX, f64::MIN), |(a, b), &v| (a.min(v), b.max(v)));
            let mean = all.iter().sum::<f64>() / all.len() as f64;
            assert!((mean - 58.0).abs() < 0.08, "{keep}: {mean}");
            high - low
        };
        assert!(swing(0.0) < 0.2, "{}", swing(0.0));
        assert!((swing(0.5) - 0.6).abs() < 0.2, "{}", swing(0.5));
        assert!((swing(1.0) - 1.2).abs() < 0.25, "{}", swing(1.0));
    }

    #[test]
    fn dos_notas_ligadas_se_mueven_cada_una_por_su_lado_sin_chasquido() {
        let x = voice(1.0, |t| if t < 0.5 { 57.0 } else { 60.0 });
        let out = &retune(std::slice::from_ref(&x), SR, &[note(0.0, 0.5, 57.0, 56.0, 1.0), note(0.5, 1.0, 60.0, 62.0, 1.0)])[0];
        assert!((heard(piece(out, 0.2, 0.4), 56.0) - 56.0).abs() < 0.05);
        assert!((heard(piece(out, 0.6, 0.9), 62.0) - 62.0).abs() < 0.05);
        let jump = |x: &[f32]| x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        assert!(jump(out) < 1.4 * jump(&x), "{} {}", jump(out), jump(&x));
    }

    #[test]
    fn los_dos_lados_van_juntos() {
        let left = voice(0.6, |_| 57.0);
        let right: Vec<f32> = left.iter().map(|v| v * 0.5).collect();
        let out = retune(&[left, right], SR, &[note(0.0, 0.6, 57.0, 60.0, 1.0)]);
        for (l, r) in out[0].iter().zip(&out[1]) {
            assert!((l * 0.5 - r).abs() < 1e-5);
        }
    }

    #[test]
    fn el_ruido_y_los_extremos_no_lo_rompen() {
        let mut seed = 1u32;
        let noise: Vec<f32> = (0..24000).map(|_| { seed = seed.wrapping_mul(1664525).wrapping_add(1013904223); (seed >> 16) as f32 / 65536.0 - 0.5 }).collect();
        // Una consonante no es una nota: sale casi como entró.
        let out = &retune(std::slice::from_ref(&noise), SR, &[note(0.0, 0.5, 60.0, 65.0, 1.0)])[0];
        assert!((rms(out) / rms(&noise) - 1.0).abs() < 0.15, "{}", rms(out) / rms(&noise));
        for frames in [0, 1, 50, 3000] {
            for n in [note(0.0, 9.0, 0.0, 127.0, 0.0), note(0.0, 9.0, 127.0, 0.0, 1.0), note(0.01, 0.02, 60.0, 72.0, 1.0), note(5.0, 6.0, 60.0, 61.0, 1.0)] {
                let out = retune(&[noise[..frames].to_vec()], SR, &[n]);
                assert_eq!(out[0].len(), frames);
                assert!(out[0].iter().all(|v| v.is_finite() && v.abs() < 3.0), "{frames} {n:?}");
            }
        }
    }
}
