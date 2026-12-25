//! Los archivos que abre el sistema con mudio, y los enlaces que se van al navegador.

use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use tauri::{Url, WebviewWindow};

/// Lo que esté esperando a que la página pueda abrirlo.
#[derive(Default)]
pub struct Waiting(Mutex<State>);

#[derive(Default)]
struct State {
    ready: bool,
    files: Vec<PathBuf>,
}

impl Waiting {
    pub fn add(&self, window: &WebviewWindow, files: Vec<PathBuf>) {
        let mut state = self.0.lock().unwrap();
        state.files.extend(files);
        state.hand_over(window);
    }

    pub fn ready(&self, window: &WebviewWindow) {
        let mut state = self.0.lock().unwrap();
        state.ready = true;
        state.hand_over(window);
    }
}

impl State {
    fn hand_over(&mut self, window: &WebviewWindow) {
        if !self.ready {
            return;
        }
        // Una canción cada vez: vale la última que se ha pedido.
        if let Some(file) = self.files.drain(..).next_back() {
            #[cfg(windows)]
            crate::webview2::send_file(window, file);
            #[cfg(not(windows))]
            if let Some(picked) = tauri::Manager::state::<crate::files::Allowed>(window).allow(&file)
                && let Ok(detail) = serde_json::to_string(&picked)
            {
                let _ = window.eval(format!("dispatchEvent(new CustomEvent('desktop-open', {{ detail: {detail} }}))"));
            }
        }
    }
}

/// Los archivos que hay en unos argumentos. El primero es el programa.
pub fn files(args: &[String], folder: &Path) -> Vec<PathBuf> {
    args.iter().skip(1).filter(|a| !a.starts_with('-')).map(|a| folder.join(a)).filter(|p| p.is_file()).map(direct).collect()
}

/// La misma ruta, sin vueltas (`..`): con ellas, WebView2 no la lee.
fn direct(path: PathBuf) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::ParentDir => drop(out.pop()),
            Component::CurDir => {}
            _ => out.push(part),
        }
    }
    out
}

/// Solo direcciones de internet: nada que el sistema pudiera ejecutar.
pub fn in_browser(url: &Url) {
    if !matches!(url.scheme(), "https" | "http") {
        return;
    }
    let opener = if cfg!(windows) { "explorer" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    let _ = Command::new(opener).arg(url.as_str()).spawn();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn los_archivos_salen_de_los_argumentos_con_su_carpeta() {
        let folder = std::env::temp_dir().join("mudio-open-test");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("una.mudio"), b"").unwrap();
        let args = ["mudio.exe", "--opcion", "una.mudio", "no-existe.mudio"].map(String::from);
        assert_eq!(files(&args, &folder), [folder.join("una.mudio")]);
        // El navegador no lee una ruta con vueltas.
        let args = ["mudio.exe", "../mudio-open-test/una.mudio"].map(String::from);
        assert_eq!(files(&args, &folder), [folder.join("una.mudio")]);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
