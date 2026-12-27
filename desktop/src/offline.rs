//! Calcular un trozo de canción sin que suene, para exportarlo con sus plugins. Lo hace otro proceso, que es este mismo programa con
//! `RENDER`: el motor es uno por programa, y el de este está sonando. La página le manda los mismos mensajes que al otro.

use crate::audio::{Player, Shared, HELPERS, trash};
use crate::vst::guest::Open;
use crate::vst::host::Hosted;
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write, stderr, stdin, stdout};
use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::time::Duration;

const RENDER: &str = "--render";
/// Delante de por qué no ha podido ser. Lo demás que dice mientras son las partes hechas, de 0 a 1.
const FAILED: &str = "error ";
/// Lo que se espera a que se abra un plugin.
const OPENING: Duration = Duration::from_secs(60);
/// Lo que se espera a uno en cada bloque, en ms: aquí no corre prisa.
const PATIENT: u32 = 30_000;
/// Frames que se calculan entre aviso y aviso.
const STEP: usize = 8192;
/// Un parte que aquí no dice nada: lo que cuesta cada bloque. Como `REPORT.load`.
const LOAD: f64 = 5.0;

/// Un plugin de la canción.
#[derive(Serialize, Deserialize)]
pub struct Seated {
    /// Con el que lo conoce el motor.
    number: usize,
    path: PathBuf,
    class: String,
    state: String,
    name: String,
}
#[derive(Serialize, Deserialize)]
pub struct Order {
    rate: f64,
    frames: usize,
    plugins: Vec<Seated>,
}

/// Si este proceso está para eso, lo hace y se cierra.
pub fn render_if_asked() {
    if std::env::args_os().nth(1).as_deref() != Some(OsStr::new(RENDER)) {
        return;
    }
    let mut from = BufReader::new(stdin().lock());
    let mut line = String::new();
    let made = from.read_line(&mut line).map_err(|e| e.to_string())
        .and_then(|_| serde_json::from_str::<Order>(&line).map_err(|e| e.to_string()))
        .and_then(|order| render(&order, &mut from, |done| {
            // Sin nadie a quien decírselo, sobra seguir.
            if writeln!(stderr(), "{done}").is_err() {
                std::process::exit(1);
            }
        }));
    match made {
        Ok(bytes) => drop(stdout().write_all(&bytes)),
        Err(e) => drop(writeln!(stderr(), "{FAILED}{e}")),
    }
    std::process::exit(0);
}

/// Contesta los frames, cuántos números llevan los partes del motor, esos números y los dos lados, uno detrás de otro.
fn render(order: &Order, from: &mut impl Read, mut tell: impl FnMut(f64)) -> Result<Vec<u8>, String> {
    // Todos a la vez: cada uno se abre en su proceso.
    let (said, heard) = channel();
    let mut open = Vec::new();
    for (i, p) in order.plugins.iter().enumerate() {
        let said = said.clone();
        let what = Open {
            path: p.path.clone(), class: p.class.clone(), room: String::new(), rate: order.rate, state: p.state.clone(), title: p.name.clone(), mudio: 0, offline: true,
        };
        let (hosted, link) = Hosted::open(what, Box::new(move |s| drop(said.send((i, s.map(str::to_string)))))).map_err(|e| format!("{}: {e}", p.name))?;
        open.push((hosted, Some(link)));
    }
    let mut left = open.len();
    while left > 0 {
        let (i, said) = heard.recv_timeout(OPENING).map_err(|_| "un plugin no se abre")?;
        let p = &order.plugins[i];
        match said {
            Some(s) if s.starts_with("{\"Ready\"") => {
                if let Some(link) = open[i].1.take() {
                    dsp::guest::seat(p.number, link.patient(PATIENT));
                    left -= 1;
                }
            }
            Some(s) if s.starts_with("{\"Failed\"") => return Err(format!("{}: {s}", p.name)),
            None => return Err(format!("{}: se ha cerrado", p.name)),
            _ => {}
        }
    }

    let mut memory = vec![0.0f64; crate::audio::BYTES / 8];
    // SAFETY: dura más que el `Player`, y nadie más la toca.
    let shared = unsafe { Shared::new(memory.as_mut_ptr().cast()) };
    let (_orders, inbox) = channel();
    let cores = std::thread::available_parallelism().map_or(1, usize::from);
    let mut player = Player::new(order.rate, shared, Box::new(|| {}), inbox, trash(), HELPERS.min(cores / 2), || {});
    player.always_helped();

    let ring = shared.inbox();
    let mut words = Vec::new();
    while next_words(from, &mut words).map_err(|e| e.to_string())? {
        while !ring.push(&[&words]) {
            player.load();
        }
    }
    // Antes del primer bloque tiene que estar todo.
    while !player.load() {}

    let mut sides = [0, 1].map(|_| Vec::with_capacity(order.frames));
    let mut reports = Vec::new();
    let mut out = vec![0.0; 2 * STEP];
    while sides[0].len() < order.frames {
        let count = STEP.min(order.frames - sides[0].len());
        player.render(&mut out[..2 * count], 2);
        for [l, r] in out[..2 * count].as_chunks().0 {
            sides[0].push(*l);
            sides[1].push(*r);
        }
        take_reports(shared, &mut reports);
        while let Ok((i, said)) = heard.try_recv() {
            if said.is_none() {
                return Err(format!("{}: se ha cerrado", order.plugins[i].name));
            }
        }
        tell(sides[0].len() as f64 / order.frames as f64);
    }
    order.plugins.iter().for_each(|p| dsp::guest::leave(p.number));

    let mut bytes = Vec::with_capacity(8 * (2 + reports.len() + order.frames));
    for x in [order.frames as f64, reports.len() as f64].iter().chain(&reports) {
        bytes.extend(x.to_le_bytes());
    }
    for x in sides.iter().flatten() {
        bytes.extend(x.to_le_bytes());
    }
    Ok(bytes)
}

