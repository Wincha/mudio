//! Notas que deslizan: no suenan ellas, llevan a la suya lo que esté sonando, a lo largo de lo que duran.

/// Una voz que puede deslizarse.
pub trait Slides {
    /// Su orden, el frame en que empieza y la nota por la que va. Nada si no suena o ya se ha soltado su tecla.
    fn held(&self) -> Option<(u64, f64, f64)>;
    /// La sube esos semitonos.
    fn shift(&mut self, semitones: f64);
}

pub struct Slide {
    pub when: f64,
    pub frames: f64,
    /// La nota a la que va.
    pub to: f64,
    /// Las voces hasta ese orden, y cuánto sube cada una. Se sabe al empezar.
    moves: Option<(u64, f64)>,
    done: f64,
}

impl Slide {
    /// Tiempos en frames.
    pub fn new(when: f64, frames: f64, to: f64) -> Self {
        Slide { when, frames: frames.max(1.0), to, moves: None, done: 0.0 }
    }

    pub fn over(&self) -> bool {
        self.done >= 1.0
    }

    /// Lleva las voces a donde les toca en el frame `now`. Todas suben lo mismo que la última que entró: un acorde sigue
    /// siendo el mismo acorde.
    pub fn advance<V: Slides>(&mut self, voices: &mut [V], now: f64) {
        if now <= self.when || self.over() {
            return;
        }
        let when = self.when;
        let (limit, by) = *self.moves.get_or_insert_with(|| {
            let last = voices.iter().filter_map(V::held).filter(|(_, start, _)| *start <= when).max_by_key(|(order, ..)| *order);
            last.map_or((0, 0.0), |(order, _, note)| (order, self.to - note))
        });
        let done = ((now - when) / self.frames).min(1.0);
        let step = by * (done - self.done);
        self.done = done;
        if step != 0.0 {
            for v in voices.iter_mut().filter(|v| v.held().is_some_and(|(order, ..)| order <= limit)) {
                v.shift(step);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Voice(u64, f64, f64, bool);
    impl Slides for Voice {
        fn held(&self) -> Option<(u64, f64, f64)> {
            self.3.then_some((self.0, self.1, self.2))
        }
        fn shift(&mut self, semitones: f64) {
            self.2 += semitones;
        }
    }

    #[test]
    fn the_whole_chord_moves_what_the_last_note_needs() {
        let mut voices = [Voice(1, 0.0, 60.0, true), Voice(2, 0.0, 64.0, true), Voice(0, 0.0, 50.0, false)];
        let mut s = Slide::new(100.0, 100.0, 67.0);
        s.advance(&mut voices, 100.0);
        assert_eq!(voices[1].2, 64.0);
        s.advance(&mut voices, 150.0);
        assert!((voices[0].2 - 61.5).abs() < 1e-9 && (voices[1].2 - 65.5).abs() < 1e-9);
        s.advance(&mut voices, 400.0);
        assert!((voices[0].2 - 63.0).abs() < 1e-9 && (voices[1].2 - 67.0).abs() < 1e-9);
        // La que ya no se pulsa se queda donde estaba.
        assert_eq!(voices[2].2, 50.0);
        assert!(s.over());
    }

    #[test]
    fn what_enters_later_does_not_move() {
        let mut voices = [Voice(1, 0.0, 60.0, true), Voice(2, 150.0, 60.0, true)];
        let mut s = Slide::new(100.0, 100.0, 72.0);
        s.advance(&mut voices, 200.0);
        assert_eq!((voices[0].2, voices[1].2), (72.0, 60.0));
        // Sin nada que mover, se acaba igual.
        let mut s = Slide::new(0.0, 10.0, 72.0);
        s.advance::<Voice>(&mut [], 20.0);
        assert!(s.over());
    }
}
