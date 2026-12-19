//! Mezclador: suma los canales en pistas, y las pistas en la salida general (la 0).

use crate::fx::Slot;
use crate::sampler::{GAIN_SMOOTH, apply_gain};

/// La general y 125 pistas.
pub const TRACKS: usize = 126;
/// Efectos de cada pista.
pub const SLOTS: usize = 10;
/// Segundos de silencio tras los que los efectos se paran. Más que el delay más largo.
const REST: f64 = 5.0;
const SILENCE: f32 = 1e-6;

struct Track {
    gains: [f32; 2],
    targets: [f32; 2],
    /// Lo más alto que ha llegado a cada lado, ya con su volumen, desde la última lectura.
    peaks: [f32; 2],
    sounding: bool,
    slots: [Option<Slot>; SLOTS],
    /// Muestras seguidas sin que entre ni salga nada.
    quiet: usize,
    /// Ya ha pasado por `add` en este bloque.
    added: bool,
}

pub struct Mixer {
    tracks: Vec<Track>,
    sum: [Vec<f32>; 2],
    /// Para las colas de las pistas en las que ya no entra nada.
    tail: [Vec<f32>; 2],
    scratch: [Vec<f32>; 2],
    rate: f64,
    gain_step: f32,
}

impl Mixer {
    pub fn new(out_rate: f64, max_block: usize) -> Self {
        let buffers = || [vec![0.0; max_block], vec![0.0; max_block]];
        let track = || Track {
            gains: [1.0; 2], targets: [1.0; 2], peaks: [0.0; 2], sounding: false,
            slots: Default::default(), quiet: usize::MAX, added: false,
        };
        Mixer {
            tracks: (0..TRACKS).map(|_| track()).collect(),
            sum: buffers(), tail: buffers(), scratch: buffers(),
            rate: out_rate,
            gain_step: (1.0 - (-1.0 / (GAIN_SMOOTH * out_rate)).exp()) as f32,
        }
    }

    /// Volumen de cada lado. Si la pista está sonando llega poco a poco, para que no se oigan saltos.
    pub fn set_gains(&mut self, track: usize, left: f32, right: f32) {
        let t = &mut self.tracks[track];
        t.targets = [left, right];
        if !t.sounding {
            t.gains = t.targets;
        }
    }

    /// Pone un efecto en una ranura, o la vacía si es 0. Si ya está ese, lo deja como está.
    pub fn set_effect(&mut self, track: usize, slot: usize, kind: usize) {
        let s = &mut self.tracks[track].slots[slot];
        if s.as_ref().map_or(0, |s| s.kind) != kind {
            *s = Slot::new(kind, self.rate);
        }
    }

    pub fn set_effect_param(&mut self, track: usize, slot: usize, param: usize, value: f64) {
        if let Some(s) = &mut self.tracks[track].slots[slot] {
            s.set(param, value);
        }
    }

    /// Cuánto del efecto se oye. Con 0 no se calcula.
    pub fn set_effect_wet(&mut self, track: usize, slot: usize, wet: f32) {
        let t = &mut self.tracks[track];
        if let Some(s) = &mut t.slots[slot] {
            s.set_wet(wet, !t.sounding);
        }
    }

    pub fn swap_effects(&mut self, track: usize, a: usize, b: usize) {
        self.tracks[track].slots.swap(a, b);
    }

    /// Suma a la salida lo que entra en una pista. Lo que entra en la 0 va directo, sin más volumen que el general.
    pub fn add(&mut self, track: usize, l: &mut [f32], r: &mut [f32]) {
        if track > 0 {
            let t = &mut self.tracks[track];
            t.added = true;
            if !t.apply(l, r, &mut self.scratch, self.gain_step, self.rate) {
                return;
            }
        }
        mix(&mut self.sum, l, r);
    }

