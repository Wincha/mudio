//! ABI C mínima para el AudioWorklet: sin wasm-bindgen, que no funciona bien ahí.
//! El host escribe el PCM en `alloc_sample` y lee la salida en `out_ptr`.

pub mod conductor;
pub mod host;
pub mod fx;
pub mod guest;
pub mod guitar;
pub mod instrument;
pub mod kick;
pub mod limiter;
pub mod math;
pub mod mixer;
#[cfg(not(target_arch = "wasm32"))]
pub mod pool;
pub mod resample;
pub mod sampler;
pub mod shape;
pub mod simd;
pub mod slide;
pub mod synth;
pub mod multi;
pub mod fm;
pub mod drum;
pub mod grain;
pub mod voice;
pub mod wave;
pub mod wavetable;

use conductor::{Conductor, TOUCH};
use host::Host;
use limiter::Limiter;
use mixer::Mixer;
use sampler::{Loop, Note, Params, Sampler};
use instrument::{Instrument, SynthNote};
use fx::sample::{self, PARAMS};
use fx::{listen, retune, separate, sing, stretch};
use slide::Slide;
use std::cell::UnsafeCell;

const MAX_BLOCK: usize = 4096;

/// Un canal: su sample y, si lo es, su instrumento.
struct Channel {
    sampler: Sampler,
    /// Solo en los canales que son un instrumento, y cuál.
    synth: Option<(usize, Box<dyn Instrument>)>,
    /// Los deslizamientos por hacer, en orden.
    slides: Vec<Slide>,
    /// Lo que ha sonado en el bloque, si lo ha calculado otro núcleo, y si es algo más que silencio.
    #[cfg(not(target_arch = "wasm32"))]
    done: ([Vec<f32>; 2], bool),
}

/// Los que caben a la espera: más de uno por bloque ya es raro.
const SLIDES: usize = 16;
/// Cada cuántos frames se mueve el tono de lo que se desliza.
const SLIDE_STEP: usize = 32;

impl Channel {
    fn render(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) {
        self.sampler.process(l, r, frame);
        if let Some((_, s)) = &mut self.synth {
            s.process(l, r, frame);
        }
    }

    /// Deja en `l` y `r` lo que suena, y dice si suena algo.
    fn play(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) -> bool {
        l.fill(0.0);
        r.fill(0.0);
        if self.slides.is_empty() {
            self.render(l, r, frame);
        } else {
            let mut at = frame;
            for (l, r) in l.chunks_mut(SLIDE_STEP).zip(r.chunks_mut(SLIDE_STEP)) {
                let end = at + l.len() as f64;
                self.glide(end);
                self.render(l, r, at);
                at = end;
            }
        }
        l.iter().chain(r.iter()).any(|x| *x != 0.0)
    }

    /// Lo que se desliza se mueve en el frame `now`.
    fn glide(&mut self, now: f64) {
        for i in 0..self.slides.len() {
            // Uno nuevo se lleva lo que quedara del anterior.
            if i + 1 < self.slides.len() && self.slides[i + 1].when < now {
                continue;
            }
            let slide = &mut self.slides[i];
            match &mut self.synth {
                Some((_, s)) => s.slide(slide, now),
                None => self.sampler.slide(slide, now),
            }
        }
        while self.slides.first().is_some_and(Slide::over) || self.slides.get(1).is_some_and(|s| s.when < now) {
            self.slides.remove(0);
        }
    }
}

/// Todo lo que suena comparte instancia y memoria: los canales, el mezclador y la salida.
struct Engine {
    out_rate: f64,
    channels: Vec<Option<Channel>>,
    /// El canal del que hablan las funciones que no dicen cuál.
    current: usize,
    limiter: Limiter,
    mixer: Mixer,
    out: [Vec<f32>; 2],
    /// Lo que se lee del analizador de una ranura.
    scope: Vec<f32>,
    #[cfg(not(target_arch = "wasm32"))]
    pool: Option<pool::Pool>,
    /// Si se les está pidiendo ayuda.
    #[cfg(not(target_arch = "wasm32"))]
    helped: bool,
}

