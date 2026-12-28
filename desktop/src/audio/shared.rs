//! La memoria que comparten la página y el hilo de audio, para no esperarse nunca: dos anillos de números (lo que manda la página
//! y lo que cuenta el motor), el reloj y lo último que ha sonado. Lo lee y lo escribe también `native-memory.ts`: los sitios
//! tienen que ser los mismos.

use std::sync::atomic::{AtomicU32, Ordering::{Acquire, Relaxed, Release, SeqCst}, fence};

/// Los contadores, en huecos de 4 bytes: por dónde va quien escribe y quien lee en cada anillo, si la página espera un aviso, la
/// vuelta del reloj y los frames que lleva la onda.
const IN_WRITE: usize = 0;
const IN_READ: usize = 1;
const OUT_WRITE: usize = 2;
const OUT_READ: usize = 3;
const WAITING: usize = 4;
const TICKS: usize = 5;
const WAVE_AT: usize = 6;
/// El reloj, en huecos de 8.
const CLOCK: usize = 8;
const CLOCK_SIZE: usize = 6;
/// La onda: los dos lados de lo último que ha sonado, en huecos de 4.
const WAVE: usize = 64;
pub const WAVE_FRAMES: usize = 8192;
/// Los anillos, en huecos de 8.
const IN: usize = 8256;
const IN_WORDS: usize = 1 << 20;
const OUT: usize = IN + IN_WORDS;
const OUT_WORDS: usize = 1 << 18;

pub const BYTES: usize = 8 * (OUT + OUT_WORDS);

/// Por dónde va el audio. Las horas, en segundos del reloj del sistema.
#[derive(Clone, Copy, Default)]
pub struct Clock {
    /// Lo que ya se ha calculado, en frames.
    pub made: f64,
    /// Un frame que se estaba oyendo, y cuándo.
    pub heard: f64,
    pub heard_at: f64,
    /// Cuándo se escribió esto.
    pub now: f64,
    /// Lo que se pide de cada vez, en frames.
    pub period: f64,
    /// Lo que tarda en llegar lo que entra, en segundos.
    pub input: f64,
}

#[derive(Clone, Copy)]
pub struct Shared(*mut u8);
// SAFETY: cada parte tiene un solo escritor, y los contadores son atómicos.
unsafe impl Send for Shared {}
unsafe impl Sync for Shared {}

impl Shared {
    /// # Safety
    /// `at`, a `BYTES` bytes alineados a 8 que duren más que esto.
    pub unsafe fn new(at: *mut u8) -> Self {
        Shared(at)
    }

    /// Todo vacío, para empezar. Solo sin nadie más usándola.
    pub fn clear(&self) {
        // SAFETY: es todo nuestro.
        unsafe { self.0.write_bytes(0, 8 * IN) };
    }

    fn counter(&self, i: usize) -> &AtomicU32 {
        // SAFETY: dentro de la memoria, alineado, y siempre se usa como atómico.
        unsafe { AtomicU32::from_ptr(self.0.cast::<u32>().add(i)) }
    }

    /// Lo que manda la página.
    pub fn inbox(&self) -> Ring<'_> {
        // SAFETY: dentro de la memoria.
        Ring { words: unsafe { self.0.cast::<f64>().add(IN) }, size: IN_WORDS as u32, write: self.counter(IN_WRITE), read: self.counter(IN_READ) }
    }

    /// Lo que se le cuenta.
    pub fn outbox(&self) -> Ring<'_> {
        // SAFETY: igual.
        Ring { words: unsafe { self.0.cast::<f64>().add(OUT) }, size: OUT_WORDS as u32, write: self.counter(OUT_WRITE), read: self.counter(OUT_READ) }
    }

    /// Si la página espera que se la avise. Solo dice que sí una vez.
    pub fn waiting(&self) -> bool {
        // Lo que se acaba de escribir tiene que verse antes de mirar: ella mira en el orden contrario.
        fence(SeqCst);
        self.counter(WAITING).load(Relaxed) != 0 && self.counter(WAITING).swap(0, SeqCst) != 0
    }

    /// Lo que hace la página para que se la avise.
    #[cfg(any(test, target_os = "linux"))]
    pub fn ask(&self) {
        self.counter(WAITING).store(1, SeqCst);
    }

    /// Con la vuelta impar se está escribiendo.
    pub fn tick(&self, c: Clock) {
        let ticks = self.counter(TICKS);
        let turn = ticks.load(Relaxed);
        ticks.store(turn.wrapping_add(1), Relaxed);
        fence(Release);
        let numbers: [f64; CLOCK_SIZE] = [c.made, c.heard, c.heard_at, c.now, c.period, c.input];
        for (i, x) in numbers.into_iter().enumerate() {
            // SAFETY: es su sitio, y solo escribe el hilo de audio.
            unsafe { self.0.cast::<f64>().add(CLOCK + i).write_volatile(x) };
        }
        ticks.store(turn.wrapping_add(2), Release);
    }

    /// Lo último que se ha escrito con `tick`.
    #[cfg(any(test, target_os = "linux"))]
    pub fn clock(&self) -> Clock {
        let ticks = self.counter(TICKS);
        loop {
            let turn = ticks.load(Acquire);
            // SAFETY: es su sitio. Si se escribe mientras tanto, cambia la vuelta y se lee otra vez.
            let [made, heard, heard_at, now, period, input] = std::array::from_fn(|i| unsafe { self.0.cast::<f64>().add(CLOCK + i).read_volatile() });
            fence(Acquire);
            if turn % 2 == 0 && ticks.load(Relaxed) == turn {
                return Clock { made, heard, heard_at, now, period, input };
            }
            std::hint::spin_loop();
        }
    }

    /// La onda desde el frame `seen`: hasta cuál llega, y un lado detrás del otro.
    #[cfg(any(test, target_os = "linux"))]
    pub fn wave(&self, seen: u32) -> (u32, Vec<f32>) {
        let at = self.counter(WAVE_AT).load(Acquire);
        let frames = (at.wrapping_sub(seen) as usize).min(WAVE_FRAMES);
        let sides = (0..2 * frames).map(|i| {
            let place = (at as usize).wrapping_sub(frames - i % frames) % WAVE_FRAMES;
            // SAFETY: dentro de su sitio. Una muestra a medio cambiar solo se vería mal un momento.
            unsafe { self.0.cast::<f32>().add(WAVE + i / frames * WAVE_FRAMES + place).read_volatile() }
        }).collect();
        (at, sides)
    }

    /// Lo que acaba de salir, para el visualizador.
    pub fn show(&self, l: &[f32], r: &[f32]) {
        let at = self.counter(WAVE_AT);
        let from = at.load(Relaxed);
        for (side, x) in [l, r].into_iter().enumerate() {
            for (i, x) in x.iter().enumerate() {
                let place = (from as usize + i) % WAVE_FRAMES;
                // SAFETY: dos lados de `WAVE_FRAMES`, y solo escribe el hilo de audio.
                unsafe { self.0.cast::<f32>().add(WAVE + side * WAVE_FRAMES + place).write(*x) };
            }
        }
        at.store(from.wrapping_add(l.len() as u32), Release);
    }
}

