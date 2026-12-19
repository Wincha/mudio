//! ABI C mínima para el AudioWorklet: sin wasm-bindgen, que no funciona bien ahí.
//! El host escribe el PCM en `alloc_sample` y lee la salida en `out_ptr`.

pub mod fx;
pub mod limiter;
pub mod mixer;
pub mod sampler;

use limiter::Limiter;
use mixer::Mixer;
use sampler::{Note, Params, Sampler};
use std::cell::UnsafeCell;

const MAX_BLOCK: usize = 4096;

struct Engine {
    sampler: Sampler,
    limiter: Limiter,
    mixer: Mixer,
    out: [Vec<f32>; 2],
}

struct Global(UnsafeCell<Option<Engine>>);
// SAFETY: cada instancia WASM vive en un único hilo (el de audio) y nunca se comparte.
unsafe impl Sync for Global {}

static ENGINE: Global = Global(UnsafeCell::new(None));

fn engine() -> &'static mut Engine {
    // SAFETY: un solo hilo y ninguna función exportada llama a otra, así que no hay alias.
    unsafe { (*ENGINE.0.get()).as_mut().expect("init no llamado") }
}

#[unsafe(no_mangle)]
pub extern "C" fn init(out_rate: f64, max_voices: usize) {
    let engine = Engine {
        sampler: Sampler::new(out_rate, max_voices),
        limiter: Limiter::new(out_rate),
        mixer: Mixer::new(out_rate, MAX_BLOCK),
        out: [vec![0.0; MAX_BLOCK], vec![0.0; MAX_BLOCK]],
    };
    // SAFETY: igual que en `engine`.
    unsafe { *ENGINE.0.get() = Some(engine) };
}

/// Reserva el sample y devuelve dónde escribir el PCM: canales seguidos, no entrelazados.
#[unsafe(no_mangle)]
pub extern "C" fn alloc_sample(frames: usize, channels: usize, sample_rate: f64) -> *mut f32 {
    engine().sampler.alloc_sample(frames, channels, sample_rate).as_mut_ptr()
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn note_on(
    id: f64, when: f64, duration: f64, note: f64, root: f64, velocity: f64, start: f64, end: f64,
    delay: f64, attack: f64, hold: f64, decay: f64, sustain: f64, release: f64, declick: f64, pan: f64,
) {
    engine().sampler.note_on(&Note {
        id, when, duration, note, root, velocity, pan, start, end,
        delay, attack, hold, decay, sustain, release, declick,
    });
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn set_params(
    root: f64, end: f64, delay: f64, attack: f64, hold: f64, decay: f64, sustain: f64, release: f64,
) {
    engine().sampler.set_params(&Params { root, end, delay, attack, hold, decay, sustain, release });
}

#[unsafe(no_mangle)]
pub extern "C" fn note_off(id: f64, when: f64) {
    engine().sampler.note_off(id, when);
}

#[unsafe(no_mangle)]
pub extern "C" fn cut(when: f64) {
    engine().sampler.cut(when);
}

#[unsafe(no_mangle)]
pub extern "C" fn set_gains(left: f32, right: f32) {
    engine().sampler.set_gains(left, right);
}

#[unsafe(no_mangle)]
pub extern "C" fn stop_all() {
    engine().sampler.stop_all();
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr(channel: usize) -> *const f32 {
    engine().out[channel].as_ptr()
}

/// Volumen de cada lado de una pista del mezclador. La 0 es la general.
#[unsafe(no_mangle)]
pub extern "C" fn set_track(track: usize, left: f32, right: f32) {
    engine().mixer.set_gains(track, left, right);
}

/// Pone en una ranura de una pista el efecto `kind`, o la vacía si es 0.
#[unsafe(no_mangle)]
pub extern "C" fn set_effect(track: usize, slot: usize, kind: usize) {
    engine().mixer.set_effect(track, slot, kind);
}

#[unsafe(no_mangle)]
pub extern "C" fn set_effect_param(track: usize, slot: usize, param: usize, value: f64) {
    engine().mixer.set_effect_param(track, slot, param, value);
}

#[unsafe(no_mangle)]
pub extern "C" fn set_effect_wet(track: usize, slot: usize, wet: f32) {
    engine().mixer.set_effect_wet(track, slot, wet);
}

#[unsafe(no_mangle)]
pub extern "C" fn swap_effects(track: usize, a: usize, b: usize) {
    engine().mixer.swap_effects(track, a, b);
}

/// Mezcla en una pista lo que el host haya escrito en `out_ptr`.
#[unsafe(no_mangle)]
pub extern "C" fn mix_track(track: usize, frames: usize) {
    let e = engine();
    let [l, r] = &mut e.out;
    e.mixer.add(track, &mut l[..frames], &mut r[..frames]);
}

/// Deja en `out_ptr` la mezcla del bloque, ya limitada.
#[unsafe(no_mangle)]
pub extern "C" fn mix_end(frames: usize) {
    let e = engine();
    let [l, r] = &mut e.out;
    let (l, r) = (&mut l[..frames], &mut r[..frames]);
    e.mixer.finish(l, r);
    e.limiter.process(l, r);
}

/// Pico de un lado de una pista, desde la última vez que se preguntó.
#[unsafe(no_mangle)]
pub extern "C" fn take_track_peak(track: usize, channel: usize) -> f32 {
    engine().mixer.take_peak(track, channel)
}

/// Pico de un lado antes de limitar, desde la última vez que se preguntó.
#[unsafe(no_mangle)]
pub extern "C" fn take_peak(channel: usize) -> f32 {
    engine().limiter.take_peak(channel)
}

#[unsafe(no_mangle)]
pub extern "C" fn process(frame: f64, frames: usize) {
    let e = engine();
    let [l, r] = &mut e.out;
    let (l, r) = (&mut l[..frames], &mut r[..frames]);
    l.fill(0.0);
    r.fill(0.0);
    e.sampler.process(l, r, frame);
}
