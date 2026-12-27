//! mudio en Android: la misma página, en la ventana del sistema. Todo lo de la música lo hace la página.
#![cfg(target_os = "android")]

mod files;
mod playing;

use tauri::webview::{Color, PermissionResponse};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

/// El fondo de fábrica: lo que se ve hasta que la página se pinta.
const BACK: Color = Color(0x25, 0x1a, 0x30, 0xff);

#[tauri::command]
fn close(app: AppHandle) {
    app.exit(0);
}

#[tauri::mobile_entry_point]
pub fn run() {
    use files::*;
    tauri::Builder::default()
        .plugin(files::plugin())
        .plugin(playing::plugin())
        .invoke_handler(tauri::generate_handler![ready, close, file_pick, folder_pick, file_read, bytes_start, bytes_more, file_write, file_download, file_share, file_discard, folder_list,
            playing::playing, playing::full_screen])
        // El micro: Android ya pregunta por su cuenta, y la página es siempre la nuestra.
        .on_permission_request(|_, _| PermissionResponse::Allow)
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default()).use_https_scheme(true).background_color(BACK).build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("no se puede abrir la ventana");
}
