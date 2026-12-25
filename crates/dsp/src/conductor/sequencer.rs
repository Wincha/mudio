//! Qué empieza en cada bloque: las notas, los clips y los eventos de los mandos, en pasos de la canción.

use std::collections::VecDeque;

/// Números por nota: inicio, duración, nota, fuerza, balance, probabilidad, sílaba y si desliza. Como en `step-sequencer.ts`.
pub const NOTE: usize = 8;
/// Dónde va la probabilidad.
const CHANCE: usize = 5;
/// Lo que llega más tarde que esto, en segundos, se salta: tocarlo fuera de sitio suena peor.
const LATE: f64 = 0.02;

/// Como redondea JavaScript: las mitades, hacia arriba. La página hace las mismas cuentas.
pub fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}

/// Lo que se toca, en bucle.
#[derive(Default)]
pub struct Sequence {
    /// Seguidos y ordenados por inicio, que es el primer número de cada uno.
    pub events: Vec<f64>,
    /// Números de cada evento.
    pub stride: usize,
    /// Pasos que dura la vuelta, y el del transporte en el que empieza una.
    pub length: f64,
    pub offset: f64,
    /// Si son notas, que pueden tener probabilidad: con la misma, suenan las mismas en cada vuelta.
    pub seed: Option<f64>,
}

/// Los 32 bits de abajo, como los operadores de bits de JavaScript.
fn bits(x: f64) -> u32 {
    if x.is_finite() { (x.trunc() % 4_294_967_296.0) as i64 as u32 } else { 0 }
}

/// De 0 a 1, siempre lo mismo para la misma semilla, vuelta y nota. Igual que `roll` en `step-sequencer.ts`.
fn roll(seed: f64, lap: f64, start: f64, note: f64) -> f64 {
    let mut h = bits(seed).wrapping_mul(0x9e37_79b1) ^ bits(lap).wrapping_mul(0x85eb_ca6b)
        ^ bits(round(start * 960.0)).wrapping_mul(0xc2b2_ae35) ^ bits(round(note * 100.0)).wrapping_mul(0x27d4_eb2f);
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb_352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846c_a68b);
    h ^= h >> 16;
    h as f64 / 4_294_967_296.0
}

impl Sequence {
    /// Los que empiezan en [from, to), en pasos del transporte: su paso y su lugar en `events`. Con tramos seguidos, cada uno
    /// sale una sola vez, y el que tiene probabilidad, solo en las vueltas que le toca.
    fn each(&self, from: f64, to: f64, mut visit: impl FnMut(f64, usize)) {
        let count = if self.stride > 0 { self.events.len() / self.stride } else { 0 };
        if count == 0 || self.length <= 0.0 {
            return;
        }
        let mut base = self.offset + ((from - self.offset) / self.length).floor() * self.length;
        while base < to {
            let (mut low, mut high) = (0, count);
            while low < high {
                let middle = (low + high) / 2;
                if base + self.events[middle * self.stride] >= from { high = middle } else { low = middle + 1 }
            }
            for i in low..count {
                let e = &self.events[i * self.stride..][..self.stride];
                let step = base + e[0];
                if step >= to {
                    return;
                }
                if let Some(seed) = self.seed
                    && e[CHANCE] < 1.0 && roll(seed, round((base - self.offset) / self.length), e[0], e[2]) >= e[CHANCE] {
                    continue;
                }
                visit(step, i * self.stride);
            }
            base += self.length;
        }
    }
}

/// Desde `time`, el compás está en `step` y avanza a este ritmo.
#[derive(Clone, Copy, Debug)]
pub struct Segment {
    pub time: f64,
    pub step: f64,
    pub step_seconds: f64,
}

/// Algo que empieza: en qué frame, lo que dura ahí un paso y su lugar en los eventos.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit {
    pub frame: f64,
    pub step_seconds: f64,
    pub at: usize,
}

/// Cada evento se calcula desde el inicio del tramo, sin acumular error.
pub struct Sequencer {
    pub sequence: Sequence,
    rate: f64,
    late: f64,
    segments: VecDeque<Segment>,
    /// Hasta aquí, en pasos, ya se ha tocado todo.
    done: f64,
}

