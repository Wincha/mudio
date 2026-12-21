//! Analizador: deja pasar todo tal cual y guarda lo último que ha pasado, para que su ventana pinte el espectro,
//! la onda o el estéreo de la pista en ese punto de la cadena.

use super::Effect;

/// Lo que se guarda de cada lado: lo que necesita la ventana para su FFT.
pub const SCOPE: usize = 2048;

pub struct Analyzer {
    ring: [Vec<f32>; 2],
    /// Dónde va la siguiente muestra.
    at: usize,
    /// Lo que ha entrado desde la última vez que se leyó.
    fresh: usize,
}

impl Analyzer {
    pub fn new() -> Self {
        Analyzer { ring: [vec![0.0; SCOPE], vec![0.0; SCOPE]], at: 0, fresh: 0 }
    }
}

impl Effect for Analyzer {
    /// Sus parámetros son de la ventana.
    fn set(&mut self, _param: usize, _value: f64) {}

    fn scope(&mut self, out: &mut [f32]) -> bool {
        // Si no ha pasado nada desde la última vez (la pista descansa), es silencio.
        if self.fresh == 0 {
            for side in &mut self.ring {
                side.fill(0.0);
            }
        }
        self.fresh = 0;
        for (side, out) in self.ring.iter().zip(out.chunks_mut(SCOPE)) {
            let (old, new) = side.split_at(self.at);
            out[..new.len()].copy_from_slice(new);
            out[new.len()..].copy_from_slice(old);
        }
        true
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for (side, input) in self.ring.iter_mut().zip([&*l, &*r]) {
            let mut at = self.at;
            for x in input {
                side[at] = *x;
                at = (at + 1) % SCOPE;
            }
        }
        self.at = (self.at + l.len()) % SCOPE;
        self.fresh += l.len();
    }

    fn reset(&mut self) {
        for side in &mut self.ring {
            side.fill(0.0);
        }
        self.at = 0;
        self.fresh = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_lets_everything_through_and_keeps_the_last_samples_in_order() {
        let mut a = Analyzer::new();
        let input = |i: usize, sign: f32| sign * i as f32;
        let mut l: Vec<f32> = (0..5000).map(|i| input(i, 1.0)).collect();
        let mut r: Vec<f32> = (0..5000).map(|i| input(i, -1.0)).collect();
        let (before_l, before_r) = (l.clone(), r.clone());
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            a.process(l, r);
        }
        assert_eq!((l, r), (before_l, before_r));
        let mut out = vec![9.0; 2 * SCOPE];
        assert!(a.scope(&mut out));
        let first = 5000 - SCOPE;
        assert!((0..SCOPE).all(|i| out[i] == input(first + i, 1.0) && out[SCOPE + i] == input(first + i, -1.0)));
    }

    #[test]
    fn with_nothing_new_since_the_last_read_it_is_silence() {
        let mut a = Analyzer::new();
        a.process(&mut [0.5; 128], &mut [0.5; 128]);
        let mut out = vec![9.0; 2 * SCOPE];
        a.scope(&mut out);
        assert_eq!(out[2 * SCOPE - 1], 0.5);
        a.scope(&mut out);
        assert!(out.iter().all(|x| *x == 0.0));
    }
}
