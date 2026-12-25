//! Varios núcleos para un mismo bloque. Solo fuera de un navegador: ahí, el hilo de audio está solo.
//!
//! Entre un bloque y otro pasan pocos milisegundos: quien ayuda espera despierto un momento, y solo si no llega nada se duerme.

use std::cell::UnsafeCell;
use std::hint::spin_loop;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::{Acquire, Relaxed, Release, SeqCst}};
use std::thread::{self, JoinHandle, Thread};
use std::time::{Duration, Instant};

/// Lo que se espera despierto: más que lo que hay entre dos bloques seguidos de un mismo pedido de la tarjeta.
const AWAKE: Duration = Duration::from_micros(200);
/// Lo más que se duerme sin que nadie llame.
const NAP: Duration = Duration::from_secs(1);

/// Lo que hay que hacer con cada trozo. Prestado: vale mientras dura el reparto.
type Job<'a> = dyn Fn(usize) + Sync + 'a;

/// La puerta de cada reparto: su número arriba, si está abierta, y cuántos han entrado, abajo.
const ROUND: u64 = 1 << 32;
const OPEN: u64 = 1 << 31;

struct Shared {
    gate: AtomicU64,
    /// Con la puerta cerrada y nadie dentro, de quien reparte; si no, solo se lee.
    job: UnsafeCell<Option<(*const Job<'static>, usize)>>,
    /// El siguiente trozo por repartir.
    next: AtomicUsize,
    over: AtomicBool,
}
// SAFETY: `job` va detrás de `gate`, y lo que apunta se puede usar desde varios hilos.
unsafe impl Sync for Shared {}
unsafe impl Send for Shared {}

struct Helper {
    thread: Thread,
    asleep: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

pub struct Pool {
    shared: Arc<Shared>,
    helpers: Vec<Helper>,
}

impl Pool {
    /// `start` es lo primero que hace cada ayudante: subir su prioridad, por ejemplo.
    pub fn new(helpers: usize, start: fn()) -> Self {
        let shared = Arc::new(Shared { gate: AtomicU64::new(0), job: UnsafeCell::new(None), next: AtomicUsize::new(0), over: AtomicBool::new(false) });
        let helpers = (0..helpers).map(|_| {
            let asleep = Arc::new(AtomicBool::new(false));
            let (theirs, state) = (shared.clone(), asleep.clone());
            let handle = thread::Builder::new().name("ayudante".into()).spawn(move || {
                start();
                help(&theirs, &state);
            }).expect("no hay sitio para otro hilo");
            Helper { thread: handle.thread().clone(), asleep, handle: Some(handle) }
        }).collect();
        Pool { shared, helpers }
    }

    /// Hace `job(0)`, `job(1)`… hasta `count`, repartidos, y vuelve cuando están todos. De uno en uno: `&mut`.
    pub fn run(&mut self, count: usize, job: &Job<'_>) {
        if count <= 1 || self.helpers.is_empty() {
            return (0..count).for_each(job);
        }
        let s = &*self.shared;
        // SAFETY: la puerta está cerrada y vacía. Lo prestado vale hasta que se vuelva a cerrar, que es antes de volver.
        unsafe { *s.job.get() = Some((std::mem::transmute::<*const Job<'_>, *const Job<'static>>(job), count)) };
        s.next.store(0, Relaxed);
        let round = (s.gate.load(Relaxed) & !(ROUND - 1)).wrapping_add(ROUND);
        s.gate.store(round | OPEN, SeqCst);
        // Con dos trozos basta un ayudante.
        for h in self.helpers.iter().take(count - 1).filter(|h| h.asleep.load(SeqCst)) {
            h.thread.unpark();
        }
        work(s, job, count);
        // Está todo repartido: falta que acaben los que estén dentro.
        s.gate.fetch_and(!OPEN, Relaxed);
        while s.gate.load(Acquire) & (OPEN - 1) > 0 {
            spin_loop();
        }
    }
}

impl Drop for Pool {
    fn drop(&mut self) {
        self.shared.over.store(true, SeqCst);
        for h in &mut self.helpers {
            h.thread.unpark();
            let _ = h.handle.take().map(JoinHandle::join);
        }
    }
}

fn work(s: &Shared, job: &Job<'_>, count: usize) {
    loop {
        let i = s.next.fetch_add(1, Relaxed);
        if i >= count {
            return;
        }
        job(i);
    }
}

fn help(s: &Shared, asleep: &AtomicBool) {
    let mut seen = 0;
    let news = |seen: u64| {
        let gate = s.gate.load(SeqCst);
        (gate & OPEN != 0 && gate & !(ROUND - 1) != seen).then_some(gate)
    };
    while !s.over.load(SeqCst) {
        let mut found = news(seen);
        let since = Instant::now();
        while found.is_none() && since.elapsed() < AWAKE {
            spin_loop();
            found = news(seen);
        }
        let Some(gate) = found else {
            asleep.store(true, SeqCst);
            if news(seen).is_none() && !s.over.load(SeqCst) {
                thread::park_timeout(NAP);
            }
            asleep.store(false, SeqCst);
            continue;
        };
        // Otro ha entrado o salido a la vez, o se ha cerrado: se vuelve a mirar.
        if s.gate.compare_exchange_weak(gate, gate + 1, Acquire, Relaxed).is_err() {
            continue;
        }
        seen = gate & !(ROUND - 1);
        // SAFETY: estando dentro, quien reparte no lo toca ni deja de prestarlo.
        if let Some((job, count)) = unsafe { *s.job.get() } {
            work(s, unsafe { &*job }, count);
        }
        s.gate.fetch_sub(1, Release);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_piece_is_done_once_in_every_round() {
        let mut pool = Pool::new(3, || {});
        for round in 0..20_000 {
            let count = round % 9;
            let done: Vec<AtomicUsize> = (0..count).map(|_| AtomicUsize::new(0)).collect();
            pool.run(count, &|i| {
                done[i].fetch_add(1, Relaxed);
            });
            assert!(done.iter().all(|d| d.load(Relaxed) == 1), "vuelta {round}");
        }
    }

    #[test]
    fn helpers_that_fell_asleep_come_back() {
        let mut pool = Pool::new(2, || {});
        thread::sleep(Duration::from_millis(5));
        let who = std::sync::Mutex::new(std::collections::HashSet::new());
        let since = Instant::now();
        // Cada uno se queda en su trozo hasta que están los tres: con el equipo ocupado, despertar puede tardar.
        pool.run(3, &|_| {
            who.lock().unwrap().insert(thread::current().id());
            while who.lock().unwrap().len() < 3 && since.elapsed() < Duration::from_secs(5) {
                thread::sleep(Duration::from_millis(1));
            }
        });
        assert_eq!(who.into_inner().unwrap().len(), 3);
    }
}