/// Un mensaje: el primer número dice cuántos son. `false`, si ya no hay más.
fn next_words(from: &mut impl Read, words: &mut Vec<f64>) -> std::io::Result<bool> {
    let mut size = [0; 8];
    match from.read_exact(&mut size) {
        Err(e) if e.kind() == ErrorKind::UnexpectedEof => return Ok(false),
        other => other?,
    }
    let count = f64::from_le_bytes(size) as usize;
    let mut bytes = vec![0; 8 * count.saturating_sub(1)];
    from.read_exact(&mut bytes)?;
    words.clear();
    words.push(count as f64);
    words.extend(bytes.as_chunks().0.iter().map(|b| f64::from_le_bytes(*b)));
    Ok(true)
}

/// Lo que ha contado el motor, como lo lee la página, menos lo que cuesta cada bloque.
fn take_reports(shared: Shared, to: &mut Vec<f64>) {
    let ring = shared.outbox();
    while ring.len() > 0 {
        let mut head = [0.0; 2];
        ring.peek(0, &mut head);
        let from = to.len();
        if head[1] != LOAD {
            to.resize(from + head[0] as usize, 0.0);
            ring.peek(0, &mut to[from..]);
        }
        ring.skip(head[0] as usize);
    }
}

pub mod commands {
    use super::{BufRead, BufReader, FAILED, Order, RENDER, Read, Write};
    use std::collections::HashMap;
    use std::process::{Child, ChildStdin, Command, Stdio};
    use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
    use std::sync::{Arc, Mutex};
    use tauri::async_runtime::spawn_blocking;
    use tauri::ipc::{InvokeBody, Request, Response};
    use tauri::{State, WebviewWindow};

    type Answer<T> = Result<T, String>;

