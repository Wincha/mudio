//! Lo que entra por un micro o una tarjeta, de su hilo al de audio. Van a su aire: se deja un poco de margen, y si uno se
//! adelanta al otro se salta lo que sobre.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::{Acquire, Relaxed, Release}};

/// Frames que caben. A 48 kHz, un tercio de segundo.
const SIZE: usize = 16384;

struct Pipe {
    /// Los dos lados de cada frame, en 64 bits.
    frames: Box<[AtomicU64]>,
    write: AtomicU32,
    read: AtomicU32,
    /// Lo que se recoge de cada vez, en frames.
    period: AtomicU32,
    rate: AtomicU32,
    /// Cuándo entró por el micro lo último que se ha recogido, en segundos: un `f64`.
    heard: AtomicU64,
    /// Ya no lo quiere nadie.
    over: AtomicBool,
}

/// Por donde sale: lo tiene el hilo de audio.
pub struct Tap {
    pipe: Arc<Pipe>,
    /// Con margen de sobra para leer.
    ready: bool,
    /// Lo que hace que entró lo que se lee, en segundos, suavizado.
    late: f64,
}
/// Por donde entra.
pub struct Source {
    pipe: Arc<Pipe>,
}

pub fn pipe() -> (Source, Tap) {
    let frames = (0..SIZE).map(|_| Default::default()).collect();
    let pipe = Arc::new(Pipe { frames, write: 0.into(), read: 0.into(), period: 0.into(), rate: 1.into(), heard: 0.into(), over: false.into() });
    (Source { pipe: pipe.clone() }, Tap { pipe, ready: false, late: 0.0 })
}

impl Source {
    pub fn begin(&self, rate: f64, period: usize) {
        self.pipe.rate.store(rate as u32, Relaxed);
        self.pipe.period.store(period as u32, Relaxed);
    }
    pub fn over(&self) -> bool {
        self.pipe.over.load(Relaxed)
    }
    /// `heard`, cuándo entró por el micro el último de ellos. Lo que no cabe se pierde: nadie está leyendo.
    pub fn push(&self, heard: f64, frames: impl Iterator<Item = [f32; 2]>) {
        let p = &*self.pipe;
        p.heard.store(heard.to_bits(), Relaxed);
        let mut write = p.write.load(Relaxed);
        let read = p.read.load(Acquire);
        for [l, r] in frames {
            if write.wrapping_sub(read) as usize >= SIZE {
                break;
            }
            p.frames[write as usize % SIZE].store(u64::from(l.to_bits()) | u64::from(r.to_bits()) << 32, Relaxed);
            write = write.wrapping_add(1);
        }
        p.write.store(write, Release);
    }
}

impl Drop for Tap {
    fn drop(&mut self) {
        self.pipe.over.store(true, Relaxed);
    }
}

impl Tap {
    fn waiting(&self) -> usize {
        self.pipe.write.load(Acquire).wrapping_sub(self.pipe.read.load(Relaxed)) as usize
    }

    /// Antes de leer `frames`, en uno o varios bloques: con margen para que lo siguiente llegue a tiempo, y no más.
    pub fn begin(&mut self, frames: usize, now: f64) {
        let margin = self.pipe.period.load(Relaxed) as usize;
        let (waiting, enough) = (self.waiting(), frames + margin);
        if !self.ready {
            self.ready = margin > 0 && waiting >= enough;
        }
        if self.ready && waiting > enough + 2 * margin.max(frames) {
            self.skip(waiting - enough);
        }
        if !self.ready {
            return;
        }
        let left = self.waiting() as f64 / f64::from(self.pipe.rate.load(Relaxed));
        let late = now - f64::from_bits(self.pipe.heard.load(Relaxed)) + left;
        self.late += (late - self.late) * if self.late == 0.0 { 1.0 } else { 0.05 };
    }