struct Global(UnsafeCell<Option<Engine>>);
// SAFETY: cada instancia WASM vive en un único hilo (el de audio) y nunca se comparte.
unsafe impl Sync for Global {}

static ENGINE: Global = Global(UnsafeCell::new(None));

fn engine() -> &'static mut Engine {
    // SAFETY: un solo hilo, y nadie guarda lo que devuelve: el director llama a las funciones exportadas, pero no toca el motor
    // por su cuenta, así que no hay alias.
    unsafe { (*ENGINE.0.get()).as_mut().expect("init no llamado") }
}

fn channel() -> &'static mut Channel {
    let e = engine();
    e.channels[e.current].as_mut().expect("canal cerrado")
}

#[unsafe(no_mangle)]
pub extern "C" fn init(out_rate: f64) {
    let engine = Engine {
        out_rate,
        channels: Vec::new(),
        current: 0,
        limiter: Limiter::new(out_rate),
        mixer: Mixer::new(out_rate, MAX_BLOCK),
        out: [vec![0.0; MAX_BLOCK], vec![0.0; MAX_BLOCK]],
        scope: vec![0.0; 2 * fx::SCOPE],
        #[cfg(not(target_arch = "wasm32"))]
        pool: None,
        #[cfg(not(target_arch = "wasm32"))]
        helped: false,
    };
    // SAFETY: igual que en `engine`.
    unsafe {
        *ENGINE.0.get() = Some(engine);
        *BATON.0.get() = Some(Baton { conductor: Conductor::new(out_rate), host: Host::new(out_rate, MAX_BLOCK), mail: Vec::with_capacity(4096), frame: 0.0 });
    }
}

/// Quien dirige, quien habla con la página y el sitio donde se escriben los mensajes.
struct Baton {
    conductor: Conductor,
    host: Host,
    mail: Vec<f64>,
    /// Donde empieza el bloque.
    frame: f64,
}
struct Hand(UnsafeCell<Option<Baton>>);
// SAFETY: igual que `Global`.
unsafe impl Sync for Hand {}

static BATON: Hand = Hand(UnsafeCell::new(None));

fn baton() -> &'static mut Baton {
    // SAFETY: un solo hilo, y nada de lo que hace el director vuelve a entrar aquí.
    unsafe { (*BATON.0.get()).as_mut().expect("init no llamado") }
}

/// Dónde escribir un mensaje de esos números, antes de `command`.
#[unsafe(no_mangle)]
pub extern "C" fn mail_ptr(len: usize) -> *mut f64 {
    let mail = &mut baton().mail;
    mail.resize(len, 0.0);
    mail.as_mut_ptr()
}

/// Lo que se ha escrito en `mail_ptr`, para ese canal; o para todo, con el mayor número que cabe. Ver `conductor.rs` y `host.rs`.
#[unsafe(no_mangle)]
pub extern "C" fn command(part: usize, kind: usize) {
    let Baton { conductor, host, mail, .. } = baton();
    match (part, kind) {
        (usize::MAX, host::OPEN..) => {
            if let Some(again) = host.command(kind, mail) {
                conductor.command(None, TOUCH, &[f64::from(again)]);
            }
        }
        (usize::MAX, _) => conductor.command(None, kind, mail),
        (_, host::OPEN) => {
            open_channel(part, mail.first().map_or(1, |x| *x as usize));
            conductor.open(part);
        }
        (_, host::PING) => host.pong(part as f64),
        _ => conductor.command(Some(part), kind, mail),
    }
}

/// Toca un bloque de todos los canales, cada uno en su pista.
#[unsafe(no_mangle)]
pub extern "C" fn conduct(frame: f64, frames: usize) {
    let Baton { conductor, host, frame: at, .. } = baton();
    *at = frame;
    conductor.conduct(frame, frames);
    while let Some(channel) = conductor.take_closed() {
        host.closed(channel);
    }
}

