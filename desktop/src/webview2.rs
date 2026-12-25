//! Lo de Windows: WebView2 es Chromium, y tiene ya todo lo que la página usa de Chrome. Falta contestar por él a los permisos y
//! darle los archivos como los daría un navegador, para que se pueda guardar encima.

use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::mpsc::channel;

use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_FILE_SYSTEM_HANDLE_PERMISSION_READ_WRITE, COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE,
    ICoreWebView2_17, ICoreWebView2_2, ICoreWebView2_23, ICoreWebView2Environment12, ICoreWebView2Environment14, ICoreWebView2Settings3,
    ICoreWebView2SharedBuffer,
};
use webview2_com::PermissionRequestedEventHandler;
use windows::Win32::Foundation::E_POINTER;
use windows::core::{HSTRING, Interface, w};

use crate::audio::{self, Shared};

/// Las primeras son las que pondría Tauri. La música no espera a un clic, y la ventana tapada o escondida no se frena.
pub const ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required \
    --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

pub fn set_up(window: &WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| unsafe {
        let set = || -> windows::core::Result<()> {
            let core = webview.controller().CoreWebView2()?;
            if !cfg!(debug_assertions) {
                // Recargar, imprimir, buscar en la página…: son del navegador, y sus teclas son de mudio.
                core.Settings()?.cast::<ICoreWebView2Settings3>()?.SetAreBrowserAcceleratorKeysEnabled(false)?;
            }
            // Micro, MIDI y archivos: quien instala la aplicación ya ha dicho que sí. La página es siempre la suya (`ours`).
            let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| args.ok_or(E_POINTER)?.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)));
            core.add_PermissionRequested(&handler, &mut 0)
        };
        if let Err(e) = set() {
            eprintln!("{e}");
        }
    })
}

thread_local! {
    /// La memoria que se comparte con la página, en el hilo de la ventana. Una para siempre: al recargar, la recibe la página nueva.
    static MEMORY: RefCell<Option<ICoreWebView2SharedBuffer>> = const { RefCell::new(None) };
}

/// Dónde está esa memoria. Con `post`, además se la da a la página.
fn memory(window: &WebviewWindow, post: bool) -> Result<Shared, Box<dyn std::error::Error + Send + Sync>> {
    let (tell, told) = channel();
    window.with_webview(move |webview| unsafe {
        let get = || -> windows::core::Result<usize> {
            let core = webview.controller().CoreWebView2()?;
            MEMORY.with_borrow_mut(|memory| {
                if memory.is_none() {
                    let environment = core.cast::<ICoreWebView2_2>()?.Environment()?.cast::<ICoreWebView2Environment12>()?;
                    *memory = Some(environment.CreateSharedBuffer(audio::BYTES as u64)?);
                }
                let buffer = memory.as_ref().ok_or(E_POINTER)?;
                if post {
                    core.cast::<ICoreWebView2_17>()?.PostSharedBufferToScript(buffer, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, &HSTRING::new())?;
                }
                let mut at = std::ptr::null_mut();
                buffer.Buffer(&mut at)?;
                Ok(at as usize)
            })
        };
        let _ = tell.send(get());
    })?;
    // SAFETY: es de ese tamaño, y no se suelta hasta que se cierra el programa, que calla antes el audio.
    Ok(unsafe { Shared::new(told.recv()?? as *mut u8) })
}

pub fn open_audio(window: &WebviewWindow, output: Option<String>, rate: Option<f64>, buffer: Option<f64>) -> Result<f64, Box<dyn std::error::Error + Send + Sync>> {
    // Por si en algún equipo no va bien.
    if std::env::var_os("MUDIO_WEB_AUDIO").is_some() {
        return Err("apagado con MUDIO_WEB_AUDIO".into());
    }
    let audio = window.state::<audio::Audio>();
    // Callado, nadie está usando la memoria.
    audio.close();
    let shared = memory(window, false)?;
    let page = window.clone();
    let wish = audio::Wish { device: output, rate: rate.unwrap_or(0.0), period: buffer.map(|ms| ms / 1000.0) };
    let rate = audio.open(wish, shared, move || {
        // La página está esperando: con saberlo le basta.
        let _ = page.with_webview(|webview| unsafe {
            let _ = webview.controller().CoreWebView2().and_then(|core| core.PostWebMessageAsString(w!("audio")));
        });
    })?;
    // Ya vacía: lo que escriba la página a partir de ahora es para este motor.
    memory(window, true)?;
    Ok(rate)
}

/// La página lo recibe en `chrome.webview`, como un archivo elegido por el usuario.
pub fn send_file(window: &WebviewWindow, file: PathBuf) {
    let _ = window.with_webview(move |webview| unsafe {
        let send = || -> windows::core::Result<()> {
            let core = webview.controller().CoreWebView2()?;
            let environment = core.cast::<ICoreWebView2_2>()?.Environment()?.cast::<ICoreWebView2Environment14>()?;
            let handle = environment.CreateWebFileSystemFileHandle(&HSTRING::from(file.as_os_str()), COREWEBVIEW2_FILE_SYSTEM_HANDLE_PERMISSION_READ_WRITE)?;
            let (mut items, mut objects) = ([Some(handle.cast()?)], None);
            environment.CreateObjectCollection(items.len() as u32, items.as_mut_ptr(), &mut objects)?;
            let objects = objects.ok_or(E_POINTER)?;
            core.cast::<ICoreWebView2_23>()?.PostWebMessageAsJsonWithAdditionalObjects(&HSTRING::from(r#"{"open":true}"#), &objects)
        };
        if let Err(e) = send() {
            eprintln!("{e}");
        }
    });
}
