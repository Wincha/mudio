//! mudio como aplicación: una ventana del sistema con la misma página dentro. Todo lo de la música lo hace la página; aquí está
//! solo lo que un navegador haría de otra manera: permisos, archivos que abre el sistema, enlaces y cerrar sin perder nada.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod audio;
mod open;
#[cfg(windows)]
mod webview2;

use tauri::utils::config::Color;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const WINDOW: &str = "main";
/// El fondo del tema de fábrica: lo que se ve hasta que la página pinta.
const BACKGROUND: Color = Color(0x25, 0x1a, 0x30, 0xff);

/// La página ya puede abrir lo que se le mande.
#[tauri::command]
fn ready(window: WebviewWindow, waiting: tauri::State<open::Waiting>) {
    waiting.ready(&window);
}

/// La página ha guardado lo suyo.
#[tauri::command]
fn close(window: WebviewWindow) {
    let _ = window.destroy();
}

/// Empieza a sonar por la tarjeta que se llame así, o por la del sistema, y dice a qué frecuencia. La memoria con la que se habla
/// con el motor le llega a la página aparte. Donde no se puede, suena la página. `buffer`, en milisegundos.
#[tauri::command]
async fn audio_open(window: WebviewWindow, output: Option<String>, rate: Option<f64>, buffer: Option<f64>) -> Result<f64, String> {
    #[cfg(windows)]
    return webview2::open_audio(&window, output, rate, buffer).map_err(|e| e.to_string());
    #[cfg(not(windows))]
    {
        let _ = (window, output, rate, buffer);
        Err("solo en Windows".into())
    }
}

#[cfg(windows)]
#[tauri::command]
async fn audio_devices(input: bool) -> Vec<String> {
    audio::devices(input)
}

#[cfg(windows)]
#[tauri::command]
async fn audio_output(audio: tauri::State<'_, audio::Audio>, name: Option<String>) -> Result<(), String> {
    audio.set_device(name);
    Ok(())
}

/// Abre un micro, o lo cierra si no se dice cuál. Vacío, el del sistema.
#[cfg(windows)]
#[tauri::command]
async fn audio_input(audio: tauri::State<'_, audio::Audio>, name: Option<String>) -> Result<(), String> {
    audio.set_input(name).map_err(|e| e.to_string())
}

/// Lo que es de esta aplicación. Lo demás se abre en el navegador.
fn ours(url: &Url) -> bool {
    matches!(url.host_str(), Some("tauri.localhost")) || url.scheme() == "tauri" || matches!(url.scheme(), "blob" | "data" | "about")
        || (cfg!(debug_assertions) && url.host_str() == Some("localhost"))
}

fn create_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
        .title("mudio")
        .inner_size(1440.0, 900.0)
        .min_inner_size(360.0, 480.0)
        .background_color(BACKGROUND)
        .use_https_scheme(true)
        // Sin esto, soltar archivos en la página no llega a la página.
        .disable_drag_drop_handler()
        // En segundo plano la canción sigue: el transporte manda por delante lo que va a sonar.
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .on_navigation(|url| {
            if !ours(url) {
                open::in_browser(url);
            }
            ours(url)
        })
        .on_new_window(|url, _| {
            open::in_browser(&url);
            NewWindowResponse::Deny
        });
    #[cfg(windows)]
    let window = window.additional_browser_args(webview2::ARGS);
    let window = window.build()?;
    #[cfg(windows)]
    webview2::set_up(&window)?;
    let closing = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            // La página guarda, pregunta si está con algo a medias y llama a `close`. Si no contesta, se cierra sin ella.
            if closing.eval("dispatchEvent(new Event('desktop-close'))").is_ok() {
                api.prevent_close();
            }
        }
    });
    Ok(window)
}

fn main() {
    let app = tauri::Builder::default()
        // Abrir un segundo archivo lo lleva a la ventana que ya hay.
        .plugin(tauri_plugin_single_instance::init(|app, args, folder| {
            if let Some(window) = app.get_webview_window(WINDOW) {
                let _ = window.unminimize();
                let _ = window.set_focus();
                app.state::<open::Waiting>().add(&window, open::files(&args, folder.as_ref()));
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(open::Waiting::default());
    #[cfg(windows)]
    let app = app.manage(audio::Audio::default()).invoke_handler(tauri::generate_handler![ready, close, audio_open, audio_devices, audio_output, audio_input]);
    #[cfg(not(windows))]
    let app = app.invoke_handler(tauri::generate_handler![ready, close, audio_open]);
    app
        .setup(|app| {
            let window = create_window(app.handle())?;
            let args: Vec<String> = std::env::args().collect();
            app.state::<open::Waiting>().add(&window, open::files(&args, &std::env::current_dir()?));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("no se puede abrir la ventana")
        .run(|app, event| {
            // Así llegan en macOS los archivos que abre el sistema.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event
                && let Some(window) = app.get_webview_window(WINDOW)
            {
                app.state::<open::Waiting>().add(&window, urls.iter().filter_map(|u| u.to_file_path().ok()).collect());
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
