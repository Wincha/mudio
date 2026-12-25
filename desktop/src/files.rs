//! Los archivos del usuario, donde la ventana no los da: el WebView de macOS y el de Linux no tienen los selectores de Chromium.
//! Aquí se elige con el diálogo del sistema, y la página recibe una ruta. Solo puede tocar las que ha dado el usuario: lo que
//! elige, lo que abre con mudio y lo que hay dentro de una carpeta elegida. Se recuerdan, como hace un navegador.

use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

/// Los que se recuerdan.
const MOST: usize = 500;

#[derive(Default)]
pub struct Allowed(Mutex<List>);

#[derive(Default)]
struct List {
    /// Dónde se guarda.
    book: Option<PathBuf>,
    /// El último, el primero.
    paths: Vec<PathBuf>,
}

/// Lo que ve la página.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
pub struct Picked {
    pub name: String,
    pub path: String,
}

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Entry {
    name: String,
    folder: bool,
}

impl Picked {
    /// Nada si la ruta no se puede escribir como texto.
    fn of(path: &Path) -> Option<Self> {
        Some(Self { name: path.file_name()?.to_str()?.into(), path: path.to_str()?.into() })
    }
}

impl Allowed {
    /// Los de otras veces.
    pub fn load(&self, book: PathBuf) {
        let mut list = self.0.lock().unwrap();
        if let Some(paths) = fs::read(&book).ok().and_then(|b| serde_json::from_slice(&b).ok()) {
            list.paths = paths;
        }
        list.book = Some(book);
    }

    pub fn allow(&self, path: &Path) -> Option<Picked> {
        let picked = Picked::of(path)?;
        let mut list = self.0.lock().unwrap();
        list.paths.retain(|p| p != path);
        list.paths.insert(0, path.into());
        list.paths.truncate(MOST);
        if let Some(book) = &list.book {
            let _ = book.parent().map(fs::create_dir_all);
            if let Err(e) = serde_json::to_vec(&list.paths).map_err(io::Error::from).and_then(|text| fs::write(book, text)) {
                eprintln!("{e}");
            }
        }
        Some(picked)
    }

    /// La ruta, si es suya. Con vueltas (`..`) no vale ninguna: podrían salirse de la carpeta.
    fn check(&self, path: &str) -> io::Result<PathBuf> {
        let path = PathBuf::from(path);
        let straight = path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir));
        if straight && self.0.lock().unwrap().paths.iter().any(|p| path.starts_with(p)) { Ok(path) } else { Err(ErrorKind::PermissionDenied.into()) }
    }

    pub fn read(&self, path: &str) -> io::Result<Vec<u8>> {
        fs::read(self.check(path)?)
    }

    /// Entero o nada: si algo falla a medias, el que había sigue como estaba.
    pub fn write(&self, path: &str, content: &[u8]) -> io::Result<()> {
        let path = self.check(path)?;
        // Un enlace se queda como enlace.
        let path = fs::canonicalize(&path).unwrap_or(path);
        let name = path.file_name().ok_or(ErrorKind::InvalidInput)?;
        let aside = path.with_file_name(format!(".{}.nuevo", name.to_string_lossy()));
        let Ok(mut file) = fs::File::create(&aside) else {
            // En una carpeta donde no se puede crear nada, el archivo sí puede ser del usuario.
            return fs::write(&path, content);
        };
        let done = file.write_all(content).and_then(|()| file.sync_all()).and_then(|()| {
            if let Ok(old) = fs::metadata(&path) {
                fs::set_permissions(&aside, old.permissions())?;
            }
            fs::rename(&aside, &path)
        });
        if done.is_err() {
            let _ = fs::remove_file(&aside);
        }
        done
    }

    /// Uno vacío que ha dejado el diálogo al elegirlo. Con algo dentro, no se toca.
    pub fn discard(&self, path: &str) -> io::Result<()> {
        let path = self.check(path)?;
        if fs::metadata(&path)?.len() == 0 { fs::remove_file(path) } else { Ok(()) }
    }

    pub fn list(&self, path: &str) -> io::Result<Vec<Entry>> {
        Ok(fs::read_dir(self.check(path)?)?
            .flatten()
            .filter_map(|e| {
                // De un enlace, lo que haya al otro lado.
                let folder = fs::metadata(e.path()).ok()?.is_dir();
                Some(Entry { name: e.file_name().into_string().ok()?, folder })
            })
            .collect())
    }
}