/// Un canal suelto, sin mixer. `now`: la hora, en ms. Devuelve 1 si ha acabado de cerrarse.
#[unsafe(no_mangle)]
pub extern "C" fn conduct_alone(part: usize, frame: f64, frames: usize, now: f64) -> u32 {
    let Baton { conductor, host, .. } = baton();
    let over = conductor.conduct_alone(part, frame, frames, now);
    if over {
        host.closed(part);
    }
    over as u32
}

/// Dónde escribir lo que entra, antes de `hear`.
#[unsafe(no_mangle)]
pub extern "C" fn in_ptr(side: usize) -> *mut f32 {
    baton().host.input[side].as_mut_ptr()
}

/// Lo que ha entrado, a quien lo escuche. Con `sound` a 0, no hay nada conectado.
#[unsafe(no_mangle)]
pub extern "C" fn hear(frames: usize, sound: u32) {
    let b = baton();
    b.host.hear(b.frame, frames, sound != 0);
}

/// La mezcla, con todo ya en sus pistas.
#[unsafe(no_mangle)]
pub extern "C" fn conduct_end(frames: usize, now: f64) {
    let b = baton();
    b.conductor.end(frames, now);
    b.host.end(b.frame, frames);
}

/// Los dos lados de lo que ha salido.
fn made(frames: usize) -> [&'static [f32]; 2] {
    let [l, r] = &engine().out;
    [&l[..frames], &r[..frames]]
}

/// Lo que se ha tardado en hacer un bloque, en ms.
#[unsafe(no_mangle)]
pub extern "C" fn report_load(ms: f64, frames: usize) {
    baton().host.load(ms, frames);
}

