//! El sonido de la aplicación en Windows y, si se elige, en Linux: el mismo motor de la página, pero compilado para el procesador y en un
//! hilo suyo, que le habla directamente a la tarjeta. Con la página comparte memoria (`shared.rs`), que en Linux es una copia de cada lado
//! (`remote.rs`). En macOS suena la página.

mod input;
pub mod player;
#[cfg(any(test, target_os = "linux"))]
#[cfg_attr(windows, allow(dead_code))]
pub mod remote;
mod shared;
#[cfg(windows)]
mod wasapi;
#[cfg(windows)]
use wasapi as card;
#[cfg(target_os = "linux")]
mod alsa;
#[cfg(target_os = "linux")]
use alsa as card;

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::mpsc::{Sender, channel, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

#[cfg(windows)]
pub use shared::BYTES;
pub use shared::Shared;

pub use player::Player;
use player::{Order, Trash};
use shared::Clock;
use card::seconds;

/// Lo que se está sin equipo antes de volver a buscar uno.
const RETRY: Duration = Duration::from_secs(1);
/// Al enchufar algo, Windows avisa varias veces seguidas.
const SETTLE: Duration = Duration::from_millis(300);
/// Lo que se espera a un micro.
const OPENING: Duration = Duration::from_secs(5);
/// Hilos que ayudan al de audio, como mucho: con más, lo que tarda cada bloque ya no baja.
pub const HELPERS: usize = 3;

/// El motor es uno: las pruebas que lo usan, de una en una.
#[cfg(test)]
pub static ENGINE: Mutex<()> = Mutex::new(());

/// Qué equipo, y cómo. Sin nombre, o si ya no está, el de Windows.
#[derive(Clone, Default)]
pub struct Wish {
    pub device: Option<String>,
    /// Frames por segundo. Si no son los del equipo, los cambia Windows.
    pub rate: f64,
    /// Lo que se quiere pedir de cada vez, en segundos. Sin nada, lo menos que se pueda.
    pub period: Option<f64>,
}

/// Lo que se sabe del equipo en marcha.
#[derive(Clone, Copy)]
pub struct Format {
    pub channels: usize,
    /// Lo que se pide de cada vez, en frames.
    pub period: usize,
}

/// Quien hace el sonido.
pub trait Source {
    fn begin(&mut self, format: Format);
    /// Llena `out`, intercalado. `heard`, los frames que han sonado desde `begin` y a qué hora, si el equipo lo sabe.
    fn fill(&mut self, out: &mut [f32], heard: Option<(f64, f64)>);
}

type Error = Box<dyn std::error::Error + Send + Sync>;

/// Lo que se comparte con el hilo de audio mientras suena.
struct Running {
    wish: Arc<Mutex<Wish>>,
    /// Para lo que suena ahora: se cierra, o se abre otra vez con lo que diga `wish`.
    again: Arc<AtomicBool>,
    quit: Arc<AtomicBool>,
    orders: Sender<Order>,
    thread: Option<JoinHandle<()>>,
    _watch: Option<card::Watch>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.quit.store(true, Relaxed);
        self.again.store(true, Relaxed);
        let _ = self.thread.take().map(JoinHandle::join);
    }
}

#[derive(Default)]
pub struct Audio(Mutex<Option<Running>>);

fn locked<T>(x: &Mutex<T>) -> MutexGuard<'_, T> {
    x.lock().unwrap_or_else(|e| e.into_inner())
}

impl Audio {
    /// Se calla y suelta la memoria.
    pub fn close(&self) {
        *locked(&self.0) = None;
    }

    /// Empieza a sonar con un motor nuevo. `wish.rate` a 0, la frecuencia del equipo. Contesta la que ha quedado.
    pub fn open(&self, mut wish: Wish, shared: Shared, ring: impl Fn() + Send + 'static) -> Result<f64, Error> {
        let mut running = locked(&self.0);
        // El motor es uno: antes de hacer otro, tiene que haber acabado.
        *running = None;
        shared.clear();
        if wish.rate <= 0.0 {
            wish.rate = card::rate_of(wish.device.as_deref())?;
        }
        let rate = wish.rate;
        let (orders, inbox) = channel();
        let (again, quit, wish) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(wish)));
        let playing = Arc::new(Mutex::new(String::new()));
        let state = (wish.clone(), again.clone(), quit.clone(), playing.clone());
        let bell = bell(ring);
        let thread = thread::Builder::new().name("audio".into()).spawn(move || {
            let cores = thread::available_parallelism().map_or(1, usize::from);
            let player = Player::new(rate, shared, bell, inbox, trash(), HELPERS.min(cores / 4), card::hurry);
            run(Output { player, format: Format { channels: 2, period: 0 }, start: 0.0 }, state);
        })?;
        let _watch = watch(wish.clone(), again.clone(), playing).ok();
        *running = Some(Running { wish, again, quit, orders, thread: Some(thread), _watch });
        Ok(rate)
    }

    /// Cambia de equipo sin parar el motor.
    pub fn set_device(&self, device: Option<String>) {
        if let Some(r) = &*locked(&self.0) {
            locked(&r.wish).device = device;
            r.again.store(true, Relaxed);
        }
    }

    /// Abre un micro, o lo cierra con `None`. Vacío, el de Windows.
    pub fn set_input(&self, device: Option<String>) -> Result<(), Error> {
        let (orders, rate) = match &*locked(&self.0) {
            Some(r) => (r.orders.clone(), locked(&r.wish).rate),
            None => return Ok(()),
        };
        let Some(name) = device else { return Ok(orders.send(Order::Input(None))?) };
        let wish = Wish { device: (!name.is_empty()).then_some(name), rate, period: None };
        let (source, tap) = input::pipe();
        let (tell, opened) = sync_channel::<Result<(), String>>(1);
        thread::Builder::new().name("entrada".into()).spawn(move || {
            // Desenchufado, se espera a que vuelva o a que se elija otro.
            while !source.over() {
                let begun = tell.clone();
                if let Err(e) = card::listen(&wish, &source, move || drop(begun.try_send(Ok(())))) {
                    if tell.try_send(Err(e.to_string())).is_ok() {
                        return;
                    }
                    thread::sleep(RETRY);
                }
            }
        })?;
        opened.recv_timeout(OPENING)??;
        Ok(orders.send(Order::Input(Some(tap)))?)
    }
}

