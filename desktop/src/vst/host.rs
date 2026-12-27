//! Los plugins puestos en la canción, vistos desde mudio: un proceso para cada uno. `Hosted` es para la página; `Link`, para el motor.

use super::guest::{Ask, Open, RUN, TELL};
use super::room::{Cue, Room, Song};
use dsp::guest::Guest;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Lo que se espera a que conteste, sin contar abrirlo.
const PATIENCE: Duration = Duration::from_secs(5);
/// Lo que se espera un bloque, en ms: más, y se sigue sin él hasta que lo tenga.
const LATE: u32 = 20;

pub struct Hosted {
    child: Child,
    to: Mutex<ChildStdin>,
    waiting: Arc<Mutex<HashMap<u32, Sender<String>>>>,
    next: AtomicU32,
}

/// Lo que cuenta un plugin, tal cual (`guest::Tell`), o nada si se ha cerrado sin que nadie lo pida.
pub type Heard = Box<dyn Fn(Option<&str>) + Send>;

impl Hosted {
    /// Lo pone en marcha. Cuando esté, lo dice por `heard`.
    pub fn open(mut open: Open, heard: Heard) -> Result<(Hosted, Link), String> {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        let when = std::time::SystemTime::UNIX_EPOCH.elapsed().map_or(0, |t| t.as_nanos());
        open.room = format!("mudio-{}-{}-{when}", std::process::id(), COUNT.fetch_add(1, Relaxed));
        open.mudio = std::process::id();
        let room = Room::create(&open.room).map_err(|e| e.to_string())?;
        let mut child = Command::new(program()?)
            .arg(RUN).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
        let (Some(mut to), Some(from)) = (child.stdin.take(), child.stdout.take()) else { return Err("sin tubería".into()) };
        let line = serde_json::to_string(&open).map_err(|e| e.to_string())?;
        writeln!(to, "{line}").map_err(|e| e.to_string())?;
        let waiting: Arc<Mutex<HashMap<u32, Sender<String>>>> = Arc::default();
        let alive = Arc::new(AtomicBool::new(true));
        let (answers, living) = (waiting.clone(), alive.clone());
        std::thread::spawn(move || {
            // Los plugins escriben lo que quieren: lo que no se entienda no corta la lectura.
            let mut from = BufReader::new(from);
            let mut line = Vec::new();
            while from.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
                let said = String::from_utf8_lossy(&line);
                if let Some((_, what)) = said.split_once(TELL) {
                    let what = what.trim_end();
                    match serde_json::from_str::<HashMap<String, (u32, String)>>(what).ok().and_then(|mut a| a.remove("Answer")) {
                        Some((n, text)) => drop(answers.lock().ok().and_then(|mut w| w.remove(&n)).map(|w| w.send(text))),
                        None => heard(Some(what)),
                    }
                }
                line.clear();
            }
            living.store(false, Relaxed);
            // A quien espere, que no espere más.
            if let Ok(mut w) = answers.lock() {
                w.clear();
            }
            heard(None);
        });
        Ok((Hosted { child, to: to.into(), waiting, next: AtomicU32::new(0) }, Link { room, alive, owed: false, patience: LATE }))
    }

    pub fn ask(&self, what: &Ask) -> Result<(), String> {
        let line = serde_json::to_string(what).map_err(|e| e.to_string())?;
        writeln!(self.to.lock().map_err(|e| e.to_string())?, "{line}").map_err(|e| e.to_string())
    }
    /// Le pide algo que tiene que contestar.
    pub fn answer(&self, what: impl FnOnce(u32) -> Ask) -> Result<String, String> {
        let (tx, answer) = channel();
        let n = self.next.fetch_add(1, Relaxed);
        self.waiting.lock().map_err(|e| e.to_string())?.insert(n, tx);
        self.ask(&what(n))?;
        answer.recv_timeout(PATIENCE).map_err(|_| "no contesta".into())
    }
}

/// Este mismo.
fn program() -> Result<std::path::PathBuf, String> {
    // En las pruebas, este es el de las pruebas.
    #[cfg(test)]
    if let Some(at) = std::env::var_os("MUDIO_APP") {
        return Ok(at.into());
    }
    std::env::current_exe().map_err(|e| e.to_string())
}