/// Primer paso cuyo frame, ya redondeado, no es anterior a este.
fn step_at(s: &Segment, frame: f64, rate: f64) -> f64 {
    s.step + ((frame - 0.5) / rate - s.time) / s.step_seconds
}

impl Sequencer {
    pub fn new(rate: f64) -> Self {
        Sequencer { sequence: Sequence::default(), rate, late: LATE, segments: VecDeque::with_capacity(8), done: 0.0 }
    }
    /// Lo que llega tarde se pone igual.
    pub fn patient(rate: f64) -> Self {
        Sequencer { late: f64::INFINITY, ..Self::new(rate) }
    }

    pub fn playing(&self) -> bool {
        !self.segments.is_empty()
    }
    /// Paso del transporte hasta el que se ha tocado.
    pub fn position(&self) -> f64 {
        self.done
    }

    pub fn add(&mut self, segment: Segment) {
        if self.segments.is_empty() {
            self.done = segment.step;
        }
        self.segments.push_back(segment);
    }

    pub fn stop(&mut self) {
        self.segments.clear();
    }

    /// Añade a `hits` lo que empieza en el bloque.
    pub fn process(&mut self, frame: f64, frames: usize, hits: &mut Vec<Hit>) {
        let end = frame + frames as f64;
        while let Some(&s) = self.segments.front() {
            let limit = self.segments.get(1).map_or(end, |next| end.min(round(next.time * self.rate)));
            let to = step_at(&s, limit, self.rate);
            let from = self.done.max(step_at(&s, frame - self.late * self.rate, self.rate));
            if to > from {
                self.sequence.each(from, to, |step, at| {
                    let exact = round((s.time + (step - s.step) * s.step_seconds) * self.rate);
                    hits.push(Hit { frame: exact.max(frame), step_seconds: s.step_seconds, at });
                });
                self.done = to;
            }
            if limit == end {
                return;
            }
            self.segments.pop_front();
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    const SR: f64 = 48000.0;

    /// Notas de esa duración en esos pasos.
    fn sequence(length: f64, starts: &[f64]) -> Sequence {
        let mut starts = starts.to_vec();
        starts.sort_by(f64::total_cmp);
        Sequence { events: starts.iter().flat_map(|s| [*s, 0.0, 60.0, 1.0, 0.0, 1.0, 0.0, 0.0]).collect(), stride: NOTE, length, offset: 0.0, seed: Some(0.0) }
    }
    fn player(sequence: Sequence, segments: &[(f64, f64, f64)]) -> Sequencer {
        let mut s = Sequencer::new(SR);
        s.sequence = sequence;
        segments.iter().for_each(|&(time, step, step_seconds)| s.add(Segment { time, step, step_seconds }));
        s
    }
    fn run(s: &mut Sequencer, from: usize, to: usize) -> Vec<f64> {
        let mut hits = Vec::new();
        (from..to).step_by(128).for_each(|f| s.process(f as f64, 128, &mut hits));
        hits.iter().map(|h| h.frame).collect()
    }
    fn all() -> Sequence {
        sequence(16.0, &(0..16).map(f64::from).collect::<Vec<_>>())
    }

    #[test]
    fn dispara_en_su_frame_exacto_y_repite_la_vuelta() {
        let mut s = player(sequence(16.0, &[0.0, 4.0, 8.0, 12.0]), &[(0.1, 0.0, 0.01)]);
        assert_eq!(run(&mut s, 0, 14336), [0.0, 4.0, 8.0, 12.0, 16.0].map(|k| 4800.0 + k * 480.0));
        // Una más larga suena entera antes de repetirse, y el desplazamiento mueve dónde empieza.
        assert_eq!(run(&mut player(sequence(32.0, &[20.0, 0.0]), &[(0.0, 0.0, 0.01)]), 0, 480 * 54), [0.0, 20.0, 32.0, 52.0].map(|k| k * 480.0));
        let twice = Sequence { offset: 4.0, ..sequence(16.0, &[0.0, 0.0]) };
        assert_eq!(run(&mut player(twice, &[(0.0, 0.0, 0.01)]), 0, 480 * 24), [4.0, 4.0, 20.0, 20.0].map(|k| k * 480.0));
    }

    #[test]
    fn con_un_tempo_que_no_cae_en_frames_enteros_no_se_acumula_error() {
        let step_seconds = 60.0 / 133.0 / 4.0;
        let hits = run(&mut player(all(), &[(0.0, 0.0, step_seconds)]), 0, 48000 * 60);
        assert_eq!(hits.len(), 532);
        assert!(hits.iter().enumerate().all(|(k, f)| *f == round(k as f64 * step_seconds * SR)));
    }

    #[test]
    fn un_cambio_de_tempo_no_repite_ni_pierde_pasos() {
        let mut s = player(all(), &[(0.0, 0.0, 0.1), (0.25, 2.5, 0.2), (0.35, 3.0, 0.05)]);
        assert_eq!(run(&mut s, 0, 23040), [0.0, 0.1, 0.2, 0.35, 0.4, 0.45].map(|t| t * SR));
    }

    #[test]
    fn parar_lo_detiene_y_lo_muy_atrasado_no_se_amontona() {
        let mut s = player(all(), &[(0.0, 0.0, 0.1)]);
        assert_eq!(run(&mut s, 48000, 48000 + 1280), [48000.0]);
        s.stop();
        assert!(run(&mut s, 49280, 96000).is_empty());
        // El que tiene paciencia los da todos, en cuanto puede.
        let mut s = Sequencer::patient(SR);
        s.sequence = all();
        s.add(Segment { time: 0.0, step: 0.0, step_seconds: 0.1 });
        assert_eq!(run(&mut s, 48000, 48128).len(), 11);
    }

    #[test]
    fn cada_uno_sale_en_un_solo_tramo_tambien_al_cruzar_la_vuelta() {
        let s = sequence(16.0, &[0.0, 5.1, 15.95]);
        let mut seen = Vec::new();
        let (mut from, mut to) = (3.0, 3.0);
        while to < 40.0 {
            s.each(from, to, |step, _| seen.push((step * 100.0).round() / 100.0));
            from = to;
            to += 0.37;
        }
        assert_eq!(seen, [5.1, 15.95, 16.0, 21.1, 31.95, 32.0, 37.1]);
    }

    #[test]
    fn con_probabilidad_suena_unas_vueltas_si_y_otras_no_siempre_las_mismas() {
        let heard = |chance: f64, seed: f64, step: f64| {
            let s = Sequence { events: vec![0.5, 0.0, 60.0, 1.0, 0.0, chance, 0.0, 0.0], stride: NOTE, length: 1.0, offset: 0.0, seed: Some(seed) };
            let mut out = Vec::new();
            let mut from = 0.0;
            while from < 400.0 {
                s.each(from, (from + step).min(400.0), |at, _| out.push(at));
                from += step;
            }
            out
        };
        assert_eq!((heard(1.0, 0.0, 400.0).len(), heard(0.0, 0.0, 400.0).len()), (400, 0));
        let half = heard(0.5, 7.0, 400.0);
        assert!((160..240).contains(&half.len()) && heard(0.25, 7.0, 400.0).len() < half.len());
        assert_eq!(heard(0.5, 7.0, 0.37), half);
        assert_ne!(heard(0.5, 8.0, 400.0), half);
        // Lo mismo que da la página: si no, lo que se ve no sería lo que suena. Los números, de `roll` en TypeScript.
        assert_eq!([roll(7.0, 3.0, 0.5, 60.0), roll(-1.0, 250.0, 15.95, 67.5)], SAME);
    }
    /// `roll(7, 3, 0.5, 60)` y `roll(-1, 250, 15.95, 67.5)`: ver `step-sequencer.test.ts`.
    const SAME: [f64; 2] = [0.9267567913047969, 0.44684547442011535];
}