/// Con esa extensión, si no lleva ninguna de las que valen: hay diálogos que no la ponen.
pub fn with_extension(path: PathBuf, extensions: &[String]) -> PathBuf {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_lowercase();
    match extensions.first() {
        Some(first) if !extensions.iter().any(|x| name.ends_with(&x.to_lowercase())) => {
            let mut whole = path.into_os_string();
            whole.push(first);
            whole.into()
        }
        _ => path,
    }
}

/// Uno que no exista: si la extensión la ponemos nosotros, el diálogo no ha preguntado si se pisa el que haya.
fn unused(path: PathBuf) -> PathBuf {
    let (stem, extension) = (path.file_stem().unwrap_or_default().to_string_lossy().into_owned(), path.extension().unwrap_or_default().to_string_lossy().into_owned());
    let mut free = path.clone();
    for n in 2.. {
        if !free.exists() {
            break;
        }
        free = path.with_file_name(format!("{stem} ({n}).{extension}"));
    }
    free
}

/// Lo que puede pedir la página.
#[cfg(not(windows))]
pub mod commands {
    use super::{Allowed, Entry, Picked, unused, with_extension};
    use percent_encoding::percent_decode_str;
    use tauri::ipc::{InvokeBody, Request, Response};
    use tauri::{State, WebviewWindow};
    use tauri_plugin_dialog::DialogExt;

    type Answer<T> = Result<T, String>;

    #[tauri::command]
    pub async fn file_pick(window: WebviewWindow, allowed: State<'_, Allowed>, save: bool, name: Option<String>, label: String, extensions: Vec<String>) -> Answer<Option<Picked>> {
        let bare: Vec<&str> = extensions.iter().map(|x| x.trim_start_matches('.')).collect();
        let mut dialog = window.dialog().file().set_parent(&window);
        if !bare.is_empty() {
            dialog = dialog.add_filter(label, &bare);
        }
        if let Some(name) = name {
            dialog = dialog.set_file_name(name);
        }
        let chosen = if save { dialog.blocking_save_file() } else { dialog.blocking_pick_file() };
        let Some(path) = chosen.and_then(|f| f.into_path().ok()) else { return Ok(None) };
        let whole = if save { with_extension(path.clone(), &extensions) } else { path.clone() };
        Ok(allowed.allow(&if whole == path { path } else { unused(whole) }))
    }

    #[tauri::command]
    pub async fn folder_pick(window: WebviewWindow, allowed: State<'_, Allowed>) -> Answer<Option<Picked>> {
        let chosen = window.dialog().file().set_parent(&window).blocking_pick_folder();
        Ok(chosen.and_then(|f| f.into_path().ok()).and_then(|path| allowed.allow(&path)))
    }

    #[tauri::command]
    pub async fn file_read(allowed: State<'_, Allowed>, path: String) -> Answer<Response> {
        allowed.read(&path).map(Response::new).map_err(|e| e.to_string())
    }