    struct Render {
        child: Mutex<Child>,
        to: Mutex<Option<ChildStdin>>,
    }
    impl Render {
        fn kill(&self) {
            if let Ok(mut child) = self.child.lock() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    /// Los que se están calculando.
    #[derive(Default)]
    pub struct Renders(Mutex<HashMap<u32, Arc<Render>>>);
    impl Renders {
        fn get(&self, id: u32) -> Answer<Arc<Render>> {
            self.0.lock().map_err(|e| e.to_string())?.get(&id).cloned().ok_or("no está".into())
        }
        fn end(&self, id: u32) {
            let gone = self.0.lock().ok().and_then(|mut all| all.remove(&id));
            if let Some(r) = gone {
                r.kill();
            }
        }
        /// Se ha recargado la página: nadie los espera.
        pub fn clear(&self) {
            let all = self.0.lock().map(|mut a| std::mem::take(&mut *a)).unwrap_or_default();
            all.values().for_each(|r| r.kill());
        }
    }

    /// Empieza uno. Contesta su número.
    #[tauri::command]
    pub async fn render_open(renders: State<'_, Renders>, order: Order) -> Answer<u32> {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        let me = std::env::current_exe().map_err(|e| e.to_string())?;
        let mut child = Command::new(me).arg(RENDER).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
        let mut to = child.stdin.take().ok_or("sin tubería")?;
        writeln!(to, "{}", serde_json::to_string(&order).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let id = COUNT.fetch_add(1, Relaxed);
        renders.0.lock().map_err(|e| e.to_string())?.insert(id, Arc::new(Render { child: child.into(), to: Some(to).into() }));
        Ok(id)
    }

    /// Más mensajes para su motor, tal cual, con su número en la cabecera `render`.
    #[tauri::command]
    pub async fn render_feed(renders: State<'_, Renders>, request: Request<'_>) -> Answer<()> {
        let InvokeBody::Raw(words) = request.body() else { return Err("sin contenido".into()) };
        let id = request.headers().get("render").and_then(|x| x.to_str().ok()?.parse().ok()).ok_or("sin número")?;
        let (render, words) = (renders.get(id)?, words.clone());
        // Mientras abre los plugins no lee.
        spawn_blocking(move || match &mut *render.to.lock().map_err(|e| e.to_string())? {
            // Si se ha cerrado, `render_run` dirá por qué.
            Some(to) => {
                let _ = to.write_all(&words);
                Ok(())
            }
            None => Err("ya ha empezado".into()),
        }).await.map_err(|e| e.to_string())?
    }

    /// Ya está todo: lo calcula y lo contesta. Lo que lleva hecho lo dice con el evento `render`.
    #[tauri::command]
    pub async fn render_run(window: WebviewWindow, renders: State<'_, Renders>, id: u32) -> Answer<Response> {
        let render = renders.get(id)?;
        let made = spawn_blocking(move || {
            let (out, said) = {
                let mut child = render.child.lock().map_err(|e| e.to_string())?;
                (child.stdout.take(), child.stderr.take())
            };
            let (Some(mut out), Some(said)) = (out, said) else { return Err("ya ha empezado".to_string()) };
            render.to.lock().map_err(|e| e.to_string())?.take();
            let listen = std::thread::spawn(move || {
                let mut why = None;
                for line in BufReader::new(said).lines().map_while(Result::ok) {
                    if let Some(e) = line.strip_prefix(FAILED) {
                        why = Some(e.to_string());
                    } else if let Ok(done) = line.parse::<f64>() {
                        let _ = window.eval(format!("dispatchEvent(new CustomEvent('render', {{ detail: {{ id: {id}, done: {done} }} }}))"));
                    }
                }
                why
            });
            let mut bytes = Vec::new();
            out.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            let why = listen.join().ok().flatten();
            if bytes.is_empty() { Err(why.unwrap_or("el cálculo se ha cerrado".into())) } else { Ok(bytes) }
        }).await.map_err(|e| e.to_string())?;
        renders.end(id);
        made.map(Response::new)
    }

    #[tauri::command]
    pub async fn render_cancel(renders: State<'_, Renders>, id: u32) -> Answer<()> {
        renders.end(id);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lo_calculado_es_lo_que_se_manda_con_sus_partes() {
        let _one = crate::audio::ENGINE.lock();
        // Un canal con un sample de un segundo a 0,5 y una nota a los 100 frames, larga.
        let sample = vec![0.5f32; 48000];
        let mut words: Vec<f64> = Vec::new();
        let mut send = |to: f64, kind: f64, numbers: &[f64]| {
            words.extend([(3 + numbers.len()) as f64, to, kind]);
            words.extend(numbers);
        };
        send(0.0, dsp::host::OPEN as f64, &[8.0]);
        send(0.0, 64.0, &[0.0, 4.0 * 48000.0, 48000.0, 48000.0, 1.0]);
        for part in sample.chunks(20000) {
            let pairs: Vec<f64> = part.chunks(2).map(|p| f64::from_bits(u64::from(p[0].to_bits()) | u64::from(p[1].to_bits()) << 32)).collect();
            send(0.0, 65.0, &pairs);
        }
        let at = 100.0 / 48000.0;
        send(0.0, 0.0, &[f64::NAN, at, 60.0, 9.0, 60.0, 60.0, 1.0, 0.0, 9.0, f64::INFINITY, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
        let bytes: Vec<u8> = words.iter().flat_map(|x| x.to_le_bytes()).collect();
        let order = Order { rate: 48000.0, frames: 20001, plugins: Vec::new() };
        let mut told = Vec::new();
        let made = render(&order, &mut &bytes[..], |x| told.push(x)).unwrap();
        assert_eq!((told.len(), told.last()), (3, Some(&1.0)));
        let number = |i: usize| f64::from_le_bytes(made[8 * i..8 * i + 8].try_into().unwrap());
        assert_eq!(number(0), 20001.0);
        let sound: Vec<f32> = made[8 * (2 + number(1) as usize)..].as_chunks().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        assert_eq!(sound.len(), 2 * 20001);
        for side in sound.chunks(20001) {
            assert!(side[..100].iter().all(|x| *x == 0.0), "antes de la nota");
            assert!(side[1000..].iter().all(|x| *x > 0.1), "desde la nota");
        }
        // Un proyecto con un plugin que no se abre lo dice con su nombre.
        let order = Order { plugins: vec![Seated { number: 1, path: "no-hay.vst3".into(), class: String::new(), state: String::new(), name: "Ese".into() }], ..order };
        assert!(render(&order, &mut &bytes[..], |_| {}).unwrap_err().starts_with("Ese"));
    }
}
