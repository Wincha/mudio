//! El sonido de la aplicación en Windows: el mismo motor de la página, pero compilado para el procesador y en un hilo suyo, que le
//! habla directamente a la tarjeta. Con la página comparte memoria (`shared.rs`); en los demás sistemas, suena la página.

mod input;
mod player;
mod shared;
mod wasapi;

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::mpsc::{Sender, channel, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

pub use shared::{BYTES, Shared};
pub use wasapi::Wish;

pub use player::Player;
use player::{Order, Trash};
use shared::Clock;
use wasapi::{Format, seconds};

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

type Error = Box<dyn std::error::Error + Send + Sync>;

/// Lo que se comparte con el hilo de audio mientras suena.
struct Running {
    wish: Arc<Mutex<Wish>>,
    /// Para lo que suena ahora: se cierra, o se abre otra vez con lo que diga `wish`.
    again: Arc<AtomicBool>,
    quit: Arc<AtomicBool>,
    orders: Sender<Order>,
    thread: Option<JoinHandle<()>>,
    _watch: Option<wasapi::Watch>,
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
            wish.rate = wasapi::rate_of(wish.device.as_deref())?;
        }
        let rate = wish.rate;
        let (orders, inbox) = channel();
        let (again, quit, wish) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(wish)));
        let playing = Arc::new(Mutex::new(String::new()));
        let state = (wish.clone(), again.clone(), quit.clone(), playing.clone());
        let bell = bell(ring);
        let thread = thread::Builder::new().name("audio".into()).spawn(move || {
            let cores = thread::available_parallelism().map_or(1, usize::from);
            let player = Player::new(rate, shared, bell, inbox, trash(), HELPERS.min(cores / 4), wasapi::hurry);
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
                if let Err(e) = wasapi::listen(&wish, &source, move || drop(begun.try_send(Ok(())))) {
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
    wasapi::devices(input)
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
fn watch(wish: Arc<Mutex<Wish>>, again: Arc<AtomicBool>, playing: Arc<Mutex<String>>) -> windows::core::Result<wasapi::Watch> {
    let (tell, told) = channel();
    thread::spawn(move || {
        for () in &told {
            thread::sleep(SETTLE);
            while told.try_recv().is_ok() {}
            let device = locked(&wish).device.clone();
            if wasapi::id_of(false, device.as_deref()).is_ok_and(|id| id != *locked(&playing)) {
                again.store(true, Relaxed);
            }
        }
    });
    let tell = Mutex::new(tell);
    wasapi::Watch::new(Arc::new(move || {
        let _ = locked(&tell).send(());
    }))
}

type State = (Arc<Mutex<Wish>>, Arc<AtomicBool>, Arc<AtomicBool>, Arc<Mutex<String>>);

fn run(mut output: Output, (wish, again, quit, playing): State) {
    while !quit.load(Relaxed) {
        again.store(false, Relaxed);
        let now = locked(&wish).clone();
        *locked(&playing) = wasapi::id_of(false, now.device.as_deref()).unwrap_or_default();
        if let Err(e) = wasapi::play(&now, &mut output, &again) {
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
    wasapi::Source::begin(output, Format { channels: 2, period });
    let since = Instant::now();
    let mut turn = 0;
    while !stop.load(Relaxed) && since.elapsed() < RETRY {
        wasapi::Source::fill(output, &mut out, None);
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

impl wasapi::Source for Output {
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
