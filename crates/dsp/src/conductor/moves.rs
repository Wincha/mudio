//! Los mandos que se mueven solos: los grabados, que van por pasos, y los que siguen a un modulador del mixer. Ninguno toca
//! nada: dicen qué órdenes hay que dar (`OPS` de `automation.ts`), y las da quien los lleva.

use std::collections::BTreeMap;

use super::sequencer::{Hit, Segment, Sequence, Sequencer};

/// Números por evento: paso, qué, y sus tres datos.
pub const MOVE: usize = 5;

pub const GAINS: usize = 0;
pub const BEND: usize = 1;
pub const SYNTH: usize = 2;
pub const MUTE: usize = 3;
pub const TRACK_LEFT: usize = 4;
pub const TRACK_RIGHT: usize = 5;
pub const EFFECT: usize = 6;
pub const WET: usize = 7;
pub const SHAPE: usize = 8;
pub const VOLUME: usize = 9;

/// Qué, y sus tres datos.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Order {
    pub op: usize,
    pub a: f64,
    pub b: f64,
    pub c: f64,
}

/// Toca los eventos de los mandos, y sabe cómo está cada uno ahora.
pub struct Automation {
    sequencer: Sequencer,
    /// De cada mando, el sitio de su último valor en los eventos, en el orden en que aparecieron: los dos lados de una pista
    /// son dos órdenes, y van seguidas.
    now: Vec<usize>,
    known: BTreeMap<(usize, u64, u64), usize>,
    hits: Vec<Hit>,
}

impl Automation {
    pub fn new(rate: f64) -> Self {
        // Uno que llegue tarde hay que ponerlo igual: de él depende cómo suena todo lo que viene detrás.
        Automation { sequencer: Sequencer::patient(rate), now: Vec::new(), known: BTreeMap::new(), hits: Vec::with_capacity(32) }
    }

    fn forget(&mut self) {
        self.now.clear();
        self.known.clear();
    }

    /// Los eventos nuevos. Si está sonando, se pone lo que toque ahora.
    pub fn set(&mut self, sequence: Sequence, out: &mut Vec<Order>) {
        self.forget();
        self.sequencer.sequence = sequence;
        if self.sequencer.playing() {
            self.chase(out);
        }
    }

    /// Al parar lo olvida todo: quien lo use tiene que poner los valores de siempre.
    pub fn follow(&mut self, segment: Option<Segment>, out: &mut Vec<Order>) {
        let Some(segment) = segment else {
            self.sequencer.stop();
            return self.forget();
        };
        let first = !self.sequencer.playing();
        self.sequencer.add(segment);
        if first {
            self.chase(out);
        }
    }

    pub fn process(&mut self, frame: f64, frames: usize, out: &mut Vec<Order>) {
        self.hits.clear();
        self.sequencer.process(frame, frames, &mut self.hits);
        for i in 0..self.hits.len() {
            let at = self.hits[i].at;
            self.learn(at);
            out.push(self.order(at));
        }
    }

    /// Vuelve a poner lo que está sonando, por encima de lo que haya mandado la interfaz.
    pub fn again(&self, out: &mut Vec<Order>) {
        out.extend(self.now.iter().map(|&at| self.order(at)));
    }

    fn chase(&mut self, out: &mut Vec<Order>) {
        let Sequence { length, offset, .. } = self.sequencer.sequence;
        let from = self.sequencer.position() - offset;
        let index = from - (from / length).floor() * length;
        let mut at = 0;
        while self.sequencer.sequence.events.get(at).is_some_and(|step| *step < index) {
            self.learn(at);
            at += MOVE;
        }
        self.again(out);
    }

    fn order(&self, at: usize) -> Order {
        let e = &self.sequencer.sequence.events[at..at + MOVE];
        Order { op: e[1] as usize, a: e[2], b: e[3], c: e[4] }
    }

    /// Ese es ahora el valor de su mando.
    fn learn(&mut self, at: usize) {
        let Order { op, a, b, .. } = self.order(at);
        // Cuáles de sus datos dicen de qué mando es, y no cuánto vale.
        let a = if matches!(op, GAINS | BEND | MUTE | VOLUME) { 0.0 } else { a };
        let key = (op, a.to_bits(), if op == EFFECT { b.to_bits() } else { 0 });
        let place = *self.known.entry(key).or_insert_with(|| {
            self.now.push(at);
            self.now.len() - 1
        });
        self.now[place] = at;
    }
}

/// Partes del recorrido de cada mando en su tabla. Entre dos se va en línea recta. Como `PARTS` en `followers.ts`.
const PARTS: usize = 64;

/// Un mando que sigue a un modulador: de qué ranura lee y, para cada parte, las órdenes, seguidas.
pub struct Follow {
    pub place: usize,
    pub orders: usize,
    pub table: Vec<f64>,
    pub last: f64,
}

/// Lee los que vienen seguidos: cada uno, su ranura, cuántas órdenes, y su tabla.
pub fn read_follows(mut x: &[f64]) -> Vec<Follow> {
    let mut all = Vec::new();
    while let [place, orders, rest @ ..] = x {
        let orders = *orders as usize;
        let size = (PARTS + 1) * orders * 4;
        if rest.len() < size {
            break;
        }
        all.push(Follow { place: *place as usize, orders, table: rest[..size].to_vec(), last: f64::NAN });
        x = &rest[size..];
    }
    all
}