    /// Deja en `l` y `r` la suma del bloque con el volumen general, y queda lista para el siguiente.
    pub fn finish(&mut self, l: &mut [f32], r: &mut [f32]) {
        let frames = l.len();
        for t in &mut self.tracks[1..] {
            if std::mem::take(&mut t.added) || t.slots.iter().all(Option::is_none) {
                continue;
            }
            // Aunque ya no entre nada, la reverb o el delay pueden seguir sonando.
            let [l, r] = &mut self.tail;
            let (l, r) = (&mut l[..frames], &mut r[..frames]);
            l.fill(0.0);
            r.fill(0.0);
            if t.apply(l, r, &mut self.scratch, self.gain_step, self.rate) {
                mix(&mut self.sum, l, r);
            }
        }
        for (sum, out) in self.sum.iter_mut().zip([&mut *l, &mut *r]) {
            let sum = &mut sum[..frames];
            out.copy_from_slice(sum);
            sum.fill(0.0);
        }
        self.tracks[0].apply(l, r, &mut self.scratch, self.gain_step, self.rate);
    }

    /// Pico de un lado de una pista desde la última vez que se preguntó.
    pub fn take_peak(&mut self, track: usize, channel: usize) -> f32 {
        std::mem::take(&mut self.tracks[track].peaks[channel])
    }
}

fn mix(sum: &mut [Vec<f32>; 2], l: &[f32], r: &[f32]) {
    for (sum, x) in sum.iter_mut().zip([l, r]) {
        for (s, x) in sum.iter_mut().zip(x) {
            *s += *x;
        }
    }
}

impl Track {
    /// Pasa el bloque por los efectos y por el volumen. Si no hay nada que oír, contesta `false`.
    fn apply(&mut self, l: &mut [f32], r: &mut [f32], scratch: &mut [Vec<f32>; 2], step: f32, rate: f64) -> bool {
        let above = |l: &[f32], r: &[f32], floor: f32| l.iter().chain(r).any(|x| x.abs() > floor);
        let mut sounds = above(l, r, 0.0);
        if self.slots.iter().any(Option::is_some) {
            if sounds {
                self.quiet = 0;
            }
            if self.quiet < (REST * rate) as usize {
                for slot in self.slots.iter_mut().flatten() {
                    slot.process(l, r, scratch);
                }
                self.quiet = if above(l, r, SILENCE) { 0 } else { self.quiet + l.len() };
                sounds = true;
            }
        }
        self.sounding = sounds;
        if !sounds {
            self.gains = self.targets;
            return false;
        }
        for (i, x) in [l, r].into_iter().enumerate() {
            apply_gain(x, &mut self.gains[i], self.targets[i], step);
            self.peaks[i] = x.iter().fold(self.peaks[i], |peak, x| peak.max(x.abs()));
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(mixer: &mut Mixer, inputs: &[(usize, f32, f32)]) -> [Vec<f32>; 2] {
        for &(track, l, r) in inputs {
            mixer.add(track, &mut [l; 128], &mut [r; 128]);
        }
        let mut out = [vec![9.0; 128], vec![9.0; 128]];
        let [l, r] = &mut out;
        mixer.finish(l, r);
        out
    }

    #[test]
    fn at_unity_is_a_plain_sum_and_keeps_nothing_for_the_next_block() {
        let mut m = Mixer::new(48000.0, 4096);
        assert_eq!(run(&mut m, &[(0, 0.25, 0.0), (1, 0.25, 0.5), (125, 0.125, 0.25)]), [vec![0.625; 128], vec![0.75; 128]]);
        assert_eq!(run(&mut m, &[]), [vec![0.0; 128], vec![0.0; 128]]);
    }

    #[test]
    fn each_track_has_its_own_gains_and_the_master_affects_all() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_gains(2, 0.5, 0.0);
        m.set_gains(0, 1.0, 0.5);
        assert_eq!(run(&mut m, &[(1, 0.25, 0.5), (2, 0.5, 0.5)]), [vec![0.5; 128], vec![0.25; 128]]);
    }

    #[test]
    fn changes_glide_while_sounding_and_end_exactly() {
        let mut m = Mixer::new(48000.0, 4096);
        run(&mut m, &[(1, 1.0, 1.0)]);
        m.set_gains(1, 0.0, 0.0);
        let mut last = 1.0;
        for _ in 0..400 {
            for x in &run(&mut m, &[(1, 1.0, 1.0)])[0] {
                assert!(last - x < 0.01 && *x <= last);
                last = *x;
            }
        }
        assert_eq!(last, 0.0);
    }

    #[test]
    fn peaks_are_measured_after_the_gain_and_forgotten_when_read() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_gains(3, 0.5, 1.0);
        run(&mut m, &[(3, -0.5, 0.125)]);
        assert_eq!([m.take_peak(3, 0), m.take_peak(3, 1), m.take_peak(0, 0)], [0.25, 0.125, 0.25]);
        assert_eq!([m.take_peak(3, 0), m.take_peak(4, 0)], [0.0, 0.0]);
    }