/// Un anillo de números con un solo escritor y un solo lector. Los contadores no paran de subir: su resto es el sitio.
pub struct Ring<'a> {
    words: *mut f64,
    size: u32,
    write: &'a AtomicU32,
    read: &'a AtomicU32,
}

impl Ring<'_> {
    /// Lo que hay por leer.
    pub fn len(&self) -> usize {
        self.write.load(Acquire).wrapping_sub(self.read.load(Relaxed)) as usize
    }
    /// Lo que cabe.
    pub fn free(&self) -> usize {
        self.size as usize - self.write.load(Relaxed).wrapping_sub(self.read.load(Acquire)) as usize
    }

    /// Los números que hay desde `from`, sin darlos por leídos.
    pub fn peek(&self, from: usize, out: &mut [f64]) {
        let at = (self.read.load(Relaxed).wrapping_add(from as u32) & (self.size - 1)) as usize;
        let first = out.len().min(self.size as usize - at);
        // SAFETY: dentro del anillo, y quien escribe no toca lo que no se ha leído.
        unsafe {
            out.as_mut_ptr().copy_from_nonoverlapping(self.words.add(at), first);
            out.as_mut_ptr().add(first).copy_from_nonoverlapping(self.words, out.len() - first);
        }
    }
    pub fn skip(&self, count: usize) {
        self.read.store(self.read.load(Relaxed).wrapping_add(count as u32), Release);
    }

    /// Escribe esas partes seguidas, si caben todas.
    pub fn push(&self, parts: &[&[f64]]) -> bool {
        if self.free() < parts.iter().map(|p| p.len()).sum() {
            return false;
        }
        let mut write = self.write.load(Relaxed);
        for part in parts {
            let at = (write & (self.size - 1)) as usize;
            let first = part.len().min(self.size as usize - at);
            // SAFETY: igual, y cabe.
            unsafe {
                self.words.add(at).copy_from_nonoverlapping(part.as_ptr(), first);
                self.words.copy_from_nonoverlapping(part.as_ptr().add(first), part.len() - first);
            }
            write = write.wrapping_add(part.len() as u32);
        }
        self.write.store(write, Release);
        true
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// La memoria, en un sitio cualquiera.
    pub struct Memory(Vec<f64>);
    impl Memory {
        pub fn new() -> Self {
            Memory(vec![0.0; BYTES / 8])
        }
        pub fn shared(&mut self) -> Shared {
            unsafe { Shared::new(self.0.as_mut_ptr().cast()) }
        }
    }

    #[test]
    fn cada_parte_tiene_su_sitio() {
        assert!(4 * WAVE >= 8 * (CLOCK + CLOCK_SIZE));
        assert!(8 * IN >= 4 * (WAVE + 2 * WAVE_FRAMES));
        assert!(IN_WORDS.is_power_of_two() && OUT_WORDS.is_power_of_two());
    }

    #[test]
    fn lo_que_entra_en_un_anillo_sale_igual_y_en_orden_aunque_de_la_vuelta() {
        let mut memory = Memory::new();
        let shared = memory.shared();
        let ring = shared.outbox();
        let (mut sent, mut got) = (0.0, 0.0);
        for turn in 0..2000 {
            let many: Vec<f64> = (0..turn % 700).map(|_| { sent += 1.0; sent }).collect();
            assert!(ring.push(&[&[many.len() as f64], &many]));
            let mut head = [0.0];
            ring.peek(0, &mut head);
            let mut back = vec![0.0; head[0] as usize];
            ring.peek(1, &mut back);
            ring.skip(1 + back.len());
            for x in back {
                got += 1.0;
                assert_eq!(x, got);
            }
        }
        assert_eq!((ring.len(), got), (0, sent));
    }

    #[test]
    fn lleno_no_se_escribe_nada_a_medias() {
        let mut memory = Memory::new();
        let shared = memory.shared();
        let ring = shared.outbox();
        assert!(ring.push(&[&vec![1.0; OUT_WORDS - 1]]));
        assert!(!ring.push(&[&[2.0], &[3.0]]));
        assert_eq!((ring.len(), ring.free()), (OUT_WORDS - 1, 1));
    }
}
