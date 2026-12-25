//! Cuánto ruido cabe en cada banda sin que se oiga: lo que tapa la propia música, y lo que no se oye ni en silencio.

use crate::analysis::GRANULE;

/// Lo que marca en decibelios de presión un seno a tope: el volumen al que se supone que se escucha.
const FULL: f32 = 100.0;

/// Lo que se toma por tono una zona con muy pocas líneas, donde no se puede saber.
const FEW: f32 = 0.6;

fn bark(hz: f32) -> f32 {
    13.0 * (0.00076 * hz).atan() + 3.5 * (hz / 7500.0).powi(2).atan()
}

/// El umbral en silencio, en la escala de las líneas: 1 es un seno a tope.
fn quiet(hz: f32) -> f32 {
    let khz = (hz / 1000.0).max(0.02);
    let db = 3.64 * khz.powf(-0.8) - 6.5 * (-0.6 * (khz - 3.3).powi(2)).exp() + 0.001 * khz.powi(4);
    10f32.powf((db.min(60.0) - FULL) / 10.0)
}

/// Un tamaño de bloque: sus líneas repartidas en trozos de medio bark, y lo que cada trozo tapa a los demás.
struct Scale {
    /// Dónde empieza cada trozo; el último, dónde acaban.
    edges: Vec<usize>,
    /// Por trozo tapado, lo que le llega de cada uno.
    spread: Vec<Vec<f32>>,
    quiet: Vec<f32>,
    /// Lo que hay que bajar de un tono para que no se oiga el ruido: depende de su altura.
    tone: Vec<f32>,
}

impl Scale {
    fn new(rate: f32, lines: usize) -> Self {
        let hz = |line: f32| line * rate / 2.0 / lines as f32;
        let mut edges = vec![0];
        for i in 1..lines {
            if bark(hz(i as f32 + 0.5)) - bark(hz(*edges.last().unwrap() as f32)) > 0.5 {
                edges.push(i);
            }
        }
        edges.push(lines);
        let middle: Vec<f32> = edges.windows(2).map(|e| bark(hz((e[0] + e[1]) as f32 / 2.0))).collect();
        let spread = middle
            .iter()
            .map(|to| {
                let row: Vec<f32> = middle
                    .iter()
                    .map(|from| {
                        let d = to - from + 0.474;
                        let db = 15.81 + 7.5 * d - 17.5 * (1.0 + d * d).sqrt();
                        if db < -90.0 { 0.0 } else { 10f32.powf(db / 10.0) }
                    })
                    .collect();
                let sum: f32 = row.iter().sum();
                row.iter().map(|x| x / sum).collect()
            })
            .collect();
        let quiet = edges
            .windows(2)
            .map(|e| (e[0]..e[1]).map(|i| quiet(hz(i as f32 + 0.5))).fold(f32::MAX, f32::min))
            .collect();
        let tone = middle.iter().map(|z| 14.5 + z / 2.0).collect();
        Self { edges, spread, quiet, tone }
    }

    /// El ruido que cabe por línea en cada trozo.
    fn allowed(&self, lines: &[f32]) -> Vec<f32> {
        let n = lines.len();
        // Las líneas solas bailan con la fase: con las de al lado se quedan quietas.
        let power: Vec<f32> = (0..n)
            .map(|i| {
                let side = lines.get(i + 1).unwrap_or(&0.0) - if i > 0 { lines[i - 1] } else { 0.0 };
                0.5 * (lines[i] * lines[i] + side * side) + 1e-20
            })
            .collect();
        let parts = self.edges.len() - 1;
        let logs: Vec<f32> = power.iter().map(|x| x.ln()).collect();
        let energy: Vec<f32> = (0..parts).map(|p| power[self.edges[p]..self.edges[p + 1]].iter().sum()).collect();
        // Un tono tapa mucho menos que un ruido: se distinguen por lo que sobresalen sus líneas de las de alrededor.
        let masks: Vec<f32> = (0..parts)
            .map(|p| {
                let around = self.edges[p.saturating_sub(1)]..self.edges[(p + 2).min(parts)];
                let n = around.len() as f32;
                let mean = power[around.clone()].iter().sum::<f32>() / n;
                let low = (logs[around].iter().sum::<f32>() / n).exp();
                // Con ruido salen unos 3 dB; con un tono, más de 15.
                let few = FEW * (1.0 - (self.edges[p + 1] - self.edges[p]) as f32 / 8.0);
                let tonal = ((10.0 * (mean / low).log10() - 4.0) / 10.0).clamp(few.max(0.0), 1.0);
                energy[p] * 10f32.powf(-(tonal * self.tone[p] + (1.0 - tonal) * 6.0) / 10.0)
            })
            .collect();
        (0..parts)
            .map(|p| {
                let width = (self.edges[p + 1] - self.edges[p]) as f32;
                let heard: f32 = self.spread[p].iter().zip(&masks).map(|(a, b)| a * b).sum();
                heard.max(self.quiet[p]) / width
            })
            .collect()
    }

    fn per_line(&self, lines: &[f32], out: &mut [f32]) {
        for (p, allowed) in self.allowed(lines).into_iter().enumerate() {
            out[self.edges[p]..self.edges[p + 1]].fill(allowed);
        }
    }
}

pub struct Hearing {
    long: Scale,
    short: Scale,
}

impl Hearing {
    pub fn new(rate: u32) -> Self {
        Self { long: Scale::new(rate as f32, GRANULE), short: Scale::new(rate as f32, GRANULE / 3) }
    }

    /// El ruido que cabe en cada línea.
    pub fn long(&self, lines: &[f32; GRANULE], out: &mut [f32; GRANULE]) {
        self.long.per_line(lines, out);
    }

    /// Igual, con las tres ventanas alternas.
    pub fn short(&self, lines: &[f32; GRANULE], out: &mut [f32; GRANULE]) {
        let mut each = [0.0; GRANULE / 3];
        for w in 0..3 {
            let one: Vec<f32> = lines[w..].iter().step_by(3).copied().collect();
            self.short.per_line(&one, &mut each);
            for (i, x) in each.iter().enumerate() {
                out[3 * i + w] = *x;
            }
        }
    }
}
