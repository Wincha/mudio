//! ABI C mínima para el AudioWorklet: sin wasm-bindgen, que no funciona bien ahí.
//! El host escribe el PCM en `alloc_sample` y lee la salida en `out_ptr`.

pub mod fx;
pub mod limiter;
pub mod mixer;
pub mod sampler;
pub mod synth;
pub mod wavetable;

use limiter::Limiter;
use mixer::Mixer;
use sampler::{Note, Params, Sampler};
use synth::{Synth, SynthNote};
use fx::sample::{self, PARAMS};
use std::cell::UnsafeCell;

const MAX_BLOCK: usize = 4096;

struct Engine {
    sampler: Sampler,
    /// Solo en los canales que son un sintetizador.
    synth: Option<Synth>,
    out_rate: f64,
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
        synth: None,
        out_rate,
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

/// Empieza a cambiar de sample sin callar lo que suena. Si devuelve 0, hay que probar en otro bloque.
#[unsafe(no_mangle)]
pub extern "C" fn begin_sample(frames: usize, channels: usize, sample_rate: f64) -> u32 {
    engine().sampler.begin_sample(frames, channels, sample_rate) as u32
}

/// Dónde escribir cada trozo. Cambia de sitio en cada `begin_sample`.
#[unsafe(no_mangle)]
pub extern "C" fn chunk_ptr() -> *mut f32 {
    engine().sampler.chunk().as_mut_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn chunk_size() -> usize {
    sampler::CHUNK
}

#[unsafe(no_mangle)]
pub extern "C" fn push_chunk(count: usize) {
    engine().sampler.push_chunk(count);
}

#[unsafe(no_mangle)]
pub extern "C" fn commit_sample() {
    engine().sampler.commit_sample();
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn note_on(
    id: f64, when: f64, duration: f64, note: f64, root: f64, velocity: f64, start: f64, end: f64,
    delay: f64, attack: f64, hold: f64, decay: f64, sustain: f64, release: f64, declick: f64, pan: f64,
    key: f64, gated: f64,
) {
    engine().sampler.note_on(&Note {
        id, when, duration, note, root, velocity, pan, start, end,
        delay, attack, hold, decay, sustain, release, declick, key, gated: gated != 0.0,
    });
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn set_params(
    root: f64, end: f64, delay: f64, attack: f64, hold: f64, decay: f64, sustain: f64, release: f64, gated: f64,
) {
    engine().sampler.set_params(&Params { gated: gated != 0.0, root, end, delay, attack, hold, decay, sustain, release });
}

#[unsafe(no_mangle)]
pub extern "C" fn note_off(id: f64, when: f64) {
    let e = engine();
    e.sampler.note_off(id, when);
    if let Some(s) = &mut e.synth {
        s.note_off(id, when);
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn cut(when: f64) {
    let e = engine();
    e.sampler.cut(when);
    if let Some(s) = &mut e.synth {
        s.cut(when);
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn set_gains(left: f32, right: f32) {
    let e = engine();
    e.sampler.set_gains(left, right);
    if let Some(s) = &mut e.synth {
        s.set_gains(left, right);
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn stop_all() {
    let e = engine();
    e.sampler.stop_all();
    if let Some(s) = &mut e.synth {
        s.stop_all();
    }
}

/// Prepara el sintetizador, si no lo estaba. Hay que hacerlo antes de usar lo que empieza por `synth_`,
/// y poner después el volumen.
#[unsafe(no_mangle)]
pub extern "C" fn synth_init() {
    let e = engine();
    e.synth.get_or_insert_with(|| Synth::new(e.out_rate));
}

#[unsafe(no_mangle)]
pub extern "C" fn synth_param(param: usize, value: f64) {
    if let Some(s) = &mut engine().synth {
        s.set_param(param, value);
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn synth_tune(semitones: f64) {
    if let Some(s) = &mut engine().synth {
        s.set_tune(semitones);
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn synth_note_on(id: f64, when: f64, key: f64, note: f64, velocity: f64, pan: f64) {
    if let Some(s) = &mut engine().synth {
        s.note_on(&SynthNote { id, when, key, note, velocity, pan });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr(channel: usize) -> *const f32 {
    engine().out[channel].as_ptr()
}

/// Cuánto va de cada lado a cada lado en una pista del mezclador. La 0 es la general.
#[unsafe(no_mangle)]
pub extern "C" fn set_track(track: usize, ll: f32, lr: f32, rl: f32, rr: f32) {
    engine().mixer.set_gains(track, [ll, lr, rl, rr]);
}

/// Deja una pista sin salida. Detrás va un `set_send` por cada sitio al que vaya.
#[unsafe(no_mangle)]
pub extern "C" fn clear_sends(track: usize) {
    engine().mixer.clear_sends(track);
}

#[unsafe(no_mangle)]
pub extern "C" fn set_send(track: usize, to: usize, gain: f32) {
    engine().mixer.set_send(track, to, gain);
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
    if let Some(s) = &mut e.synth {
        s.process(l, r, frame);
    }
}

/// Un sample al que aplicarle sus efectos. No necesita `init`: se usa en una instancia aparte,
/// fuera del hilo de audio, que se tira al acabar.
struct Render {
    channels: Vec<Vec<f32>>,
    rate: f64,
    params: [f64; PARAMS],
}

struct Slot(UnsafeCell<Render>);
// SAFETY: igual que `Global`: cada instancia vive en un único hilo.
unsafe impl Sync for Slot {}

static RENDER: Slot = Slot(UnsafeCell::new(Render { channels: Vec::new(), rate: 0.0, params: [0.0; PARAMS] }));

fn rendering() -> &'static mut Render {
    // SAFETY: igual que en `engine`.
    unsafe { &mut *RENDER.0.get() }
}

#[unsafe(no_mangle)]
pub extern "C" fn render_begin(frames: usize, channels: usize, rate: f64) {
    rendering().channels = vec![vec![0.0; frames]; channels];
    rendering().rate = rate;
}

/// Antes de `render_run`, dónde escribir el canal; después, dónde leerlo.
#[unsafe(no_mangle)]
pub extern "C" fn render_ptr(channel: usize) -> *mut f32 {
    rendering().channels[channel].as_mut_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn render_param(param: usize, value: f64) {
    rendering().params[param] = value;
}

/// Aplica los efectos y devuelve cuántos frames han quedado.
#[unsafe(no_mangle)]
pub extern "C" fn render_run() -> usize {
    let r = rendering();
    r.channels = sample::render(std::mem::take(&mut r.channels), r.rate, &r.params);
    r.channels[0].len()
}

#[unsafe(no_mangle)]
pub extern "C" fn render_channels() -> usize {
    rendering().channels.len()
}
