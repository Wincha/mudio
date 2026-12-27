//! El proceso que lleva un plugin: lo abre, lo hace sonar cuando el motor deja un bloque, y tiene su ventana. Habla con mudio por la
//! entrada y la salida, una línea por cosa: lo que le piden (`Ask`) y lo que cuenta (`Tell`).

use super::com::{IPlugFrame, IPlugView, IPlugViewContentScaleSupport, OK, ViewRect, id_of};
use super::objects::{Frame, Said, lend};
use super::plugin::{Knob, Plugin, Voice};
use super::room::{Cue, MAX_BLOCK, Room, Song};
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::{OsStr, c_void};
use std::io::{BufRead, stdin};
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::System::Diagnostics::Debug::{SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX, SetErrorMode};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Ole::OleInitialize;
use windows::Win32::System::Threading::AvSetMmThreadCharacteristicsW;
use windows::Win32::UI::HiDpi::{AdjustWindowRectExForDpi, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForWindow, SetProcessDpiAwarenessContext};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{HSTRING, Interface, w};

pub const RUN: &str = "--run-plugin";
/// Delante de lo que se cuenta: los plugins también escriben por la salida.
pub const TELL: &str = "mudio-plugin:";
/// Cada cuánto se mira, con su ventana abierta, lo que se ha movido y quién está delante.
const LOOK: u32 = 50;
const CLASS: windows::core::PCWSTR = w!("mudio-plugin");
/// Ha llegado algo.
const WAKE: u32 = WM_APP + 1;

/// Lo primero que se le dice.
#[derive(Serialize, Deserialize)]
pub struct Open {
    pub path: PathBuf,
    pub class: String,
    pub room: String,
    pub rate: f64,
    pub state: String,
    pub title: String,
    /// El proceso de mudio: con él delante, la ventana del plugin se queda encima.
    pub mudio: u32,
    /// Para calcular, y no para oírlo: sin prisa y sin ventana.
    pub offline: bool,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub enum Ask {
    /// Enseña su ventana, o la quita.
    Show(bool),
    /// Mueve un mando.
    Set(u32, f64),
    Restore(String),
    /// Lo que se contesta lleva el mismo número.
    State(u32),
    Text(u32, u32, f64),
}

#[derive(Debug, Serialize)]
pub enum Tell {
    Ready { knobs: Vec<Knob>, window: bool },
    Failed(String),
    /// Han cambiado sus mandos o sus valores.
    Knobs(Vec<Knob>),
    /// Su retraso ha podido cambiar: hay que volver a decirle al motor su número.
    Latency,
    /// Se ha cogido un mando en su ventana, se ha movido o se ha soltado.
    Held(u32),
    Moved(u32, f64),
    Left(u32),
    /// Han cerrado su ventana.
    Closed,
    Answer(u32, String),
}

fn tell(what: &Tell) {
    println!("{TELL}{}", serde_json::to_string(what).unwrap_or_default());
}

pub fn to_hex(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 16] = b"0123456789abcdef";
    bytes.iter().flat_map(|b| [b >> 4, b & 15]).map(|x| LETTERS[x as usize] as char).collect()
}
pub fn from_hex(text: &str) -> Vec<u8> {
    let digit = |x: u8| char::from(x).to_digit(16).unwrap_or(0) as u8;
    text.as_bytes().as_chunks::<2>().0.iter().map(|p| digit(p[0]) << 4 | digit(p[1])).collect()
}

struct Guest {
    plugin: Plugin,
    voice: Arc<Mutex<Voice>>,
    room: Room,
    asked: Receiver<Ask>,
    /// Lo que ha movido la canción, para su ventana.
    moved: Arc<Mutex<HashMap<u32, f64>>>,
    /// Lo que ha pedido cambiar, para cuando acabe de pedirlo.
    flags: Rc<Cell<i32>>,
    window: HWND,
    /// Con lo que se le presta: los hay que no lo cuentan.
    view: RefCell<Option<(IPlugView, IPlugFrame)>>,
    mudio: u32,
}

thread_local! {
    static GUEST: RefCell<Option<Rc<Guest>>> = const { RefCell::new(None) };
}
fn guest() -> Option<Rc<Guest>> {
    GUEST.with_borrow(Option::clone)
}

/// Si este proceso está para llevar un plugin, lo lleva hasta que se cierre mudio.
pub fn run_if_asked() {
    if std::env::args_os().nth(1).as_deref() != Some(OsStr::new(RUN)) {
        return;
    }
    if let Err(e) = run() {
        tell(&Tell::Failed(e));
    }
    std::process::exit(0);
}

