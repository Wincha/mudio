/// Un retraso fijo de los dos lados, para que lo que va por un camino espere a lo que va por otro más lento.
#[derive(Default)]
pub struct Line {
    sides: [Vec<f32>; 2],
    at: usize,
    frames: usize,
    /// Muestras que faltan para que salga lo último que ha entrado.
    pending: usize,
}

impl Line {
    /// Cuánto retrasa. Si cambia, lo que hubiera dentro se pierde. A cero no ocupa ni gasta nada.
    pub fn set(&mut self, frames: usize) {
        if frames != self.frames {
            *self = Line { sides: [vec![0.0; frames], vec![0.0; frames]], at: 0, frames, pending: 0 };
        }
    }

    pub fn frames(&self) -> usize {
        self.frames
    }

    /// Todavía tiene algo que soltar, aunque ya no entre nada.
    pub fn waits(&self) -> bool {
        self.pending > 0
    }

    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        if self.frames == 0 {
            return;
        }
        let sounds = l.iter().chain(r.iter()).any(|x| *x != 0.0);
        if sounds {
            self.pending = self.frames + l.len();
        } else if self.pending == 0 {
            return;
        }
        let frames = l.len();
        for (l, r) in l.iter_mut().zip(r) {
            std::mem::swap(l, &mut self.sides[0][self.at]);
            std::mem::swap(r, &mut self.sides[1][self.at]);
            self.at = if self.at + 1 == self.frames { 0 } else { self.at + 1 };
        }
        self.pending = self.pending.saturating_sub(frames);
        if self.pending == 0 {
            self.sides.iter_mut().for_each(|x| x.fill(0.0));
        }
    }

    pub fn reset(&mut self) {
        self.sides.iter_mut().for_each(|x| x.fill(0.0));
        self.pending = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn todo_sale_igual_y_mas_tarde_y_luego_descansa() {
        let mut line = Line::default();
        line.set(200);
        let mut l: Vec<f32> = (0..1024).map(|i| if i < 300 { i as f32 + 1.0 } else { 0.0 }).collect();
        let mut r: Vec<f32> = l.iter().map(|x| -x).collect();
        let mut waits = Vec::new();
        for (l, r) in l.chunks_mut(128).zip(r.chunks_mut(128)) {
            line.process(l, r);
            waits.push(line.waits());
        }
        assert!((0..1024).all(|i| l[i] == if (200..500).contains(&i) { (i - 199) as f32 } else { 0.0 } && r[i] == -l[i]));
        assert!(waits[2] && !waits[7]);
        line.set(0);
        let (mut l, mut r) = ([1.0; 4], [2.0; 4]);
        line.process(&mut l, &mut r);
        assert_eq!((l, r), ([1.0; 4], [2.0; 4]));
    }
}
