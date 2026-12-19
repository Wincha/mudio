//! Codificador FLAC, para exportar sin pérdida. Va en un módulo aparte, que solo se descarga al usarlo.

mod encoder;
mod md5;

pub use encoder::{BLOCK, Encoder};

/// Lo que se codifica de una vez, en muestras por canal.
const CHUNK: usize = 16 * BLOCK;

pub struct Session {
    encoder: Encoder,
    channels: usize,
    /// Un canal detrás de otro, cada uno con sitio para `CHUNK`.
    input: Vec<f32>,
    out: Vec<u8>,
}

/// Puntero y longitud de lo último que se ha escrito, juntos. Vale hasta la llamada siguiente.
fn give(session: &mut Session, out: Vec<u8>) -> u64 {
    session.out = out;
    (session.out.as_ptr() as u64) << 32 | session.out.len() as u64
}

/// Cada archivo usa una instancia nueva: no se libera.
#[unsafe(no_mangle)]
pub extern "C" fn start(rate: u32, channels: usize, bits: u32) -> *mut Session {
    Box::leak(Box::new(Session {
        encoder: Encoder::new(rate, channels, bits), channels, input: vec![0.0; channels * CHUNK], out: Vec::new(),
    }))
}

#[unsafe(no_mangle)]
pub extern "C" fn chunk() -> usize {
    CHUNK
}

/// # Safety
/// `session` tiene que venir de `start`, aquí y en las demás.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn input(session: *mut Session) -> *mut f32 {
    unsafe { &mut *session }.input.as_mut_ptr()
}

/// Codifica los primeros `frames` de cada canal. Solo el último trozo puede tener menos de `CHUNK`.
///
/// # Safety
/// Como en `input`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn push(session: *mut Session, frames: usize) -> u64 {
    let session = unsafe { &mut *session };
    let pcm: Vec<&[f32]> = (0..session.channels).map(|c| &session.input[c * CHUNK..c * CHUNK + frames]).collect();
    let out = session.encoder.push(&pcm);
    give(session, out)
}

/// El principio del archivo, que se sabe al final.
///
/// # Safety
/// Como en `input`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn header(session: *mut Session) -> u64 {
    let session = unsafe { &mut *session };
    let out = session.encoder.header();
    give(session, out)
}