fn run() -> Result<(), String> {
    let mut lines = stdin().lock().lines();
    let open: Open = serde_json::from_str(&lines.next().ok_or("sin nada que abrir")?.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    drop(lines);
    // SAFETY: es el hilo principal de un proceso que solo hace esto.
    unsafe {
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        // Como COM, y además deja soltar archivos en su ventana.
        let _ = OleInitialize(None);
    }
    let window = create_window(&open.title).map_err(|e| e.to_string())?;
    let (ask, asked) = channel();
    let handle = window.0 as isize;
    let wake = move || {
        // SAFETY: a una ventana de este proceso.
        let _ = unsafe { PostMessageW(Some(HWND(handle as *mut c_void)), WAKE, WPARAM(0), LPARAM(0)) };
    };
    std::thread::spawn(move || {
        for line in stdin().lock().lines().map_while(Result::ok) {
            if let Ok(what) = serde_json::from_str(&line) && ask.send(what).is_ok() {
                wake();
            }
        }
        // Se ha cerrado mudio. Sin despedirse: el plugin puede estar atascado.
        std::process::exit(0);
    });
    let factory = super::load(&open.path)?;
    let class = id_of(&open.class).ok_or("no se entiende cuál")?;
    let flags = Rc::new(Cell::new(0));
    let changed = flags.clone();
    let said = move |what| match what {
        Said::Begin(id) => tell(&Tell::Held(id)),
        Said::Edit(id, value) => tell(&Tell::Moved(id, value)),
        Said::End(id) => tell(&Tell::Left(id)),
        Said::Restart(f) => {
            changed.set(changed.get() | f);
            wake();
        }
    };
    // SAFETY: la fábrica acaba de salir del archivo, y todo se llama desde este hilo.
    let (plugin, voice) = unsafe { Plugin::new(&factory, &class, open.rate, &from_hex(&open.state), open.offline, said)? };
    let [ours, theirs] = [Room::open(&open.room), Room::open(&open.room)].map(|r| r.map_err(|e| e.to_string()));
    let (room, theirs) = (ours?, theirs?);
    room.set_latency(plugin.latency());
    let voice = Arc::new(Mutex::new(voice));
    let moved = Arc::default();
    let (sound, moves) = (voice.clone(), Arc::clone(&moved));
    std::thread::spawn(move || play(theirs, &sound, &moves, open.offline));
    let has_window = !open.offline && plugin.view().is_some();
    let knobs = plugin.knobs();
    GUEST.set(Some(Rc::new(Guest { plugin, voice, room, asked, moved, flags, window, view: RefCell::default(), mudio: open.mudio })));
    tell(&Tell::Ready { knobs, window: has_window });
    wake();
    let mut message = MSG::default();
    // SAFETY: el bucle de siempre.
    unsafe {
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
    Ok(())
}

/// El hilo de audio.
fn play(mut room: Room, voice: &Mutex<Voice>, moved: &Mutex<HashMap<u32, f64>>, offline: bool) {
    // SAFETY: solo sube la prioridad de este hilo.
    if !offline {
        unsafe {
            let _ = AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut 0);
        }
    }
    loop {
        room.serve(|input: &[[f32; MAX_BLOCK]; 2], output, frames, cues, song: Song| {
            if let Ok(mut voice) = voice.lock() {
                voice.play(input, output, frames, cues, song);
            }
            for cue in cues {
                if let Cue::Knob { id, value, .. } = *cue {
                    let _ = moved.lock().map(|mut m| m.insert(id, f64::from(value)));
                }
            }
        });
    }
}

impl Guest {
    fn wake(&self) {
        self.catch_up();
        while let Ok(what) = self.asked.try_recv() {
            match what {
                Ask::Show(on) => self.show(on),
                Ask::Set(id, value) => self.plugin.set(id, value, true),
                Ask::Restore(state) => {
                    self.plugin.restore(&from_hex(&state));
                    tell(&Tell::Knobs(self.plugin.knobs()));
                }
                Ask::State(n) => tell(&Tell::Answer(n, to_hex(&self.plugin.state()))),
                Ask::Text(n, id, value) => tell(&Tell::Answer(n, self.plugin.text(id, value))),
            }
        }
        /// Se ha recargado, han cambiado sus entradas o su retraso; o los valores o los nombres de sus mandos.
        const AGAIN: i32 = 1 | 2 | 8;
        const KNOBS: i32 = 4 | 16;
        let flags = self.flags.take();
        if flags & AGAIN != 0 {
            let still = self.voice.lock();
            self.plugin.restart();
            self.room.set_latency(self.plugin.latency());
            drop(still);
            tell(&Tell::Latency);
        }
        if flags & (KNOBS | 1) != 0 {
            tell(&Tell::Knobs(self.plugin.knobs()));
        }
    }

    /// Pone en sus mandos lo que ha movido la canción: solo lo último de cada uno.
    fn catch_up(&self) {
        let last = self.moved.lock().map(|mut m| std::mem::take(&mut *m)).unwrap_or_default();
        for (id, value) in last {
            self.plugin.set(id, value, false);
        }
    }

    fn show(&self, on: bool) {
        // SAFETY: la ventana es suya, y la vista, del plugin, se usa como manda VST 3.
        unsafe {
            if !on {
                let _ = ShowWindow(self.window, SW_HIDE);
                let _ = KillTimer(Some(self.window), 1);
                if let Some((view, _frame)) = self.view.take() {
                    view.set_frame(std::ptr::null_mut());
                    view.removed();
                }
                return;
            }
            if self.view.borrow().is_none() {
                let Some(view) = self.plugin.view().filter(|v| v.supports(c"HWND".as_ptr()) == OK) else { return tell(&Tell::Closed) };
                if let Ok(scale) = view.cast::<IPlugViewContentScaleSupport>() {
                    scale.set_scale(GetDpiForWindow(self.window) as f32 / 96.0);
                }
                let frame: IPlugFrame = Frame(Box::new(|size| if let Some(g) = guest() { g.fit(size) })).into();
                view.set_frame(lend(&frame));
                let resizable = view.can_resize() == OK;
                let style = WS_CAPTION | WS_SYSMENU | WS_CLIPCHILDREN | if resizable { WS_THICKFRAME } else { WINDOW_STYLE(0) };
                SetWindowLongPtrW(self.window, GWL_STYLE, style.0 as isize);
                let mut size = ViewRect::default();
                view.size(&mut size);
                *self.view.borrow_mut() = Some((view.clone(), frame));
                self.fit(size);
                if view.attached(self.window.0, c"HWND".as_ptr()) != OK {
                    self.view.take();
                    return tell(&Tell::Closed);
                }
                // Los hay que hasta entonces no saben lo que miden.
                view.size(&mut size);
                self.fit(size);
                SetTimer(Some(self.window), 1, LOOK, None);
            }
            let _ = ShowWindow(self.window, SW_SHOW);
            let _ = SetForegroundWindow(self.window);
        }
    }

    /// Da a la ventana el tamaño que pide el plugin.
    fn fit(&self, size: ViewRect) {
        let (width, height) = (size.right - size.left, size.bottom - size.top);
        let mut all = RECT { left: 0, top: 0, right: width, bottom: height };
        // SAFETY: la ventana es suya.
        unsafe {
            let style = WINDOW_STYLE(GetWindowLongPtrW(self.window, GWL_STYLE) as u32);
            let more = WINDOW_EX_STYLE(GetWindowLongPtrW(self.window, GWL_EXSTYLE) as u32);
            let _ = AdjustWindowRectExForDpi(&mut all, style, false, more, GetDpiForWindow(self.window));
            let _ = SetWindowPos(self.window, None, 0, 0, all.right - all.left, all.bottom - all.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        }
        self.sized();
    }

    /// La ventana mide otra cosa: se lo dice al plugin.
    fn sized(&self) {
        let view = self.view.borrow().clone();
        let Some((view, _)) = view else { return };
        let mut inside = RECT::default();
        // SAFETY: igual.
        unsafe {
            let _ = GetClientRect(self.window, &mut inside);
            if inside.right > 0 {
                view.on_size(&mut ViewRect { left: 0, top: 0, right: inside.right, bottom: inside.bottom });
            }
        }
    }

    /// Encima de mudio mientras mudio, él u otro plugin estén delante; si no, donde le toque.
    fn look(&self) {
        self.catch_up();
        // SAFETY: solo pregunta, y mueve la suya.
        unsafe {
            let front = GetForegroundWindow();
            let mut process = 0;
            GetWindowThreadProcessId(front, Some(&mut process));
            let mut name = [0; 32];
            let length = GetClassNameW(front, &mut name) as usize;
            let above = process == self.mudio || process == std::process::id() || name[..length] == *CLASS.as_wide();
            let is = GetWindowLongPtrW(self.window, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 != 0;
            if above != is {
                let place = if above { HWND_TOPMOST } else { HWND_NOTOPMOST };
                let _ = SetWindowPos(self.window, Some(place), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
    }
}

fn create_window(title: &str) -> windows::core::Result<HWND> {
    // SAFETY: una ventana como cualquiera, de este hilo.
    unsafe {
        let module = GetModuleHandleW(None)?.into();
        let class = WNDCLASSW { lpfnWndProc: Some(on_message), hInstance: module, lpszClassName: CLASS, hCursor: LoadCursorW(None, IDC_ARROW)?, ..Default::default() };
        RegisterClassW(&class);
        CreateWindowExW(WINDOW_EX_STYLE(0), CLASS, &HSTRING::from(title), WS_CAPTION | WS_SYSMENU | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, 400, 300, None, None, Some(module), None)
    }
}

extern "system" fn on_message(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    let guest = guest();
    match (message, guest) {
        (WAKE, Some(g)) => g.wake(),
        (WM_TIMER, Some(g)) if w.0 == 1 => g.look(),
        (WM_SIZE, Some(g)) => g.sized(),
        (WM_CLOSE, Some(g)) => {
            g.show(false);
            tell(&Tell::Closed);
        }
        // SAFETY: lo que no es nuestro, al sistema.
        _ => return unsafe { DefWindowProcW(window, message, w, l) },
    }
    LRESULT(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_estado_pasa_como_texto() {
        let bytes: Vec<u8> = (0..=255).collect();
        assert_eq!(from_hex(&to_hex(&bytes)), bytes);
        assert_eq!(to_hex(&[0, 171]), "00ab");
    }
}
