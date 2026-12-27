//! Lo que la página puede pedir de los plugins. Cada uno puesto en la canción tiene un número, que elige ella.

use super::guest::{Ask, Open};
use super::host::Hosted;
use super::{Plugin, find, scan, usual_folders};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize};
use windows::Win32::UI::Shell::{FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog, SIGDN_FILESYSPATH};

type Answer<T> = Result<T, String>;

/// Lo que se supo de un archivo la última vez que se abrió, y cómo era entonces.
#[derive(Clone, Serialize, Deserialize)]
struct Known {
    stamp: u64,
    plugins: Vec<Plugin>,
    /// Por qué no se pudo abrir.
    failed: Option<String>,
}

/// Un archivo, con lo que lleva si ya se sabe.
#[derive(Serialize)]
pub struct Found {
    path: PathBuf,
    known: Option<Known>,
}

/// Los que están puestos en la canción.
#[derive(Default)]
pub struct Rack(Mutex<HashMap<usize, Arc<Hosted>>>);

impl Rack {
    fn get(&self, number: usize) -> Answer<Arc<Hosted>> {
        self.0.lock().map_err(|e| e.to_string())?.get(&number).cloned().ok_or("no está".into())
    }
    fn put(&self, number: usize, plugin: Option<Hosted>) {
        dsp::guest::leave(number);
        // Cerrarlo puede tardar: fuera del cerrojo.
        let _old = self.0.lock().ok().and_then(|mut all| match plugin {
            Some(p) => all.insert(number, Arc::new(p)),
            None => all.remove(&number),
        });
    }
    /// Se ha recargado la página: los de antes ya no son de nadie.
    pub fn clear(&self) {
        let all = self.0.lock().map(|mut a| std::mem::take(&mut *a)).unwrap_or_default();
        all.keys().for_each(|&n| dsp::guest::leave(n));
    }
}

/// Cambia si cambia el archivo.
fn stamp(path: &Path) -> u64 {
    let file = super::library(path).unwrap_or_else(|| path.into());
    let Ok(about) = std::fs::metadata(file) else { return 0 };
    let when = about.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |t| t.as_secs());
    when.wrapping_mul(31).wrapping_add(about.len())
}

static CACHE: Mutex<()> = Mutex::new(());
fn read_cache(at: &Path) -> HashMap<PathBuf, Known> {
    std::fs::read(at).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn cache(app: &AppHandle) -> Answer<PathBuf> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("plugins.json"))
}

/// Dónde los dejan los instaladores en este equipo.
#[tauri::command]
pub async fn plugin_folders() -> Vec<PathBuf> {
    usual_folders()
}

/// Pide una carpeta: la página no puede saber la ruta de una que elija el navegador. Nada, si se cancela.
#[tauri::command]
pub async fn plugin_pick_folder(window: WebviewWindow) -> Answer<Option<PathBuf>> {
    let owner = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    // El selector pide un hilo de los suyos, y este se usa después para otras cosas.
    tauri::async_runtime::spawn_blocking(move || std::thread::spawn(move || pick_folder(owner)).join().map_err(|_| "el selector ha fallado".to_string()))
        .await.map_err(|e| e.to_string())?
}
fn pick_folder(owner: isize) -> Option<PathBuf> {
    // SAFETY: un hilo nuevo, que empieza y acaba con COM; la ruta se copia antes de soltarla.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().ok()?;
        let picked = (|| {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)?;
            dialog.Show(Some(HWND(owner as *mut _)))?;
            let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = name.to_hstring();
            CoTaskMemFree(Some(name.0.cast()));
            windows::core::Result::Ok(PathBuf::from(path.to_os_string()))
        })();
        CoUninitialize();
        picked.ok()
    }
}

/// Los archivos que hay en esas carpetas. Los que no traen lo que llevan hay que mirarlos, con `plugin_scan`.
#[tauri::command]
pub async fn plugin_files(app: AppHandle, folders: Vec<PathBuf>) -> Answer<Vec<Found>> {
    let mut all = read_cache(&cache(&app)?);
    let mut paths: Vec<PathBuf> = folders.iter().flat_map(|f| find(f)).collect();
    paths.sort();
    paths.dedup();
    Ok(paths.into_iter().map(|path| Found { known: all.remove(&path).filter(|k| k.stamp == stamp(&path)), path }).collect())
}

/// Abre uno para ver qué lleva, y lo apunta.
#[tauri::command]
pub async fn plugin_scan(app: AppHandle, path: PathBuf) -> Answer<Found> {
    let now = stamp(&path);
    let (plugins, failed) = match scan(&path) {
        Ok(plugins) => (plugins, None),
        Err(e) => (Vec::new(), Some(e)),
    };
    let known = Known { stamp: now, plugins, failed };
    let at = cache(&app)?;
    let _one = CACHE.lock();
    let mut all = read_cache(&at);
    all.insert(path.clone(), known.clone());
    let _ = at.parent().map(std::fs::create_dir_all);
    // Si no se puede apuntar, se volverá a mirar la próxima vez.
    let _ = std::fs::write(at, serde_json::to_vec(&all).unwrap_or_default());
    Ok(Found { path, known: Some(known) })
}

/// Pone uno. Cuando pueda sonar lo dice, como todo lo suyo, con el evento `plugin`: su número y lo que dice (`guest::Tell`), o nada
/// si se ha cerrado solo.
#[tauri::command]
pub async fn plugin_open(window: WebviewWindow, rack: State<'_, Rack>, number: usize, path: PathBuf, class: String, state: String, title: String, rate: f64) -> Answer<()> {
    rack.put(number, None);
    let link = Arc::new(Mutex::new(None));
    let waiting = link.clone();
    let open = Open { path, class, room: String::new(), rate, state, title, mudio: 0, offline: false };
    let (plugin, ours) = Hosted::open(open, Box::new(move |said| {
        // Hasta que no está listo no contesta, y el motor se pararía a esperarlo.
        if said.is_some_and(|s| s.starts_with("{\"Ready\"")) && let Some(link) = waiting.lock().ok().and_then(|mut l| l.take()) {
            dsp::guest::seat(number, link);
        }
        let _ = window.eval(format!("dispatchEvent(new CustomEvent('plugin', {{ detail: {{ number: {number}, said: {} }} }}))", said.unwrap_or("null")));
    }))?;
    if let Ok(mut l) = link.lock() {
        *l = Some(ours);
    }
    rack.put(number, Some(plugin));
    Ok(())
}

#[tauri::command]
pub async fn plugin_close(rack: State<'_, Rack>, number: usize) -> Answer<()> {
    rack.put(number, None);
    Ok(())
}

#[tauri::command]
pub async fn plugin_ask(rack: State<'_, Rack>, number: usize, what: Ask) -> Answer<()> {
    rack.get(number)?.ask(&what)
}

/// Su estado o, con un mando y un valor, lo que pone en él.
#[tauri::command]
pub async fn plugin_answer(rack: State<'_, Rack>, number: usize, knob: Option<(u32, f64)>) -> Answer<String> {
    let plugin = rack.get(number)?;
    tauri::async_runtime::spawn_blocking(move || {
        plugin.answer(|n| match knob {
            Some((id, value)) => Ask::Text(n, id, value),
            None => Ask::State(n),
        })
    }).await.map_err(|e| e.to_string())?
}