impl Drop for Hosted {
    fn drop(&mut self) {
        // Sin pedírselo: lo suyo ya está guardado, y los hay que se cuelgan al cerrarse.
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Por donde el motor lo hace sonar.
pub struct Link {
    room: Room,
    alive: Arc<AtomicBool>,
    /// Le queda un bloque por hacer que ya no se espera.
    owed: bool,
    patience: u32,
}

impl Link {
    /// Para cuando no corre prisa: espera cada bloque hasta esos milisegundos.
    pub fn patient(self, patience: u32) -> Self {
        Link { patience, ..self }
    }
}

impl Guest for Link {
    fn latency(&self) -> usize {
        self.room.latency()
    }
    fn play(&mut self, l: &mut [f32], r: &mut [f32], cues: &[Cue], song: Song) -> bool {
        if !self.alive.load(Relaxed) || (self.owed && !self.room.wait(0)) {
            return false;
        }
        self.room.send(l, r, cues, song);
        self.owed = !self.room.wait(self.patience);
        if self.owed {
            return false;
        }
        let [a, b] = self.room.made(l.len());
        l.copy_from_slice(a);
        r.copy_from_slice(b);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::super::*;
    use super::*;
    use std::time::Instant;

    /// Los de este equipo, en su proceso, con los plugins que haya: abrirlos, que suenen, lo que cuesta cada bloque y su estado.
    /// Pide el programa compilado: `MUDIO_APP=…/mudio.exe cargo test suenan_de_verdad -- --ignored --nocapture`.
    #[test]
    #[ignore = "depende de lo que haya instalado"]
    fn suenan_de_verdad() {
        for path in usual_folders().iter().flat_map(|f| find(f)) {
            for p in super::super::open(&path).unwrap() {
                let (tx, heard) = channel();
                let open = Open { path: path.clone(), class: p.id.clone(), room: String::new(), rate: 48000.0, state: String::new(), title: p.name.clone(), mudio: 0, offline: false };
                let began = Instant::now();
                let (hosted, mut link) = Hosted::open(open, Box::new(move |t| drop(tx.send(t.map(str::to_string))))).unwrap();
                let ready = heard.recv_timeout(Duration::from_secs(30)).unwrap().expect("se ha cerrado");
                println!("{}: {:?}, retraso {}, {}…", p.name, began.elapsed(), link.latency(), ready.chars().take(300).collect::<String>());
                let song = Song { playing: true, beats: 0.0, tempo: 120.0 };
                let (mut peak, mut times) = (0f32, Vec::new());
                for block in 0..2000 {
                    let phase = |i: usize| ((block * 128 + i) as f32 * 0.05).sin() * 0.5;
                    let mut l: [f32; 128] = std::array::from_fn(|i| if p.instrument { 0.0 } else { phase(i) });
                    let mut r = l;
                    let cues = [Cue::On { at: 0, id: 1, note: 60.0, velocity: 0.8 }];
                    let start = Instant::now();
                    assert!(link.play(&mut l, &mut r, if block == 10 && p.instrument { &cues } else { &[] }, song), "bloque {block}");
                    times.push(start.elapsed().as_secs_f64() * 1e6);
                    peak = l.iter().chain(&r).fold(peak, |m, x| m.max(x.abs()));
                    std::thread::sleep(Duration::from_micros(500));
                }
                times.sort_by(f64::total_cmp);
                println!("  pico {peak}, un bloque {:.0} µs, el 99 % en {:.0} µs, el peor {:.0} µs", times[1000], times[1980], times[1999]);
                assert!(peak > 0.01);
                let state = hosted.answer(Ask::State).unwrap();
                println!("  estado: {} bytes; mando 0 a la mitad: {:?}", state.len() / 2, hosted.answer(|n| Ask::Text(n, 0, 0.5)));
                hosted.ask(&Ask::Show(true)).unwrap();
                std::thread::sleep(Duration::from_secs(2));
                assert_eq!(hosted.answer(Ask::State).map(|s| s.len() > 8), Ok(true));
            }
        }
    }
}