    fn skip(&self, frames: usize) {
        self.pipe.read.store(self.pipe.read.load(Relaxed).wrapping_add(frames as u32), Release);
    }

    pub fn read(&mut self, l: &mut [f32], r: &mut [f32]) {
        if !self.ready || self.waiting() < l.len() {
            // Se ha quedado sin nada: silencio, y a juntar margen otra vez.
            (self.ready, self.late) = (false, 0.0);
            l.fill(0.0);
            r.fill(0.0);
            return;
        }
        let from = self.pipe.read.load(Relaxed);
        for (i, (l, r)) in l.iter_mut().zip(r.iter_mut()).enumerate() {
            let both = self.pipe.frames[from.wrapping_add(i as u32) as usize % SIZE].load(Relaxed);
            (*l, *r) = (f32::from_bits(both as u32), f32::from_bits((both >> 32) as u32));
        }
        self.skip(l.len());
    }

    /// Lo que tarda en llegar desde que entra por el micro, en segundos.
    pub fn latency(&self) -> f64 {
        self.late
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(tap: &mut Tap, frames: usize) -> Vec<f32> {
        let (mut l, mut r) = (vec![9.0; frames], vec![9.0; frames]);
        tap.begin(frames, 0.0);
        tap.read(&mut l, &mut r);
        assert!(l.iter().zip(&r).all(|(l, r)| *l == -r));
        l
    }
    fn count(from: usize, frames: usize) -> impl Iterator<Item = [f32; 2]> {
        (from..from + frames).map(|i| [i as f32, -(i as f32)])
    }

    #[test]
    fn espera_a_tener_margen_y_despues_sale_todo_seguido() {
        let (source, mut tap) = pipe();
        source.begin(48000.0, 100);
        source.push(0.0, count(1, 150));
        assert!(read(&mut tap, 100).iter().all(|x| *x == 0.0));
        source.push(0.0, count(151, 100));
        for turn in 0..500 {
            assert_eq!(read(&mut tap, 100), count(1 + 100 * turn, 100).map(|x| x[0]).collect::<Vec<_>>());
            source.push(0.0, count(251 + 100 * turn, 100));
        }
    }

    #[test]
    fn si_entra_mas_de_lo_que_se_lee_no_se_retrasa_cada_vez_mas() {
        let (source, mut tap) = pipe();
        source.begin(48000.0, 100);
        let mut last = 0.0;
        for turn in 0..2000 {
            source.push(0.0, count(1 + 101 * turn, 101));
            last = read(&mut tap, 100)[99];
        }
        assert!(2000.0 * 101.0 - last < 600.0, "va {} por detrás", 2000.0 * 101.0 - last);
    }

    #[test]
    fn si_deja_de_entrar_queda_en_silencio_y_quien_llena_se_entera_de_que_sobra() {
        let (source, mut tap) = pipe();
        source.begin(48000.0, 100);
        source.push(0.0, count(1, 200));
        assert_eq!(read(&mut tap, 100)[0], 1.0);
        read(&mut tap, 100);
        assert!(read(&mut tap, 100).iter().all(|x| *x == 0.0));
        assert!(!source.over());
        drop(tap);
        assert!(source.over());
    }

    #[test]
    fn lo_que_tarda_se_cuenta_desde_que_entro_por_el_micro() {
        let (source, mut tap) = pipe();
        source.begin(1000.0, 10);
        // Cada diez milisegundos llegan diez frames, que entraron hace tres; se leen un milisegundo después.
        for turn in 0..100 {
            let now = 5.0 + 0.01 * f64::from(turn);
            source.push(now - 0.003, count(1, 10));
            tap.begin(10, now + 0.001);
            tap.read(&mut [0.0; 10], &mut [0.0; 10]);
        }
        // Al leer quedan veinte: el primero entró hace veinte, más tres, más uno.
        assert!((tap.latency() - 0.024).abs() < 1e-9, "{}", tap.latency());
    }
}
