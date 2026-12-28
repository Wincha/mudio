//! mudio como aplicación: una ventana del sistema con la misma página dentro. Todo lo de la música lo hace la página; aquí está
//! solo lo que un navegador haría de otra manera: permisos, archivos que abre el sistema, enlaces y cerrar sin perder nada.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(any(windows, target_os = "linux"))]
mod audio;
#[cfg(any(not(windows), test))]
mod files;
#[cfg(windows)]
mod offline;
#[cfg(any(not(windows), test))]
mod midi;
mod open;
#[cfg(target_os = "linux")]
mod system;
#[cfg(windows)]
mod vst;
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
    #[cfg(target_os = "linux")]
    {
        use audio::remote;
        let audio = window.state::<audio::Audio>();
        // Callado, nadie está usando la memoria.
        audio.close();
        let wish = audio::Wish { device: output, rate: rate.unwrap_or(0.0), period: buffer.map(|ms| ms / 1000.0) };
        audio.open(wish, remote::memory(), remote::ring).map_err(|e| e.to_string())
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (window, output, rate, buffer);
        Err("aquí suena la página".into())
    }
}

/// Lo que la página le manda al motor: mensajes enteros, seguidos. Si no caben, dice que no.
#[cfg(target_os = "linux")]
#[tauri::command]
fn audio_send(request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("sin contenido".into()) };
    Ok(audio::remote::take(audio::remote::memory(), bytes))
}

/// Y lo que el motor le cuenta. Espera a que haya algo.
#[cfg(target_os = "linux")]
#[tauri::command]
async fn audio_hear(seen: u32) -> Result<tauri::ipc::Response, String> {
    let told = tauri::async_runtime::spawn_blocking(move || audio::remote::tell(audio::remote::memory(), seen));
    told.await.map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[cfg(any(windows, target_os = "linux"))]
#[tauri::command]
async fn audio_devices(input: bool) -> Vec<String> {
    audio::devices(input)
}

#[cfg(any(windows, target_os = "linux"))]
#[tauri::command]
async fn audio_output(audio: tauri::State<'_, audio::Audio>, name: Option<String>) -> Result<(), String> {
    audio.set_device(name);
    Ok(())
}

/// Si a cada bloque ayudan otros núcleos: cuando pesa, siempre o nunca.
#[cfg(any(windows, target_os = "linux"))]
#[tauri::command]
fn audio_cores(mode: u8) {
    audio::player::CORES.store(mode, std::sync::atomic::Ordering::Relaxed);
}

/// Abre un micro, o lo cierra si no se dice cuál. Vacío, el del sistema.
#[cfg(any(windows, target_os = "linux"))]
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
        .on_document_title_changed(|window, title| drop(window.set_title(&title)))
        .on_new_window(|url, _| {
            open::in_browser(&url);
            NewWindowResponse::Deny
        });
    #[cfg(windows)]
    let window = window.additional_browser_args(webview2::ARGS);
    // Sin esto, una barra blanca sobre una aplicación oscura. Transparente, toma el fondo de la ventana.
    #[cfg(target_os = "macos")]
    let window = window.theme(Some(tauri::Theme::Dark)).title_bar_style(tauri::TitleBarStyle::Transparent);
    // Lo que se descarga va a la carpeta de descargas. En macOS, sin decirlo, a ninguna.
    #[cfg(not(windows))]
    let window = window.on_download(|_, _| true);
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

/// Un AppImage lleva dentro los complementos de sonido (GStreamer), y cada vez está en otra ruta: los revisaría todos en cada
/// arranque, unos 8 s. Con enlaces que no cambian de sitio, solo la primera vez.
#[cfg(target_os = "linux")]
fn settle_plugins() -> std::io::Result<()> {
    use std::{env, fs, path::PathBuf};
    const PATHS: [&str; 2] = ["GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_PATH_1_0"];
    if env::var_os("APPDIR").is_none() {
        return Ok(());
    }
    let (Some(inside), Some(home)) = (env::var_os(PATHS[0]), env::var_os("HOME")) else { return Ok(()) };
    let cache = env::var_os("XDG_CACHE_HOME").map_or_else(|| PathBuf::from(home).join(".cache"), PathBuf::from).join("io.github.wincha.mudio");
    let links = cache.join("gstreamer");
    let _ = fs::remove_dir_all(&links);
    fs::create_dir_all(&links)?;
    // Puede traer varias, y alguna vacía.
    for folder in env::split_paths(&inside).filter(|p| p.is_dir()) {
        for entry in fs::read_dir(folder)?.flatten() {
            std::os::unix::fs::symlink(entry.path(), links.join(entry.file_name()))?;
        }
    }
    // SAFETY: todavía no hay más hilos.
    unsafe {
        PATHS.iter().for_each(|name| env::set_var(name, &links));
        env::set_var("GST_REGISTRY_1_0", cache.join("gstreamer.bin"));
        // Viene puesto para abrir un proceso por complemento; con uno para todos basta.
        env::remove_var("GST_REGISTRY_REUSE_PLUGIN_SCANNER");
    }
    Ok(())
}

fn main() {
    #[cfg(windows)]
    {
        vst::scan_if_asked();
        vst::run_if_asked();
        offline::render_if_asked();
    }
    #[cfg(target_os = "linux")]
    if let Err(e) = settle_plugins() {
        eprintln!("{e}");
    }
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
    let app = {
        use offline::commands::*;
        use vst::commands::*;
        app.manage(audio::Audio::default()).manage(Rack::default()).manage(Renders::default()).invoke_handler(tauri::generate_handler![ready, close, audio_open, audio_devices,
            audio_output, audio_cores, audio_input, plugin_folders, plugin_pick_folder, plugin_files, plugin_scan, plugin_open, plugin_close, plugin_ask, plugin_answer,
            render_open, render_feed, render_run, render_cancel])
            // Al recargar la página, los plugins de antes ya no son de nadie.
            .on_page_load(|view, load| if load.event() == tauri::webview::PageLoadEvent::Started {
                view.state::<Rack>().clear();
                view.state::<Renders>().clear();
            })
    };
    #[cfg(not(windows))]
    let app = {
        app.plugin(tauri_plugin_dialog::init())
            .manage(files::Allowed::default())
            .manage(midi::commands::Midi::default())
            // Micro y MIDI: quien instala la aplicación ya ha dicho que sí. La página es siempre la suya (`ours`).
            .on_permission_request(|_, _| tauri::webview::PermissionResponse::Allow)
    };
    #[cfg(target_os = "linux")]
    let app = {
        use files::commands::*;
        use midi::commands::*;
        app.manage(audio::Audio::default()).invoke_handler(tauri::generate_handler![ready, close, audio_open, audio_send, audio_hear, audio_devices, audio_output,
            audio_cores, audio_input, file_pick, folder_pick, file_read, file_write, file_discard, folder_list, midi_open, midi_now, midi_send])
    };
    #[cfg(target_os = "macos")]
    let app = {
        use files::commands::*;
        use midi::commands::*;
        app.invoke_handler(tauri::generate_handler![ready, close, audio_open, file_pick, folder_pick, file_read, file_write, file_discard, folder_list,
            midi_open, midi_now, midi_send])
    };
    app
        .setup(|app| {
            #[cfg(not(windows))]
            app.state::<files::Allowed>().load(app.path().app_config_dir()?.join("files.json"));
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
