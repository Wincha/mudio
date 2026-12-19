//! Mezclador: suma los canales en pistas, y las pistas en la salida general (la 0).

use crate::sampler::{GAIN_SMOOTH, apply_gain};

/// La general y 125 pistas.
pub const TRACKS: usize = 126;

#[derive(Clone, Copy)]
struct Track {
    gains: [f32; 2],
    targets: [f32; 2],
    /// Lo más alto que ha llegado a cada lado, ya con su volumen, desde la última lectura.
    peaks: [f32; 2],
    sounding: bool,
}

pub struct Mixer {
    tracks: [Track; TRACKS],
    sum: [Vec<f32>; 2],
    gain_step: f32,
}

impl Mixer {
    pub fn new(out_rate: f64, max_block: usize) -> Self {
        Mixer {
            tracks: [Track { gains: [1.0; 2], targets: [1.0; 2], peaks: [0.0; 2], sounding: false }; TRACKS],
            sum: [vec![0.0; max_block], vec![0.0; max_block]],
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

    /// Suma a la salida lo que entra en una pista. Lo que entra en la 0 va directo, sin más volumen que el general.
    pub fn add(&mut self, track: usize, l: &mut [f32], r: &mut [f32]) {
        if track > 0 {
            self.tracks[track].apply(l, r, self.gain_step);
        }
        for (sum, x) in self.sum.iter_mut().zip([l, r]) {
            for (s, x) in sum.iter_mut().zip(x) {
                *s += *x;
            }
        }
    }

    /// Deja en `l` y `r` la suma del bloque con el volumen general, y queda lista para el siguiente.
    pub fn finish(&mut self, l: &mut [f32], r: &mut [f32]) {
        for (sum, out) in self.sum.iter_mut().zip([&mut *l, &mut *r]) {
            let sum = &mut sum[..out.len()];
            out.copy_from_slice(sum);
            sum.fill(0.0);
        }
        self.tracks[0].apply(l, r, self.gain_step);
    }

    /// Pico de un lado de una pista desde la última vez que se preguntó.
    pub fn take_peak(&mut self, track: usize, channel: usize) -> f32 {
        std::mem::take(&mut self.tracks[track].peaks[channel])
    }
}

impl Track {
    fn apply(&mut self, l: &mut [f32], r: &mut [f32], step: f32) {
        self.sounding = l.iter().chain(r.iter()).any(|x| *x != 0.0);
        if !self.sounding {
            self.gains = self.targets;
            return;
        }
        for (i, x) in [l, r].into_iter().enumerate() {
            apply_gain(x, &mut self.gains[i], self.targets[i], step);
            self.peaks[i] = x.iter().fold(self.peaks[i], |peak, x| peak.max(x.abs()));
        }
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
}
