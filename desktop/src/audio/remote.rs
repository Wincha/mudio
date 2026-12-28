//! La memoria del audio donde la ventana no la puede compartir con la página (Linux): aquí está la de verdad, la página tiene una copia,
//! y las dos se ponen al día con órdenes. Lo de la página llega con `take`, y lo del motor se va con `tell`, que espera a que haya algo.

use std::sync::{Condvar, LazyLock, Mutex};
use std::time::Duration;

use super::shared::{BYTES, Clock, Shared, WAVE_FRAMES};

/// Lo más que se hace esperar a la página: callado, solo se le dice por dónde va el reloj.
const QUIET: Duration = Duration::from_millis(100);

/// Una para todo el programa: el motor también es uno.
static MEMORY: LazyLock<Shared> = LazyLock::new(|| {
    let memory: &'static mut [f64] = Vec::leak(vec![0.0f64; BYTES / 8]);
    // SAFETY: es de ese tamaño, y no se suelta nunca.
    unsafe { Shared::new(memory.as_mut_ptr().cast()) }
});
static NEWS: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

pub fn memory() -> Shared {
    *MEMORY
}

/// El motor ha contado algo.
pub fn ring() {
    *NEWS.0.lock().unwrap_or_else(|e| e.into_inner()) = true;
    NEWS.1.notify_one();
}

/// Mensajes enteros de la página, seguidos. Si no caben, ninguno, y lo tiene que volver a intentar.
pub fn take(shared: Shared, bytes: &[u8]) -> bool {
    let words: Vec<f64> = bytes.as_chunks::<8>().0.iter().map(|b| f64::from_le_bytes(*b)).collect();
    shared.inbox().push(&[&words])
}

/// Lo que ha pasado desde la última vez: el reloj; hasta qué frame llega la onda y cuántos lleva, con sus dos lados en 32 bits; y lo que ha
/// contado el motor. `seen`, el frame de la onda que ya tiene la página.
pub fn tell(shared: Shared, seen: u32) -> Vec<u8> {
    let ring = shared.outbox();
    if ring.len() == 0 {
        let mut news = NEWS.0.lock().unwrap_or_else(|e| e.into_inner());
        *news = false;
        shared.ask();
        // Lo que haya llegado justo antes de pedirlo no se avisa.
        if ring.len() == 0 {
            let _ = NEWS.1.wait_timeout_while(news, QUIET, |news| !*news);
        }
    }
    let Clock { made, heard, heard_at, now, period, input } = shared.clock();
    let (at, sides) = shared.wave(seen);
    let mut words = vec![0.0; ring.len()];
    ring.peek(0, &mut words);
    ring.skip(words.len());
    let head = [made, heard, heard_at, now, period, input, f64::from(at), (sides.len() / 2) as f64];
    let mut out = Vec::with_capacity(8 * (head.len() + words.len()) + 4 * sides.len());
    head.iter().for_each(|x| out.extend(x.to_le_bytes()));
    sides.iter().for_each(|x| out.extend(x.to_le_bytes()));
    words.iter().for_each(|x| out.extend(x.to_le_bytes()));
    out
}

const _: () = assert!(WAVE_FRAMES % 2 == 0);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::shared::tests::Memory;

    #[test]
    fn lo_que_cuenta_el_motor_llega_una_vez_con_el_reloj_y_la_onda_nueva() {
        let mut memory = Memory::new();
        let shared = memory.shared();
        assert!(take(shared, &[1.0f64, 2.0].iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<_>>()));
        assert_eq!(shared.inbox().len(), 2);
        shared.tick(Clock { made: 512.0, heard: 100.0, heard_at: 1.0, now: 1.5, period: 256.0, input: 0.0 });
        shared.show(&[0.25; 128], &[-0.5; 128]);
        assert!(shared.outbox().push(&[&[3.0, 7.0, 8.0]]));
        let read = |bytes: Vec<u8>| {
            let word = |i: usize| f64::from_le_bytes(bytes[8 * i..8 * i + 8].try_into().unwrap());
            let frames = word(7) as usize;
            let wave: Vec<f32> = (0..2 * frames).map(|i| f32::from_le_bytes(bytes[64 + 4 * i..68 + 4 * i].try_into().unwrap())).collect();
            ((0..7).map(word).collect::<Vec<_>>(), wave, (8 + frames..bytes.len() / 8).map(word).collect::<Vec<_>>())
        };
        let (clock, wave, words) = read(tell(shared, 0));
        assert_eq!(clock, [512.0, 100.0, 1.0, 1.5, 256.0, 0.0, 128.0]);
        assert_eq!((wave.len(), wave[0], wave[128]), (256, 0.25, -0.5));
        assert_eq!(words, [3.0, 7.0, 8.0]);
        // Sin nada nuevo, espera un poco y vuelve solo con el reloj.
        let (_, wave, words) = read(tell(shared, 128));
        assert!(wave.is_empty() && words.is_empty());
    }
}
