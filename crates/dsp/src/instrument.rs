//! Lo que tienen en común los instrumentos: un canal toca con uno de ellos en lugar de con un sample.

use crate::drum::Drum;
use crate::fm::Fm;
use crate::grain::Granular;
use crate::guest::GuestInstrument;
use crate::guitar::Guitar;
use crate::kick::Kick;
use crate::multi::Multi;
use crate::synth::Synth;
use crate::slide::Slide;
use crate::voice::Voice;
use crate::wave::WaveSynth;

pub struct SynthNote {
    pub id: f64,
    pub when: f64,
    /// Lo que dura la tecla, en segundos.
    pub key: f64,
    /// Nota MIDI, con decimales.
    pub note: f64,
    pub velocity: f64,
    /// De -1 a 1. Solo baja el lado contrario.
    pub pan: f64,
    /// Su sílaba, para la voz: el lugar en la tabla. Los demás no la miran.
    pub say: f64,
}

/// Salvo al crearlo, nada asigna memoria.
pub trait Instrument: Send {
    /// Se oye en las notas que ya suenan. Sin ninguna, entra de golpe.
    fn set_param(&mut self, param: usize, value: f64);
    /// Semitonos que se suman a todas las notas.
    fn set_tune(&mut self, semitones: f64);
    /// Segundos que dura un paso.
    fn set_tempo(&mut self, _step_seconds: f64) {}
    /// Empieza otra tabla de ondas en un oscilador, y devuelve dónde escribirla. Nada si no usa tablas.
    fn table(&mut self, _oscillator: usize, _frames: usize) -> Option<&mut [f32]> {
        None
    }
    /// Hace sitio para otras zonas y su audio, y devuelve dónde escribirlo. Nada si no usa samples o no cabe. Hasta
    /// `bank_ready`, que hay que llamar con todo escrito, no suena.
    fn bank(&mut self, _zones: usize, _frames: usize) -> *mut i16 {
        std::ptr::null_mut()
    }
    fn bank_zones(&mut self) -> *mut f64 {
        std::ptr::null_mut()
    }
    fn bank_ready(&mut self) {}
    /// Voces que pueden sonar a la vez. Cero, las que admita. Los de una sola voz no lo miran.
    fn set_polyphony(&mut self, _voices: usize) {}
    fn set_gains(&mut self, left: f32, right: f32);
    fn note_on(&mut self, n: &SynthNote);
    /// Suelta las teclas con ese `id` en el instante `when`, o ya si ha pasado.
    fn note_off(&mut self, id: f64, when: f64);
    /// Apaga, con el fundido mínimo, lo que suene en el instante `when`. Lo que empiece justo entonces, no.
    fn cut(&mut self, when: f64);
    fn stop_all(&mut self);
    /// Desliza lo que suena hasta donde le toca en el frame `now`, antes de `process`.
    fn slide(&mut self, slide: &mut Slide, now: f64);
    /// Suma lo que suena en `l` y `r`, que llegan a cero. `frame` es el primer frame del bloque.
    fn process(&mut self, l: &mut [f32], r: &mut [f32], frame: f64);
}

/// `kind`: el número que tiene en `synth.ts`.
pub fn create(kind: usize, rate: f64) -> Box<dyn Instrument> {
    match kind {
        0 => Box::new(Synth::new(rate)),
        2 => Box::new(WaveSynth::new(rate)),
        3 => Box::new(Guitar::new(rate)),
        4 => Box::new(Voice::new(rate)),
        5 => Box::new(Multi::new(rate)),
        6 => Box::new(Fm::new(rate)),
        7 => Box::new(Drum::new(rate)),
        8 => Box::new(Granular::new(rate)),
        9 => Box::new(GuestInstrument::new(rate)),
        _ => Box::new(Kick::new(rate)),
    }
}
