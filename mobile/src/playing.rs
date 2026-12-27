//! Lo que la página le cuenta a Android, por `Playing.kt`: que suena (a quien no lo dice lo calla cuando deja de estar delante) y
//! que está a pantalla completa.

use serde_json::{Value, json};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, State, Wry};

pub struct Playing(PluginHandle<Wry>);

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("playing")
        .setup(|app, api| {
            app.manage(Playing(api.register_android_plugin("io.github.wincha.mudio", "Playing")?));
            Ok(())
        })
        .build()
}

#[tauri::command]
pub async fn playing(service: State<'_, Playing>, on: bool) -> Result<(), String> {
    service.0.run_mobile_plugin_async::<Value>("playing", json!({ "on": on })).await.map(drop).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn full_screen(service: State<'_, Playing>, on: bool) -> Result<(), String> {
    service.0.run_mobile_plugin_async::<Value>("full", json!({ "on": on })).await.map(drop).map_err(|e| e.to_string())
}