/// Los nombres de los equipos: las salidas o las entradas.
pub fn devices(input: bool) -> Vec<String> {
    card::devices(input)
}

/// Avisar a la página pasa por el hilo de la ventana, y el de audio no puede esperarlo.
fn bell(ring: impl Fn() + Send + 'static) -> Box<dyn Fn() + Send> {
    let (call, called) = sync_channel(1);
    let _ = thread::Builder::new().name("aviso".into()).spawn(move || called.iter().for_each(|()| ring()));
    Box::new(move || {
        let _ = call.try_send(());
    })
}

pub fn trash() -> Sender<Trash> {
    let (throw, thrown) = channel::<Trash>();
    thread::spawn(move || thrown.iter().for_each(drop));
    throw
}

/// Vuelve a empezar si el equipo que tocaría ahora es otro.
fn watch(wish: Arc<Mutex<Wish>>, again: Arc<AtomicBool>, playing: Arc<Mutex<String>>) -> card::Result<card::Watch> {
    let (tell, told) = channel();
    thread::spawn(move || {
        for () in &told {
            thread::sleep(SETTLE);
            while told.try_recv().is_ok() {}
            let device = locked(&wish).device.clone();
            if card::id_of(false, device.as_deref()).is_ok_and(|id| id != *locked(&playing)) {
                again.store(true, Relaxed);
            }
        }
    });
    let tell = Mutex::new(tell);
    card::Watch::new(Arc::new(move || {
        let _ = locked(&tell).send(());
    }))
}

type State = (Arc<Mutex<Wish>>, Arc<AtomicBool>, Arc<AtomicBool>, Arc<Mutex<String>>);

fn run(mut output: Output, (wish, again, quit, playing): State) {
    while !quit.load(Relaxed) {
        again.store(false, Relaxed);
        let now = locked(&wish).clone();
        *locked(&playing) = card::id_of(false, now.device.as_deref()).unwrap_or_default();
        if let Err(e) = card::play(&now, &mut output, &again) {
            eprintln!("audio: {e}");
            silence(&mut output, now.rate, &again);
        }
    }
}

/// Sin equipo, el tiempo sigue pasando: la página espera respuestas, y al enchufar uno se oye por donde vaya.
fn silence(output: &mut Output, rate: f64, stop: &AtomicBool) {
    const STEP: Duration = Duration::from_millis(10);
    let period = (rate / 100.0) as usize;
    let mut out = vec![0.0; 2 * period];
    Source::begin(output, Format { channels: 2, period });
    let since = Instant::now();
    let mut turn = 0;
    while !stop.load(Relaxed) && since.elapsed() < RETRY {
        Source::fill(output, &mut out, None);
        turn += 1;
        thread::sleep((STEP * turn).saturating_sub(since.elapsed()));
    }
}

/// Lo que se le da al equipo.
struct Output {
    player: Player,
    format: Format,
    /// El frame en que empezó este equipo.
    start: f64,
}

impl Source for Output {
    fn begin(&mut self, format: Format) {
        self.format = format;
        self.start = self.player.frame();
    }

    fn fill(&mut self, out: &mut [f32], heard: Option<(f64, f64)>) {
        let before = self.player.frame();
        self.player.render(out, self.format.channels);
        let now = seconds();
        // Recién abierto no sabe por dónde va: se oye lo que se acaba de pedir.
        let (heard, heard_at) = heard.map_or((before, now), |(frames, at)| (self.start + frames, at));
        self.player.tick(Clock { heard, heard_at, now, period: self.format.period as f64, ..Clock::default() });
    }
}