/// Cuántos números hay que contar a la página, dónde están, y lo mismo con las muestras. Ver `host.rs`.
#[unsafe(no_mangle)]
pub extern "C" fn reports() -> usize {
    baton().host.out.numbers.len()
}
#[unsafe(no_mangle)]
pub extern "C" fn reports_ptr() -> *const f64 {
    baton().host.out.numbers.as_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn report_samples() -> usize {
    baton().host.out.samples.len()
}
#[unsafe(no_mangle)]
pub extern "C" fn report_samples_ptr() -> *const f32 {
    baton().host.out.samples.as_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn reports_sent() {
    baton().host.out.clear();
}

/// Crea un canal con ese número.
fn open_channel(index: usize, max_voices: usize) {
    let e = engine();
    let channel = Some(Channel {
        sampler: Sampler::new(e.out_rate, max_voices), synth: None, slides: Vec::with_capacity(SLIDES),
        #[cfg(not(target_arch = "wasm32"))]
        done: ([vec![0.0; MAX_BLOCK], vec![0.0; MAX_BLOCK]], false),
    });
    if e.channels.len() <= index {
        e.channels.resize_with(index + 1, || None);
    }
    e.channels[index] = channel;
}

/// Elige de qué canal hablan las funciones que siguen.
#[unsafe(no_mangle)]
pub extern "C" fn select_channel(index: usize) {
    engine().current = index;
}

fn close_channel(index: usize) {
    engine().channels[index] = None;
}

/// Reserva el sample y devuelve dónde escribir el PCM: canales seguidos, no entrelazados.
#[unsafe(no_mangle)]
pub extern "C" fn alloc_sample(frames: usize, channels: usize, sample_rate: f64) -> *mut f32 {
    channel().sampler.alloc_sample(frames, channels, sample_rate).as_mut_ptr()
}

/// Empieza a cambiar de sample sin callar lo que suena. Si devuelve 0, hay que probar en otro bloque.
#[unsafe(no_mangle)]
pub extern "C" fn begin_sample(frames: usize, channels: usize, sample_rate: f64) -> u32 {
    channel().sampler.begin_sample(frames, channels, sample_rate) as u32
}

/// Dónde escribir cada trozo. Cambia de sitio en cada `begin_sample`.
#[unsafe(no_mangle)]
pub extern "C" fn chunk_ptr() -> *mut f32 {
    channel().sampler.chunk().as_mut_ptr()
}

#[unsafe(no_mangle)]
pub extern "C" fn chunk_size() -> usize {
    sampler::CHUNK
}

#[unsafe(no_mangle)]
pub extern "C" fn push_chunk(count: usize) {
    channel().sampler.push_chunk(count);
}

#[unsafe(no_mangle)]
pub extern "C" fn commit_sample() {
    channel().sampler.commit_sample();
}

/// La nota que venga después es un clip con fundidos: segundos que llevaba ya sonando, que dura entero, y de cada uno.
fn clip_fade(into: f64, whole: f64, fade_in: f64, fade_out: f64) {
    channel().sampler.clip_fade(into, whole, fade_in, fade_out);
}

#[allow(clippy::too_many_arguments)]
fn note_on(
    id: f64, when: f64, duration: f64, note: f64, root: f64, velocity: f64, start: f64, end: f64,
    delay: f64, attack: f64, hold: f64, decay: f64, sustain: f64, release: f64, declick: f64, pan: f64,
    key: f64, gated: f64, declick_in: f64, bleed: f64,
) {
    channel().sampler.note_on(&Note {
        id, when, duration, note, root, velocity, pan, start, end,
        delay, attack, hold, decay, sustain, release, declick, declick_in, bleed: bleed != 0.0, key, gated: gated != 0.0,
    });
}

#[allow(clippy::too_many_arguments)]
fn set_params(
    root: f64, end: f64, delay: f64, attack: f64, hold: f64, decay: f64, sustain: f64, release: f64, gated: f64,
) {
    channel().sampler.set_params(&Params { gated: gated != 0.0, root, end, delay, attack, hold, decay, sustain, release });
}

fn note_off(id: f64, when: f64) {
    let e = channel();
    e.sampler.note_off(id, when);
    if let Some((_, s)) = &mut e.synth {
        s.note_off(id, when);
    }
}

fn cut(when: f64) {
    let e = channel();
    e.sampler.cut(when);
    if let Some((_, s)) = &mut e.synth {
        s.cut(when);
    }
}

/// Bucle del sample mientras dura la tecla: 0, ninguno; 1, hacia delante; 2, ida y vuelta. Antes de `set_params`.
fn set_loop(mode: usize, start: f64, end: f64, fade: f64) {
    channel().sampler.set_loop(Loop { mode, start, end, fade });
}

/// Tensión del ataque, la caída y el final del sampler. Antes de `set_params`.
fn set_tension(attack: f64, decay: f64, release: f64) {
    channel().sampler.set_tension([attack, decay, release]);
}

/// Voces que pueden sonar a la vez en el canal. Cero, todas.
fn set_polyphony(voices: usize) {
    let e = channel();
    e.sampler.set_polyphony(voices);
    if let Some((_, s)) = &mut e.synth {
        s.set_polyphony(voices);
    }
}

fn set_gains(left: f32, right: f32) {
    let e = channel();
    e.sampler.set_gains(left, right);
    if let Some((_, s)) = &mut e.synth {
        s.set_gains(left, right);
    }
}

fn stop_all() {
    let e = channel();
    e.slides.clear();
    e.sampler.stop_all();
    if let Some((_, s)) = &mut e.synth {
        s.stop_all();
    }
}

/// Prepara el instrumento `kind`, si no es el que ya había. Hay que hacerlo antes de usar lo que empieza por `synth_`,
/// y poner después el volumen.
fn synth_init(kind: usize) {
    let rate = engine().out_rate;
    let c = channel();
    if c.synth.as_ref().is_none_or(|(now, _)| *now != kind) {
        c.synth = Some((kind, instrument::create(kind, rate)));
    }
}

fn synth_param(param: usize, value: f64) {
    if let Some((_, s)) = &mut channel().synth {
        s.set_param(param, value);
    }
}

/// Un mando del filtro, las envolventes o los LFO del sampler, en el orden de `shape.rs`.
fn sampler_param(param: usize, value: f64) {
    channel().sampler.set_shape(param, value);
}

/// Lo que dura un paso, para lo que va al compás.
fn synth_tempo(step_seconds: f64) {
    channel().sampler.set_tempo(step_seconds);
    if let Some((_, s)) = &mut channel().synth {
        s.set_tempo(step_seconds);
    }
}

/// Cambia la tabla de ondas de un oscilador. Devuelve dónde escribirla entera, antes del próximo bloque, o nada si el
/// instrumento no usa tablas.
#[unsafe(no_mangle)]
pub extern "C" fn synth_table(oscillator: usize, frames: usize) -> *mut f32 {
    match &mut channel().synth {
        Some((_, s)) => s.table(oscillator, frames).map_or(std::ptr::null_mut(), |t| t.as_mut_ptr()),
        None => std::ptr::null_mut(),
    }
}

/// Hace sitio en un instrumento de samples para tantas zonas y tantas muestras. Devuelve dónde escribir las muestras, y
/// `synth_bank_zones`, dónde las zonas; o nada si no usa o no caben. Con todo escrito, `synth_bank_ready`.
#[unsafe(no_mangle)]
pub extern "C" fn synth_bank(zones: usize, frames: usize) -> *mut i16 {
    channel().synth.as_mut().map_or(std::ptr::null_mut(), |(_, s)| s.bank(zones, frames))
}

#[unsafe(no_mangle)]
pub extern "C" fn synth_bank_zones() -> *mut f64 {
    channel().synth.as_mut().map_or(std::ptr::null_mut(), |(_, s)| s.bank_zones())
}

#[unsafe(no_mangle)]
pub extern "C" fn synth_bank_ready() {
    if let Some((_, s)) = &mut channel().synth {
        s.bank_ready();
    }
}

fn synth_tune(semitones: f64) {
    if let Some((_, s)) = &mut channel().synth {
        s.set_tune(semitones);
    }
}

fn synth_note_on(id: f64, when: f64, key: f64, note: f64, velocity: f64, pan: f64, say: f64) {
    if let Some((_, s)) = &mut channel().synth {
        s.note_on(&SynthNote { id, when, key, note, velocity, pan, say });
    }
}

/// Lleva a `note` lo que esté sonando en el canal en `when`, a lo largo de `seconds`. Dos a la vez, vale la primera.
fn slide(when: f64, note: f64, seconds: f64) {
    let rate = engine().out_rate;
    let slides = &mut channel().slides;
    let when = (when * rate).round();
    if slides.len() < SLIDES && slides.last().is_none_or(|s| s.when < when) {
        slides.push(Slide::new(when, seconds * rate, note));
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn out_ptr(channel: usize) -> *const f32 {
    engine().out[channel].as_ptr()
}

/// Cuánto va de cada lado a cada lado en una pista del mezclador. La 0 es la general.
fn set_track(track: usize, ll: f32, lr: f32, rl: f32, rr: f32) {
    engine().mixer.set_gains(track, [ll, lr, rl, rr]);
}

/// Deja una pista sin salida. Detrás va un `set_send` por cada sitio al que vaya.
fn clear_sends(track: usize) {
    engine().mixer.clear_sends(track);
}

fn set_send(track: usize, to: usize, gain: f32) {
    engine().mixer.set_send(track, to, gain);
}

/// Pone en una ranura de una pista el efecto `kind`, o la vacía si es 0.
fn set_effect(track: usize, slot: usize, kind: usize) {
    engine().mixer.set_effect(track, slot, kind);
}

fn set_effect_param(track: usize, slot: usize, param: usize, value: f64) {
    engine().mixer.set_effect_param(track, slot, param, value);
}

/// Dónde escribir la respuesta al impulso de esa ranura: la izquierda y, `frames` después, la derecha. Si el efecto no
/// usa ninguna, o es más larga de lo que admite, nada. Detrás va `effect_impulse_ready`.
#[unsafe(no_mangle)]
pub extern "C" fn effect_impulse(track: usize, slot: usize, frames: usize) -> *mut f32 {
    match engine().mixer.impulse(track, slot, frames) {
        Some(to) if to.len() == 2 * frames => to.as_mut_ptr(),
        _ => std::ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn effect_impulse_ready(track: usize, slot: usize) {
    engine().mixer.impulse_ready(track, slot);
}

fn set_effect_wet(track: usize, slot: usize, wet: f32) {
    engine().mixer.set_effect_wet(track, slot, wet);
}

fn swap_effects(track: usize, a: usize, b: usize) {
    engine().mixer.swap_effects(track, a, b);
}

/// Mezcla en una pista lo que el host haya escrito en `out_ptr`.
#[unsafe(no_mangle)]
pub extern "C" fn mix_track(track: usize, frames: usize) {
    let e = engine();
    let [l, r] = &mut e.out;
    e.mixer.add(track, &mut l[..frames], &mut r[..frames]);
}

/// Dónde va la canción al empezar el bloque, para los efectos que van al compás. Parada, `step` es NaN.
fn mix_clock(frame: f64, step: f64, step_frames: f64) {
    guest::set_clock(frame, fx::Clock { step, step_frames });
    engine().mixer.set_clock(fx::Clock { step, step_frames });
}

/// Muestras que tarda en salir por la general lo que toca un canal, por los efectos que retrasan.
fn mix_latency() -> usize {
    engine().mixer.latency()
}

/// Deja en `out_ptr` la mezcla del bloque, ya limitada.
fn mix_end(frames: usize) {
    let e = engine();
    let [l, r] = &mut e.out;
    let (l, r) = (&mut l[..frames], &mut r[..frames]);
    e.mixer.finish(l, r);
    e.limiter.process(l, r);
}

/// Lo más que ha bajado la señal el efecto de esa ranura desde la última vez que se preguntó, en dB.
fn take_meter(track: usize, slot: usize) -> f32 {
    engine().mixer.take_meter(track, slot)
}

/// Lo que da el modulador de esa ranura, de 0 a 1; sin uno, un valor negativo. Una vez por bloque, después de `mix_end`.
fn mix_control(track: usize, slot: usize, frames: usize) -> f32 {
    engine().mixer.control(track, slot, frames)
}

/// Lo último que ha pasado por el analizador de esa ranura, si hay uno: `SCOPE` muestras de la izquierda y otras tantas de la
/// derecha.
fn scope_of(track: usize, slot: usize) -> Option<&'static [f32]> {
    let e = engine();
    e.mixer.take_scope(track, slot, &mut e.scope).then_some(&e.scope)
}

/// Mezcla eso en una pista.
fn mix_into(track: usize, l: &[f32], r: &[f32]) {
    engine().mixer.add(track, l, r);
}

/// Pico de un lado de una pista, desde la última vez que se preguntó.
fn take_track_peak(track: usize, channel: usize) -> f32 {
    engine().mixer.take_peak(track, channel)
}

/// Que se oiga lo que no es de la canción, en vez de ella.
fn listen_aside(on: bool) {
    engine().mixer.listen_aside(on);
}

/// La claqueta por la izquierda y la canción por la derecha.
fn split_click(on: bool) {
    engine().mixer.split_click(on);
}

/// Volumen general de la salida, de 0 a 1.
fn set_main_volume(volume: f32) {
    engine().limiter.set_volume(volume);
}

/// Pico de un lado antes de limitar, desde la última vez que se preguntó.
fn take_peak(channel: usize) -> f32 {
    engine().limiter.take_peak(channel)
}

/// Deja en `out_ptr` lo que suena en el canal, y dice si suena algo.
fn process(frame: f64, frames: usize) -> bool {
    let e = engine();
    let c = e.channels[e.current].as_mut().expect("canal cerrado");
    let [l, r] = &mut e.out;
    c.play(&mut l[..frames], &mut r[..frames], frame)
}

/// Mezcla en una pista lo que suena en el canal.
fn process_into(track: usize, frame: f64, frames: usize) {
    #[cfg(not(target_arch = "wasm32"))]
    if engine().helped {
        let e = engine();
        if let Some(Channel { done: ([l, r], true), .. }) = &e.channels[e.current] {
            e.mixer.add(track, &l[..frames], &r[..frames]);
        }
        return;
    }
    if process(frame, frames) {
        mix_track(track, frames);
    }
}

/// Con ayudantes, todos los canales a la vez, cada uno en lo suyo: se mezclan después, en su orden, y sale exactamente lo mismo.
#[cfg(not(target_arch = "wasm32"))]
fn process_all(frame: f64, frames: usize) {
    /// SAFETY: cada trozo toca solo su canal.
    struct Each(*mut Option<Channel>);
    unsafe impl Sync for Each {}
    impl Each {
        #[allow(clippy::mut_from_ref)]
        fn at(&self, i: usize) -> &mut Option<Channel> {
            unsafe { &mut *self.0.add(i) }
        }
    }
    let e = engine();
    let Some(pool) = e.pool.as_mut().filter(|_| e.helped) else { return };
    let each = Each(e.channels.as_mut_ptr());
    pool.run(e.channels.len(), &|i| {
        if let Some(c) = each.at(i) {
            let ([mut l, mut r], _) = std::mem::take(&mut c.done);
            let sounds = c.play(&mut l[..frames], &mut r[..frames], frame);
            c.done = ([l, r], sounds);
        }
    });
}

/// Los hilos que ayudan al de audio, además de él. `start`, lo primero que hace cada uno. En un navegador no hay.
#[cfg(not(target_arch = "wasm32"))]
pub fn set_helpers(count: usize, start: fn()) {
    engine().pool = (count > 0).then(|| pool::Pool::new(count, start));
    use_helpers(true);
}

/// Si se les pide ayuda en los próximos bloques. Suena igual; esperando despiertos gastan, y dormidos, no.
#[cfg(not(target_arch = "wasm32"))]
pub fn use_helpers(on: bool) {
    let e = engine();
    e.helped = on && e.pool.is_some();
}

/// Un sample al que aplicarle sus efectos. No necesita `init`: se usa en una instancia aparte,
/// fuera del hilo de audio, que se tira al acabar.
struct Render {
    channels: Vec<Vec<f32>>,
    rate: f64,
    params: [f64; PARAMS],
    notes: Vec<retune::Note>,
    split: Option<separate::Separator>,
    phones: Vec<(u8, bool, f64, f64)>,
    bank: Option<sing::Bank>,
    score: sing::Score,
    /// Lo que se ha oído en una voz, para la página.
    heard: Vec<f64>,
}

struct Slot(UnsafeCell<Render>);
// SAFETY: igual que `Global`: cada instancia vive en un único hilo.
unsafe impl Sync for Slot {}

static RENDER: Slot = Slot(UnsafeCell::new(Render { channels: Vec::new(), rate: 0.0, params: [0.0; PARAMS], notes: Vec::new(), split: None,
    phones: Vec::new(), bank: None, score: sing::Score::new(), heard: Vec::new() }));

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

/// Estira el sample o le cambia el tono, sin los efectos, y devuelve cuántos frames han quedado. `mode`, el de `core/stretch.ts`.
#[unsafe(no_mangle)]
pub extern "C" fn render_stretch(mode: usize, ratio: f64, shift: f64) -> usize {
    let r = rendering();
    let mode = if mode == 0 { stretch::Mode::Voice } else { stretch::Mode::Music };
    r.channels = stretch::stretch(&r.channels, r.rate, mode, ratio, shift);
    r.channels[0].len()
}

/// Una nota de la voz, para `render_retune`: en orden, y todas antes. Segundos y semitonos.
#[unsafe(no_mangle)]
pub extern "C" fn render_note(start: f64, end: f64, pitch: f64, to: f64, keep: f64) {
    rendering().notes.push(retune::Note { start, end, pitch, to, keep });
}

/// Lleva cada nota a su sitio. Dura lo mismo.
#[unsafe(no_mangle)]
pub extern "C" fn render_retune() {
    let r = rendering();
    r.channels = retune::retune(&r.channels, r.rate, &std::mem::take(&mut r.notes));
}

/// Escucha las notas de la voz que hay en el primer canal, y dice cuántas son. Lo demás, en `listen_ptr`.
#[unsafe(no_mangle)]
pub extern "C" fn listen_run() -> usize {
    let r = rendering();
    let (spans, contour) = listen::listen(&r.channels[0], r.rate);
    r.heard = spans.iter().flat_map(|s| [s.start, s.end, s.pitch, s.level]).chain(contour.iter().map(|p| p.unwrap_or(f64::NAN))).collect();
    spans.len()
}

/// Cuántos números hay para leer: cuatro por nota (principio, final, tono y fuerza) y, detrás, el tono de cada mirada, o NaN.
#[unsafe(no_mangle)]
pub extern "C" fn listen_count() -> usize {
    rendering().heard.len()
}

#[unsafe(no_mangle)]
pub extern "C" fn listen_ptr() -> *const f64 {
    rendering().heard.as_ptr()
}

/// Empieza a separar en pistas lo cargado con `render_begin`. `wanted`, un bit por cada una de `separate::Stem`.
#[unsafe(no_mangle)]
pub extern "C" fn separate_begin(wanted: usize) {
    let r = rendering();
    r.split = Some(separate::Separator::new(std::mem::take(&mut r.channels), r.rate, wanted));
}

/// Un trozo del trabajo. Devuelve lo que se lleva hecho: al llegar a 1, está.
#[unsafe(no_mangle)]
pub extern "C" fn separate_step() -> f64 {
    rendering().split.as_mut().map_or(1.0, |s| s.step())
}

/// Con todo hecho, dónde leer un lado de una pista.
#[unsafe(no_mangle)]
pub extern "C" fn separate_ptr(stem: usize, channel: usize) -> *const f32 {
    rendering().split.as_ref().map_or(std::ptr::null(), |s| s.stem(stem)[channel].as_ptr())
}

/// Un fonema de las grabaciones de una voz, para `sing_bank`: en orden, y todos antes. En muestras.
#[unsafe(no_mangle)]
pub extern "C" fn sing_phone(id: usize, first: usize, start: f64, end: f64) {
    rendering().phones.push((id as u8, first == 1, start, end));
}

/// Aprende la voz de lo cargado con `render_begin`. Vale para cantar varias veces.
#[unsafe(no_mangle)]
pub extern "C" fn sing_bank() {
    let r = rendering();
    let voice = std::mem::take(&mut r.channels).into_iter().next().unwrap_or_default();
    r.bank = Some(sing::Bank::new(voice, r.rate, &std::mem::take(&mut r.phones)));
}

/// Una sílaba más de lo que se canta, y después sus fonemas. En segundos.
#[unsafe(no_mangle)]
pub extern "C" fn sing_syllable(start: f64, end: f64, gain: f64) {
    let score = &mut rendering().score;
    let at = score.phones.len();
    score.syllables.push(sing::Syllable { start, end, gain, from: at, to: at });
}

#[unsafe(no_mangle)]
pub extern "C" fn sing_sound(id: usize) {
    let score = &mut rendering().score;
    score.phones.push(id as u8);
    if let Some(last) = score.syllables.last_mut() {
        last.to = score.phones.len();
    }
}

/// El tono desde ese segundo, en semitonos.
#[unsafe(no_mangle)]
pub extern "C" fn sing_note(start: f64, note: f64) {
    rendering().score.notes.push((start, note));
}

/// Canta la frase que empieza en esa sílaba y devuelve dónde empieza la siguiente. Con la 0 se empieza de nuevo; al acabar,
/// la voz está en `render_ptr` y lo que se cantaba, olvidado. Devuelve 0 cuando no queda nada.
#[unsafe(no_mangle)]
pub extern "C" fn sing_step(from: usize, vibrato: f64, rate: f64, delay: f64) -> usize {
    let r = rendering();
    let Some(bank) = &r.bank else { return 0 };
    if from == 0 {
        r.channels = vec![bank.paper(&r.score)];
    }
    let next = bank.sing(&r.score, &sing::Style { vibrato, rate, delay }, from, &mut r.channels[0]);
    if next < r.score.syllables.len() {
        return next;
    }
    r.score = sing::Score::new();
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn render_frames() -> usize {
    rendering().channels.first().map_or(0, Vec::len)
}

#[unsafe(no_mangle)]
pub extern "C" fn render_channels() -> usize {
    rendering().channels.len()
}
