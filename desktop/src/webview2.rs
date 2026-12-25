//! Lo de Windows: WebView2 es Chromium, y tiene ya todo lo que la página usa de Chrome. Falta contestar por él a los permisos y
//! darle los archivos como los daría un navegador, para que se pueda guardar encima.

use std::path::PathBuf;

use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_FILE_SYSTEM_HANDLE_PERMISSION_READ_WRITE, COREWEBVIEW2_PERMISSION_STATE_ALLOW, ICoreWebView2_23, ICoreWebView2Environment14,
    ICoreWebView2Settings3, ICoreWebView2_2,
};
use webview2_com::PermissionRequestedEventHandler;
use windows::Win32::Foundation::E_POINTER;
use windows::core::{HSTRING, Interface};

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
