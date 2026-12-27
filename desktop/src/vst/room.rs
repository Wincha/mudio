//! El sitio común entre el motor y el proceso que lleva un plugin: memoria compartida con lo que entra, lo que sale y lo que se
//! toca en un bloque, y dos avisos. El motor deja un bloque y espera a que esté hecho, así que un plugin no añade retraso; si tarda
//! demasiado se sigue sin él.

pub use dsp::guest::{Cue, Song};
use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
use windows::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0};
use windows::Win32::System::Memory::{CreateFileMappingW, FILE_MAP_ALL_ACCESS, MEMORY_MAPPED_VIEW_ADDRESS, MapViewOfFile, OpenFileMappingW, PAGE_READWRITE, UnmapViewOfFile};
use windows::Win32::System::Threading::{CreateEventW, EVENT_ALL_ACCESS, OpenEventW, SetEvent, WaitForSingleObject};
use windows::core::{Error, HSTRING, Result};

/// Lo más largo que puede ser un bloque.
pub const MAX_BLOCK: usize = 4096;
/// Lo que se puede tocar en uno. Lo que no quepa se pierde, así que sobra mucho.
const CUES: usize = 1024;

#[repr(C)]
struct Shared {
    frames: u32,
    cues: u32,
    song: Song,
    /// Muestras que tarda en salir lo que entra.
    latency: AtomicU32,
    list: [Cue; CUES],
    input: [[f32; MAX_BLOCK]; 2],
    output: [[f32; MAX_BLOCK]; 2],
}

/// Uno de los dos lados. Lo que hay en la memoria solo lo toca quien tiene el turno: el motor hasta `send`, el plugin hasta `done`.
pub struct Room {
    file: HANDLE,
    shared: *mut Shared,
    go: HANDLE,
    done: HANDLE,
}
// SAFETY: es memoria compartida, y el turno ya ordena quién la toca.
unsafe impl Send for Room {}

impl Room {
    /// Con ese nombre, que no puede tener otro.
    pub fn create(name: &str) -> Result<Room> {
        let of = |part| HSTRING::from(format!("Local\\{name}-{part}"));
        // SAFETY: son llamadas al sistema con textos propios. La memoria llega a cero, que vale para todo lo que lleva.
        unsafe {
            let file = CreateFileMappingW(INVALID_HANDLE_VALUE, None, PAGE_READWRITE, 0, size_of::<Shared>() as u32, &of("room"))?;
            Room::map(file, CreateEventW(None, false, false, &of("go"))?, CreateEventW(None, false, false, &of("done"))?)
        }
    }
    pub fn open(name: &str) -> Result<Room> {
        let of = |part| HSTRING::from(format!("Local\\{name}-{part}"));
        // SAFETY: igual.
        unsafe {
            let file = OpenFileMappingW(FILE_MAP_ALL_ACCESS.0, false, &of("room"))?;
            Room::map(file, OpenEventW(EVENT_ALL_ACCESS, false, &of("go"))?, OpenEventW(EVENT_ALL_ACCESS, false, &of("done"))?)
        }
    }
    unsafe fn map(file: HANDLE, go: HANDLE, done: HANDLE) -> Result<Room> {
        // SAFETY: mide eso.
        let at = unsafe { MapViewOfFile(file, FILE_MAP_ALL_ACCESS, 0, 0, size_of::<Shared>()) };
        if at.Value.is_null() { Err(Error::from_thread()) } else { Ok(Room { file, shared: at.Value.cast(), go, done }) }
    }

    fn shared(&mut self) -> &mut Shared {
        // SAFETY: es de quien tiene el turno.
        unsafe { &mut *self.shared }
    }
    pub fn latency(&self) -> usize {
        // SAFETY: es atómico, y la memoria vive lo que `Room`.
        unsafe { (*self.shared).latency.load(Relaxed) as usize }
    }
    pub fn set_latency(&self, samples: u32) {
        // SAFETY: igual.
        unsafe { (*self.shared).latency.store(samples, Relaxed) };
    }

    // ---- El motor

    /// Deja un bloque para hacer. `l` y `r` miden lo mismo, hasta `MAX_BLOCK`.
    pub fn send(&mut self, l: &[f32], r: &[f32], cues: &[Cue], song: Song) {
        let to = self.shared();
        let count = cues.len().min(CUES);
        to.input[0][..l.len()].copy_from_slice(l);
        to.input[1][..r.len()].copy_from_slice(r);
        to.list[..count].copy_from_slice(&cues[..count]);
        (to.frames, to.cues, to.song) = (l.len() as u32, count as u32, song);
        // SAFETY: es suyo.
        let _ = unsafe { SetEvent(self.go) };
    }
    /// Si está hecho antes de esos milisegundos.
    pub fn wait(&self, ms: u32) -> bool {
        // SAFETY: igual.
        unsafe { WaitForSingleObject(self.done, ms) == WAIT_OBJECT_0 }
    }
    pub fn made(&mut self, frames: usize) -> [&[f32]; 2] {
        let [l, r] = &self.shared().output;
        [&l[..frames], &r[..frames]]
    }

    // ---- El plugin

    /// Espera un bloque y lo hace: `play` recibe lo que entra, dónde poner lo que sale y lo que se toca.
    pub fn serve(&mut self, mut play: impl FnMut(&[[f32; MAX_BLOCK]; 2], &mut [[f32; MAX_BLOCK]; 2], usize, &[Cue], Song)) {
        // SAFETY: igual.
        if unsafe { WaitForSingleObject(self.go, u32::MAX) } != WAIT_OBJECT_0 {
            return;
        }
        let s = self.shared();
        let (frames, cues) = ((s.frames as usize).min(MAX_BLOCK), (s.cues as usize).min(CUES));
        play(&s.input, &mut s.output, frames, &s.list[..cues], s.song);
        // SAFETY: igual.
        let _ = unsafe { SetEvent(self.done) };
    }
}

impl Drop for Room {
    fn drop(&mut self) {
        // SAFETY: son suyos, y nadie los usa ya.
        unsafe {
            let _ = UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS { Value: self.shared.cast() });
            for handle in [self.file, self.go, self.done] {
                let _ = CloseHandle(handle);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_bloque_va_y_vuelve_y_a_quien_no_contesta_no_se_le_espera() {
        let name = format!("mudio-prueba-{}", std::process::id());
        let mut engine = Room::create(&name).unwrap();
        let mut plugin = Room::open(&name).unwrap();
        plugin.set_latency(64);
        assert_eq!(engine.latency(), 64);
        let cues = [Cue::On { at: 3, id: 9, note: 60.5, velocity: 0.8 }, Cue::Hush];
        let song = Song { playing: true, beats: 2.5, tempo: 128.0 };
        engine.send(&[0.5; 100], &[0.25; 100], &cues, song);
        assert!(!engine.wait(1));
        let other = std::thread::spawn(move || plugin.serve(|input, output, frames, heard, at| {
            assert_eq!((frames, heard, at), (100, &cues[..], song));
            for side in 0..2 {
                (0..frames).for_each(|i| output[side][i] = 2.0 * input[side][i]);
            }
        }));
        assert!(engine.wait(1000));
        let [l, r] = engine.made(100);
        assert!(l.iter().all(|x| *x == 1.0) && r.iter().all(|x| *x == 0.5));
        other.join().unwrap();
        assert!(Room::open("mudio-no-hay").is_err());
    }
}