    /// El contenido llega tal cual, y la ruta en la cabecera `path`, como en una dirección.
    #[tauri::command]
    pub async fn file_write(allowed: State<'_, Allowed>, request: Request<'_>) -> Answer<()> {
        let InvokeBody::Raw(content) = request.body() else { return Err("sin contenido".into()) };
        let path = request.headers().get("path").and_then(|p| p.to_str().ok()).ok_or("sin ruta")?;
        let path = percent_decode_str(path).decode_utf8().map_err(|e| e.to_string())?;
        allowed.write(&path, content).map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub async fn file_discard(allowed: State<'_, Allowed>, path: String) -> Answer<()> {
        allowed.discard(&path).map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub async fn folder_list(allowed: State<'_, Allowed>, path: String) -> Answer<Vec<Entry>> {
        allowed.list(&path).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let at = std::env::temp_dir().join(format!("mudio-files-{name}"));
        let _ = fs::remove_dir_all(&at);
        fs::create_dir_all(at.join("dentro")).unwrap();
        at
    }
    fn text(path: &Path) -> &str {
        path.to_str().unwrap()
    }

    #[test]
    fn solo_se_toca_lo_que_ha_dado_el_usuario() {
        let at = folder("permiso");
        for name in ["una.mudio", "otra.mudio", "dentro/bombo.wav"] {
            fs::write(at.join(name), name).unwrap();
        }
        let allowed = Allowed::default();
        assert!(allowed.read(text(&at.join("una.mudio"))).is_err());
        assert_eq!(allowed.allow(&at.join("una.mudio")).unwrap().name, "una.mudio");
        assert_eq!(allowed.read(text(&at.join("una.mudio"))).unwrap(), b"una.mudio");
        assert!(allowed.read(text(&at.join("otra.mudio"))).is_err());

        // De una carpeta, todo lo de dentro, y nada de fuera.
        allowed.allow(&at.join("dentro"));
        assert_eq!(allowed.list(text(&at.join("dentro"))).unwrap(), [Entry { name: "bombo.wav".into(), folder: false }]);
        assert_eq!(allowed.read(text(&at.join("dentro/bombo.wav"))).unwrap(), b"dentro/bombo.wav");
        assert!(allowed.list(text(&at)).is_err());
        assert!(allowed.read(text(&at.join("dentro/../otra.mudio"))).is_err());
        assert!(allowed.write("una.mudio", b"").is_err());
        fs::remove_dir_all(at).unwrap();
    }

    #[test]
    fn se_acuerda_de_lo_elegido_otras_veces() {
        let at = folder("memoria");
        let (book, song) = (at.join("ajustes/archivos.json"), at.join("una canción ñ.mudio"));
        fs::write(&song, b"la").unwrap();
        let first = Allowed::default();
        first.load(book.clone());
        first.allow(&song);
        let later = Allowed::default();
        later.load(book);
        assert_eq!(later.read(text(&song)).unwrap(), b"la");
        fs::remove_dir_all(at).unwrap();
    }

    #[test]
    fn guardar_encima_no_deja_nada_a_medias_ni_por_medio() {
        let at = folder("guardar");
        let song = at.join("una.mudio");
        let allowed = Allowed::default();
        allowed.allow(&at);
        allowed.write(text(&song), b"primera").unwrap();
        allowed.write(text(&song), b"segunda").unwrap();
        assert_eq!(fs::read(&song).unwrap(), b"segunda");
        assert_eq!(allowed.list(text(&at)).unwrap().len(), 2);

        // Lo que deja vacío un diálogo sobra; lo que tiene algo, no.
        fs::write(at.join("vacio.wav"), b"").unwrap();
        allowed.discard(text(&at.join("vacio.wav"))).unwrap();
        allowed.discard(text(&song)).unwrap();
        assert_eq!(allowed.list(text(&at)).unwrap().len(), 2);
        fs::remove_dir_all(at).unwrap();
    }

    #[test]
    fn el_nombre_elegido_lleva_siempre_su_extension() {
        let all = [".mudio".to_string(), ".wstudio".to_string()];
        assert_eq!(with_extension("a/nueva".into(), &all), PathBuf::from("a/nueva.mudio"));
        assert_eq!(with_extension("a/v1.2".into(), &all), PathBuf::from("a/v1.2.mudio"));
        assert_eq!(with_extension("a/vieja.WSTUDIO".into(), &all), PathBuf::from("a/vieja.WSTUDIO"));
        assert_eq!(with_extension("a/x".into(), &[]), PathBuf::from("a/x"));

        let at = folder("nombre");
        assert_eq!(unused(at.join("una.wav")), at.join("una.wav"));
        fs::write(at.join("una.wav"), b"").unwrap();
        fs::write(at.join("una (2).wav"), b"").unwrap();
        assert_eq!(unused(at.join("una.wav")), at.join("una (3).wav"));
        fs::remove_dir_all(at).unwrap();
    }
}