    fn with_delay(track: usize) -> Mixer {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_effect(track, 2, 3);
        for (i, v) in [0.1, 0.5, 20000.0, 0.0].into_iter().enumerate() {
            m.set_effect_param(track, 2, i, v);
        }
        m.set_effect_wet(track, 2, 0.5);
        m
    }

    /// Último bloque en el que se oye algo después de un golpe.
    fn last_heard(m: &mut Mixer, track: usize) -> usize {
        run(m, &[(track, 0.5, 0.5)]);
        (0..4000).filter(|_| run(m, &[])[0].iter().any(|x| x.abs() > 1e-4)).count()
    }

    #[test]
    fn effects_keep_sounding_after_the_input_ends_and_then_rest() {
        for track in [0, 5] {
            let mut m = with_delay(track);
            let heard = last_heard(&mut m, track);
            assert!((8..60).contains(&heard), "{heard}");
            assert!(!m.tracks[track].sounding);
            // Dormida, despierta con el siguiente sonido.
            assert_eq!(last_heard(&mut m, track), heard);
        }
    }

    #[test]
    fn effects_go_before_the_fader() {
        let mut m = Mixer::new(48000.0, 4096);
        m.set_effect(1, 0, 2);
        for (i, v) in [24.0, 1.0, 20000.0, 0.0].into_iter().enumerate() {
            m.set_effect_param(1, 0, i, v);
        }
        m.set_effect_wet(1, 0, 1.0);
        m.set_gains(1, 0.25, 0.25);
        let mut loudest = 0f32;
        for block in 0..50 {
            let mut l: Vec<f32> = (0..128).map(|i| ((block * 128 + i) as f32 * 0.05).sin() * 0.5).collect();
            let mut r = l.clone();
            m.add(1, &mut l, &mut r);
            m.finish(&mut l, &mut r);
            loudest = l.iter().fold(loudest, |m, x| m.max(x.abs()));
        }
        assert!((0.24..0.32).contains(&loudest), "{loudest}");
    }

    #[test]
    fn off_changes_nothing_and_setting_the_same_effect_again_keeps_it() {
        let mut m = with_delay(5);
        m.set_effect_wet(5, 2, 0.0);
        assert_eq!(run(&mut m, &[(5, 0.5, 0.25)]), [vec![0.5; 128], vec![0.25; 128]]);
        let mut m = with_delay(5);
        run(&mut m, &[(5, 0.5, 0.5)]);
        m.set_effect(5, 2, 3);
        m.swap_effects(5, 2, 7);
        assert!((0..200).any(|_| run(&mut m, &[])[0][0].abs() > 0.1));
        m.set_effect(5, 7, 0);
        assert_eq!(run(&mut m, &[]), [vec![0.0; 128], vec![0.0; 128]]);
    }
}
