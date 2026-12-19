//! Zstandard para los archivos de proyecto. Ningún navegador lo trae todavía.
//! Va en un módulo aparte, que solo se descarga si hace falta.

use ruzstd::decoding::StreamingDecoder;
use ruzstd::encoding::{CompressionLevel, compress_to_vec};
use std::io::Read;

pub fn compress(data: &[u8]) -> Vec<u8> {
    compress_to_vec(data, CompressionLevel::Fastest)
}

/// Nada si está dañado o no ocupa exactamente `size`.
pub fn decompress(data: &[u8], size: usize) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    // Un byte de más basta para saber que no cuadra, sin dejar que un archivo malicioso llene la memoria.
    let mut decoder = StreamingDecoder::new(data).ok()?.take(size as u64 + 1);
    decoder.read_to_end(&mut out).ok()?;
    (out.len() == size).then_some(out)
}

/// Reserva memoria para que JavaScript escriba en ella. Cada llamada usa una instancia nueva: no se libera.
#[unsafe(no_mangle)]
pub extern "C" fn reserve(size: usize) -> *mut u8 {
    Box::leak(vec![0; size].into_boxed_slice()).as_mut_ptr()
}

/// Puntero y longitud del resultado, juntos. La longitud es `u32::MAX` si ha fallado.
fn give(out: Option<Vec<u8>>) -> u64 {
    let Some(out) = out else { return u64::from(u32::MAX) };
    let out = Box::leak(out.into_boxed_slice());
    (out.as_ptr() as u64) << 32 | out.len() as u64
}

/// # Safety
/// `data` tiene que venir de `reserve(len)`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pack(data: *const u8, len: usize) -> u64 {
    give(Some(compress(unsafe { std::slice::from_raw_parts(data, len) })))
}

/// # Safety
/// `data` tiene que venir de `reserve(len)`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn unpack(data: *const u8, len: usize, size: usize) -> u64 {
    give(decompress(unsafe { std::slice::from_raw_parts(data, len) }, size))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wave() -> Vec<u8> {
        (0..200_000).flat_map(|i| (((f64::from(i) * 0.05).sin() * 9000.0) as i16).to_le_bytes()).collect()
    }

    #[test]
    fn vuelve_igual() {
        for data in [vec![], vec![7], vec![3; 300_000], wave()] {
            assert_eq!(decompress(&compress(&data), data.len()).as_deref(), Some(&data[..]));
        }
        assert!(compress(&wave()).len() < wave().len());
    }

    #[test]
    fn lo_danado_o_de_otro_tamano_se_rechaza() {
        let packed = compress(&wave());
        assert_eq!(decompress(&packed, 10), None);
        assert_eq!(decompress(&packed, wave().len() + 1), None);
        assert_eq!(decompress(&packed[..packed.len() / 2], wave().len()), None);
        assert_eq!(decompress(b"nada", 4), None);
    }
}
