//! Los archivos del usuario en Android. La página pide lo mismo que en el escritorio (`desktop/src/files.rs`); elegir, abrir y
//! mirar una carpeta lo hace `Files.kt` con el selector del sistema, y una ruta es la dirección que da Android.

use base64::prelude::{BASE64_STANDARD, Engine};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::os::fd::{FromRawFd, RawFd};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::ipc::Response;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, State, Wry};

pub struct Files(PluginHandle<Wry>);
type Answer<T> = Result<T, String>;

#[derive(Serialize, Deserialize)]
pub struct Picked {
    name: String,
    path: String,
}

#[derive(Serialize, Deserialize)]
pub struct Entry {
    name: String,
    folder: bool,
}

#[derive(Deserialize)]
struct Entries {
    entries: Vec<Entry>,
}

#[derive(Deserialize)]
struct Made {
    path: String,
}

#[derive(Deserialize)]
struct Opened {
    fd: RawFd,
}

pub fn plugin() -> TauriPlugin<Wry> {
    Builder::new("files")
        .setup(|app, api| {
            // Lo que quedara a medias la última vez.
            let _ = app.path().app_cache_dir().map(|at| fs::remove_dir_all(at.join("staged")));
            app.manage(Staged::default());
            app.manage(Files(api.register_android_plugin("io.github.wincha.mudio", "Files")?));
            Ok(())
        })
        .build()
}

/// Lo que va llegando de la página, cada cosa con su número.
#[derive(Default)]
pub struct Staged {
    next: AtomicU32,
}

fn staged_at(app: &AppHandle, id: u32) -> Answer<PathBuf> {
    let folder = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("staged");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    Ok(folder.join(id.to_string()))
}

fn copy(from: &Path, mut to: File) -> Answer<()> {
    File::open(from).and_then(|mut from| io::copy(&mut from, &mut to)).map(drop).map_err(|e| e.to_string())
}

impl Files {
    async fn ask<T: DeserializeOwned>(&self, command: &str, args: Value) -> Answer<T> {
        self.0.run_mobile_plugin_async(command, args).await.map_err(|e| e.to_string())
    }

    /// Nada si se cierra el selector sin elegir.
    async fn pick(&self, command: &str, args: Value) -> Answer<Option<Picked>> {
        let picked: Value = self.ask(command, args).await?;
        Ok(serde_json::from_value(picked).ok())
    }

    async fn open(&self, path: &str, write: bool) -> Answer<File> {
        let Opened { fd } = self.ask("open", json!({ "path": path, "write": write })).await?;
        // SAFETY: Android nos lo ha dado abierto y ya no es de nadie más (`detachFd`).
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}

/// La página ya está montada: si el sistema ha mandado abrir algo, ahora.
#[tauri::command]
pub async fn ready(files: State<'_, Files>) -> Answer<()> {
    files.ask::<Value>("ready", json!({})).await.map(drop)
}

#[tauri::command]
pub async fn file_pick(files: State<'_, Files>, save: bool, name: Option<String>) -> Answer<Option<Picked>> {
    files.pick("file", json!({ "save": save, "name": name })).await
}

#[tauri::command]
pub async fn folder_pick(files: State<'_, Files>) -> Answer<Option<Picked>> {
    files.pick("folder", json!({})).await
}

#[tauri::command]
pub async fn file_read(files: State<'_, Files>, path: String) -> Answer<Response> {
    let mut content = Vec::new();
    files.open(&path, false).await?.read_to_end(&mut content).map_err(|e| e.to_string())?;
    Ok(Response::new(content))
}

/// Un temporal donde dejar lo que manda la página: la ventana no deja leer lo que lleva una petición, y llega a trozos.
#[tauri::command]
pub async fn bytes_start(app: AppHandle, staged: State<'_, Staged>) -> Answer<u32> {
    let id = staged.next.fetch_add(1, Ordering::Relaxed);
    File::create(staged_at(&app, id)?).map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
pub async fn bytes_more(app: AppHandle, staged: u32, data: String) -> Answer<()> {
    let bytes = BASE64_STANDARD.decode(data).map_err(|e| e.to_string())?;
    let mut file = File::options().append(true).open(staged_at(&app, staged)?).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())
}

/// Con el contenido ya entero: si algo falla antes, el archivo que había sigue como estaba.
#[tauri::command]
pub async fn file_write(app: AppHandle, files: State<'_, Files>, path: String, staged: u32) -> Answer<()> {
    let from = staged_at(&app, staged)?;
    let done = copy(&from, files.open(&path, true).await?);
    let _ = fs::remove_file(from);
    done
}

/// A otra aplicación, con el menú del sistema.
#[tauri::command]
pub async fn file_share(app: AppHandle, files: State<'_, Files>, name: String, kind: String, staged: u32) -> Answer<()> {
    let folder = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("share");
    // Lo de otras veces: hasta ahora lo podía estar leyendo quien lo recibió.
    let _ = fs::remove_dir_all(&folder);
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let to = folder.join(name.replace('/', "_"));
    fs::rename(staged_at(&app, staged)?, &to).map_err(|e| e.to_string())?;
    files.ask::<Value>("share", json!({ "path": to, "kind": kind })).await.map(drop)
}

/// Uno nuevo en las descargas, con el nombre que llega en `path`.
#[tauri::command]
pub async fn file_download(app: AppHandle, files: State<'_, Files>, path: String, staged: u32) -> Answer<()> {
    let made: Made = files.ask("download", json!({ "path": path })).await?;
    file_write(app, files, made.path, staged).await
}

/// Uno vacío que ha dejado el selector al elegirlo. Con algo dentro, no se toca.
#[tauri::command]
pub async fn file_discard(files: State<'_, Files>, path: String) -> Answer<()> {
    let mut first = [0];
    if files.open(&path, false).await?.read(&mut first).map_err(|e| e.to_string())? == 0 {
        files.ask::<Value>("remove", json!({ "path": path })).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn folder_list(files: State<'_, Files>, path: String) -> Answer<Vec<Entry>> {
    Ok(files.ask::<Entries>("list", json!({ "path": path })).await?.entries)
}
