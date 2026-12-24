//! El tono de las grabaciones, y dónde empieza cada periodo de la voz.

use std::f64::consts::PI;

use super::part_of;

/// Un periodo de la voz. En muestras.
#[derive(Clone, Copy)]
pub struct Mark {
    pub at: f64,
    pub period: f64,
    /// Se parece al que viene detrás.
    pub voiced: bool,
}

pub struct Pitch {
    /// Periodo en muestras, cada centésima; 0 donde no hay voz.
    periods: Vec<f64>,
    hop: f64,
}

impl Pitch {
    pub fn of(x: &[f32], rate: f64) -> Self {
        // Con unas ocho mil muestras por segundo sobra para el tono.
        let down = (rate / 8000.0).round().max(1.0) as usize;
        let low: Vec<f32> = x.chunks(down).map(|c| c.iter().sum::<f32>() / down as f32).collect();
        let slow = rate / down as f64;
        let hop = (slow * 0.01) as usize;
        let (least, most) = ((slow / 520.0) as usize, (slow / 65.0) as usize);
        let size = (slow * 0.025) as usize;
        let frames = low.len().saturating_sub(size + most) / hop;
        let energy = |at: usize| low[at..at + size].iter().map(|v| v * v).sum::<f32>();
        let mut all: Vec<f64> = (0..frames).map(|f| energy(f * hop) as f64).collect();
        let quiet = if all.is_empty() { 0.0 } else { 0.003 * part_of(&mut all, 0.8) as f32 };
        let mut score = vec![0.0f32; most + 1];
        let raw: Vec<f64> = (0..frames).map(|f| {
            let at = f * hop;
            let own = energy(at);
            if own <= quiet {
                return 0.0;
            }
            let a = &low[at..at + size];
            let mut other = energy(at + least);
            for lag in least..=most {
                let b = &low[at + lag..at + lag + size];
                let dot: f32 = a.iter().zip(b).map(|(a, b)| a * b).sum();
                score[lag] = dot / (own * other.max(1e-12)).sqrt();
                if let Some(next) = low.get(at + lag + size) {
                    other += next * next - b[0] * b[0];
                }
            }
            let best = score[least..=most].iter().fold(0.0f32, |m, v| m.max(*v));
            // El primero de los buenos: los demás son dos o tres periodos juntos.
            let lag = (least + 1..most).find(|&l| best > 0.55 && score[l] > 0.88 * best && score[l] >= score[l - 1] && score[l] >= score[l + 1]);
            lag.map_or(0.0, |l| {
                let bend = score[l - 1] - 2.0 * score[l] + score[l + 1];
                let part = if bend < -1e-9 { 0.5 * (score[l - 1] - score[l + 1]) / bend } else { 0.0 };
                (l as f64 + part.clamp(-0.5, 0.5) as f64) * down as f64
            })
        }).collect();
        // Los saltos sueltos son errores.
        let periods = (0..raw.len()).map(|i| {
            let mut around: Vec<f64> = raw[i.saturating_sub(2)..(i + 3).min(raw.len())].iter().copied().filter(|p| *p > 0.0).collect();
            if around.len() < 3 { 0.0 } else { part_of(&mut around, 0.5) }
        }).collect();
        Pitch { periods, hop: (hop * down) as f64 }
    }

    pub fn at(&self, sample: f64) -> f64 {
        self.periods.get((sample.max(0.0) / self.hop) as usize).copied().unwrap_or(0.0)
    }

    /// Una marca en cada periodo, siempre en el mismo punto de la onda: su pico, cuando se cierra la glotis.
    pub fn marks(&self, x: &[f32], rate: f64) -> Vec<Mark> {
        let soft = smooth(x, rate);
        // Según el micro, el pico va hacia arriba o hacia abajo.
        let skew: f64 = soft.iter().step_by(3).map(|v| (*v as f64).powi(3)).sum();
        let up = if skew < 0.0 { -1.0 } else { 1.0 };
        let height = |i: isize| if i >= 0 && (i as usize) < soft.len() { up * soft[i as usize] as f64 } else { -1.0 };
        let mut marks: Vec<Mark> = Vec::new();
        let mut frame = 0;
        while frame < self.periods.len() {
            if self.periods[frame] == 0.0 {
                frame += 1;
                continue;
            }
            let end = (frame..self.periods.len()).find(|&f| self.periods[f] == 0.0).unwrap_or(self.periods.len());
            let (from, to) = (frame as f64 * self.hop, end as f64 * self.hop + 0.02 * rate);
            // Se empieza en lo más alto, que es seguro, y se va hacia los dos lados.
            let top = (from as isize..to as isize).max_by(|&a, &b| height(a).total_cmp(&height(b))).unwrap_or(from as isize) as f64;
            let mut run = vec![top];
            for way in [-1.0, 1.0] {
                let mut at = top;
                loop {
                    let here = self.at(at);
                    let due = if here > 0.0 { here } else { self.periods[if way < 0.0 { frame } else { end - 1 }] };
                    let aim = at + way * due;
                    if aim < from || aim > to {
                        break;
                    }
                    let reach = 0.2 * due;
                    let worth = |i: isize| height(i) * (1.0 - 0.6 * ((i as f64 - aim) / reach).powi(2));
                    at = ((aim - reach) as isize..=(aim + reach) as isize).max_by(|&a, &b| worth(a).total_cmp(&worth(b))).map_or(aim, |i| i as f64);
                    run.push(at);
                }
            }
            run.sort_by(f64::total_cmp);
            marks.extend(run.windows(2).map(|p| Mark { at: p[0], period: p[1] - p[0], voiced: alike(x, p[0], p[1] - p[0]) }));
            if let Some(&last) = marks.last().filter(|_| run.len() > 1) {
                marks.push(Mark { at: run[run.len() - 1], ..last });
            }
            frame = end;
        }
        marks.sort_by(|a, b| a.at.total_cmp(&b.at));
        marks.dedup_by(|b, a| b.at - a.at < 0.4 * a.period);
        marks
    }
}

fn alike(x: &[f32], at: f64, period: f64) -> bool {
    let (from, lag) = ((at - period / 2.0).max(0.0) as usize, period as usize);
    let size = lag * 3 / 2;
    if from + lag + size > x.len() {
        return false;
    }
    let (mut dot, mut p, mut q) = (0.0f64, 1e-9, 1e-9);
    for (a, b) in x[from..from + size].iter().zip(&x[from + lag..]) {
        let (a, b) = (*a as f64, *b as f64);
        dot += a * b;
        p += a * a;
        q += b * b;
    }
    dot / (p * q).sqrt() > 0.45
}

/// Solo los graves, que los agudos mueven el pico de un periodo a otro. Sin retraso: hacia delante y hacia atrás.
fn smooth(x: &[f32], rate: f64) -> Vec<f32> {
    let k = 1.0 - (-2.0 * PI * 900.0 / rate).exp();
    let floor = 1.0 - (-2.0 * PI * 50.0 / rate).exp();
    let (mut y, mut slow) = (0.0, 0.0);
    let mut out: Vec<f32> = x.iter().map(|&v| {
        y += k * (v as f64 - y);
        slow += floor * (y - slow);
        (y - slow) as f32
    }).collect();
    y = 0.0;
    for v in out.iter_mut().rev() {
        y += k * (*v as f64 - y);
        *v = y as f32;
    }
    out
}