/// Con lo último que dio cada modulador (NaN, nada). `again`: también los que no hayan cambiado, porque alguien ha podido tocar
/// esos mandos.
pub fn run_follows(all: &mut [Follow], values: &[f64], again: bool, out: &mut Vec<Order>) {
    for f in all {
        let value = values.get(f.place).copied().unwrap_or(f64::NAN);
        if value.is_nan() || (!again && (value - f.last).abs() < 1e-4) {
            continue;
        }
        f.last = value;
        let at = ((value * PARTS as f64).floor() as usize).min(PARTS - 1);
        let share = value * PARTS as f64 - at as f64;
        for o in 0..f.orders {
            let (a, b) = (&f.table[(at * f.orders + o) * 4..], &f.table[((at + 1) * f.orders + o) * 4..]);
            let mix = |n: usize| a[n] + (b[n] - a[n]) * share;
            out.push(Order { op: a[0] as usize, a: mix(1), b: mix(2), c: mix(3) });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn volume(points: &[(f64, f64)]) -> Sequence {
        Sequence { events: points.iter().flat_map(|&(step, v)| [step, GAINS as f64, v, v, 0.0]).collect(), stride: MOVE, length: 16.0, offset: 0.0, seed: None }
    }
    const fn gains(v: f64) -> Order {
        Order { op: GAINS, a: v, b: v, c: 0.0 }
    }

    #[test]
    fn pone_lo_que_toca_donde_se_empieza_y_despues_cada_uno_a_su_hora() {
        let mut a = Automation::new(1000.0);
        let mut seen = Vec::new();
        a.set(volume(&[(0.0, 1.0), (8.0, 0.25), (12.0, 0.0)]), &mut seen);
        assert!(seen.is_empty());
        a.follow(Some(Segment { time: 0.0, step: 10.0, step_seconds: 0.1 }), &mut seen);
        assert_eq!(std::mem::take(&mut seen), [gains(0.25)]);
        a.process(0.0, 199, &mut seen);
        assert!(seen.is_empty());
        a.process(199.0, 10, &mut seen);
        assert_eq!(std::mem::take(&mut seen), [gains(0.0)]);
        // Lo que manda la interfaz no puede pisarlo.
        a.again(&mut seen);
        assert_eq!(std::mem::take(&mut seen), [gains(0.0)]);
        a.process(209.0, 400, &mut seen);
        assert_eq!(std::mem::take(&mut seen), [gains(1.0)]);
        // Cambiarlo en marcha pone el valor de ahora.
        a.set(volume(&[(0.0, 0.7), (10.0, 0.1)]), &mut seen);
        assert_eq!(std::mem::take(&mut seen), [gains(0.7)]);
        a.follow(None, &mut seen);
        a.again(&mut seen);
        a.process(700.0, 1000, &mut seen);
        assert!(seen.is_empty());
    }

    #[test]
    fn distingue_un_mando_de_otro_y_conserva_su_orden() {
        let mut a = Automation::new(1000.0);
        let mut seen = Vec::new();
        let left = |track: f64, v: f64| [0.0, TRACK_LEFT as f64, track, v, 0.0];
        let right = |track: f64, v: f64| [0.0, TRACK_RIGHT as f64, track, v, 0.0];
        let param = |step: f64, param: f64, v: f64| [step, EFFECT as f64, 12.0, param, v];
        let events = [left(1.0, 0.1), right(1.0, 0.2), left(2.0, 0.3), right(2.0, 0.4), param(1.0, 0.0, 5.0), param(1.0, 1.0, 6.0), param(2.0, 0.0, 7.0)].concat();
        a.set(Sequence { events, stride: MOVE, length: 16.0, offset: 0.0, seed: None }, &mut seen);
        a.follow(Some(Segment { time: 0.0, step: 4.0, step_seconds: 0.1 }), &mut seen);
        let brief: Vec<(usize, f64, f64, f64)> = seen.iter().map(|o| (o.op, o.a, o.b, o.c)).collect();
        assert_eq!(brief, [(TRACK_LEFT, 1.0, 0.1, 0.0), (TRACK_RIGHT, 1.0, 0.2, 0.0), (TRACK_LEFT, 2.0, 0.3, 0.0), (TRACK_RIGHT, 2.0, 0.4, 0.0),
            (EFFECT, 12.0, 0.0, 7.0), (EFFECT, 12.0, 1.0, 6.0)]);
    }

    #[test]
    fn un_mando_sigue_a_su_modulador_y_solo_si_cambia_o_se_le_pide() {
        // De 0 a 64: el valor de cada parte es su número.
        let table: Vec<f64> = (0..=PARTS).flat_map(|i| [SYNTH as f64, 3.0, i as f64, 0.0]).collect();
        let mut all = read_follows(&[&[10.0, 1.0], &table[..], &[11.0, 1.0], &table[..]].concat());
        assert_eq!(all.len(), 2);
        let mut values = vec![f64::NAN; 20];
        let mut seen = Vec::new();
        run_follows(&mut all, &values, true, &mut seen);
        assert!(seen.is_empty());
        values[10] = 0.5078125;
        run_follows(&mut all, &values, false, &mut seen);
        assert_eq!(std::mem::take(&mut seen), [Order { op: SYNTH, a: 3.0, b: 32.5, c: 0.0 }]);
        run_follows(&mut all, &values, false, &mut seen);
        assert!(seen.is_empty());
        run_follows(&mut all, &values, true, &mut seen);
        values[10] = 1.0;
        run_follows(&mut all, &values, false, &mut seen);
        assert_eq!(seen.iter().map(|o| o.b).collect::<Vec<_>>(), [32.5, 64.0]);
        // Una tabla cortada no se lee a medias.
        assert!(read_follows(&[10.0, 1.0, 0.0, 0.0]).is_empty());
    }
}
