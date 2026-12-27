//! Los plugins VST 3 que haya en el equipo: dónde están y qué es cada uno. Para saberlo hay que abrirlos, y uno que falle se
//! llevaría la ventana: los abre otro proceso, que es este mismo programa con `SCAN`.

// Un plugin contesta que no a lo que no hace, y casi siempre da igual. Lo que importa se mira.
#![allow(unused_must_use)]

mod com;
pub mod commands;
pub mod guest;
pub mod host;
mod objects;
mod plugin;
mod room;

use com::*;
pub use guest::run_if_asked;
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::io::Read;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows::Win32::System::Diagnostics::Debug::{SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX, SetErrorMode};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LOAD_WITH_ALTERED_SEARCH_PATH, LoadLibraryExW};
use windows::core::{Interface, PCWSTR, s};

const SCAN: &str = "--scan-plugin";
/// Delante de lo que dice el otro proceso: los plugins también escriben por ahí.
const ANSWER: &str = "mudio-plugin:";
/// Lo que se espera a uno. Los hay que se descargan media biblioteca al abrirse.
const PATIENCE: Duration = Duration::from_secs(20);
/// La clase que hace el sonido. Las demás de un plugin son partes suyas.
const SOUND: &str = "Audio Module Class";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Plugin {
    /// Lo que lo identifica, igual en cualquier equipo.
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub version: String,
    /// Suena con notas. Si no, es un efecto.
    pub instrument: bool,
    /// Lo que dice ser, de lo general a lo concreto: «Synth», «Reverb», «EQ»…
    pub kinds: Vec<String>,
}

/// Dónde los dejan los instaladores.
pub fn usual_folders() -> Vec<PathBuf> {
    let under = |name: &str, rest: &str| std::env::var_os(name).map(|at| PathBuf::from(at).join(rest));
    [under("CommonProgramFiles", "VST3"), under("LOCALAPPDATA", "Programs/Common/VST3")].into_iter().flatten().filter(|p| p.is_dir()).collect()
}

/// Los que hay en una carpeta y en las de dentro. Uno puede ser un archivo o una carpeta con todo lo suyo.
pub fn find(folder: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut left = vec![(folder.to_path_buf(), 0)];
    while let Some((at, depth)) = left.pop() {
        for entry in std::fs::read_dir(at).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.extension().is_some_and(|x| x.eq_ignore_ascii_case("vst3")) {
                found.push(path);
            } else if path.is_dir() && depth < 8 {
                left.push((path, depth + 1));
            }
        }
    }
    found.sort();
    found
}

/// El archivo que se carga. De una carpeta, el que lleva para este procesador.
fn library(path: &Path) -> Option<PathBuf> {
    if path.is_file() {
        return Some(path.into());
    }
    let inside = path.join("Contents").join(if cfg!(target_arch = "aarch64") { "arm64-win" } else { "x86_64-win" });
    std::fs::read_dir(inside).ok()?.flatten().map(|e| e.path()).find(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("vst3")))
}

/// Los que lleva dentro un archivo, abriéndolo en otro proceso.
pub fn scan(path: &Path) -> Result<Vec<Plugin>, String> {
    ask(Command::new(std::env::current_exe().map_err(|e| e.to_string())?).arg(SCAN).arg(path), PATIENCE)
}

fn ask(command: &mut Command, patience: Duration) -> Result<Vec<Plugin>, String> {
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    // Se lee aparte: con la tubería llena, el otro no acabaría nunca.
    let mut pipe = child.stdout.take().ok_or("sin salida")?;
    let reader = std::thread::spawn(move || {
        let mut said = Vec::new();
        let _ = pipe.read_to_end(&mut said);
        String::from_utf8_lossy(&said).into_owned()
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if start.elapsed() > patience => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("no contesta".into());
            }
            None => std::thread::sleep(Duration::from_millis(10)),
        }
    };
    let said = reader.join().map_err(|_| "sin respuesta")?;
    let answer = said.lines().find_map(|l| l.split_once(ANSWER)).map(|(_, answer)| answer).ok_or_else(|| format!("se ha cerrado ({status})"))?;
    serde_json::from_str::<Result<_, String>>(answer).map_err(|e| e.to_string())?
}

/// Si este proceso está para abrir un plugin, lo hace, contesta y acaba.
pub fn scan_if_asked() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(OsStr::new(SCAN)) {
        return;
    }
    let Some(path) = args.next() else { std::process::exit(2) };
    // SAFETY: nadie más usa este proceso. Que Windows no enseñe sus ventanas de error: quien pregunta ya ve que ha fallado.
    unsafe {
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }
    println!("{ANSWER}{}", serde_json::to_string(&open(Path::new(&path))).unwrap_or_default());
    // Sin despedirse: los hay que fallan al cerrarse, y ya está dicho.
    std::process::exit(0);
}

fn open(path: &Path) -> Result<Vec<Plugin>, String> {
    // SAFETY: acaba de salir de un plugin.
    Ok(unsafe { classes(&load(path)?) })
}

/// Abre el archivo de un plugin y da su fábrica. No se suelta hasta que acaba el proceso.
fn load(path: &Path) -> Result<IPluginFactory, String> {
    let file = library(path).ok_or("no lleva nada para este procesador")?;
    let wide: Vec<u16> = file.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: las funciones y sus tipos son los que manda VST 3.
    unsafe {
        let module = LoadLibraryExW(PCWSTR(wide.as_ptr()), None, LOAD_WITH_ALTERED_SEARCH_PATH).map_err(|e| e.to_string())?;
        if let Some(init) = GetProcAddress(module, s!("InitDll")) {
            let init: unsafe extern "system" fn() -> bool = std::mem::transmute(init);
            if !init() {
                return Err("no arranca".into());
            }
        }
        let get = GetProcAddress(module, s!("GetPluginFactory")).ok_or("no es un VST 3")?;
        let get: unsafe extern "system" fn() -> *mut std::ffi::c_void = std::mem::transmute(get);
        objects::own(get()).ok_or("está vacío".into())
    }
}

/// # Safety
/// La fábrica tiene que ser la de un plugin abierto.
unsafe fn classes(factory: &IPluginFactory) -> Vec<Plugin> {
    // SAFETY: lo garantiza quien llama. Cada estructura es del tamaño que manda VST 3, y vale con todo a cero.
    unsafe {
        let mut maker: FactoryInfo = std::mem::zeroed();
        factory.info(&mut maker);
        let second = factory.cast::<IPluginFactory2>().ok();
        (0..factory.count()).filter_map(|i| {
            let mut class: ClassInfo2 = std::mem::zeroed();
            let told = second.as_ref().is_some_and(|f| f.class_2(i, &mut class) == OK);
            if !told && factory.class(i, &mut class.base) != OK {
                return None;
            }
            (text(&class.base.category) == SOUND).then(|| plugin(&class, &text(&maker.vendor)))
        }).collect()
    }
}

fn plugin(class: &ClassInfo2, maker: &str) -> Plugin {
    let kinds = text(&class.kinds);
    let mut kinds: Vec<String> = kinds.split('|').map(str::trim).filter(|k| !k.is_empty()).map(Into::into).collect();
    let instrument = kinds.iter().any(|k| k == "Instrument");
    kinds.retain(|k| k != "Instrument" && k != "Fx");
    let vendor = text(&class.vendor);
    Plugin {
        id: text_of(&class.base.id),
        name: text(&class.base.name),
        vendor: if vendor.is_empty() { maker.into() } else { vendor },
        version: text(&class.version),
        instrument,
        kinds,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::c_char;
    use std::fs;

    fn put<const N: usize>(text: &str) -> [c_char; N] {
        std::array::from_fn(|i| text.as_bytes().get(i).map_or(0, |&b| b as c_char))
    }

    /// Una fábrica de mentira, y otra de las que no cuentan de qué clase es cada uno.
    mod fake {
        use super::*;
        use std::ffi::c_void;
        use windows::Win32::Foundation::E_NOTIMPL;
        use windows::core::{GUID, HRESULT, implement};
        const ALL: [(&str, &str, &str, &str); 4] =
            [("Órgano", SOUND, "Instrument|Synth|Mono", "Otra casa"), ("Órgano", "Component Controller Class", "", ""), ("Sala", SOUND, "Fx|Reverb", ""), ("Raro", SOUND, "", "")];
        #[implement(IPluginFactory2)]
        pub struct New;
        #[implement(IPluginFactory)]
        pub struct Old;
        fn fill(i: i32) -> ClassInfo2 {
            let (name, category, kinds, vendor) = ALL[i as usize];
            let base = ClassInfo { id: GUID::from_u128(i as u128 + 1), cardinality: 0, category: put(category), name: put(name) };
            ClassInfo2 { base, flags: 0, kinds: put(kinds), vendor: put(vendor), version: put("1.2.0"), sdk: put("VST 3.8") }
        }
        macro_rules! factory {
            ($for:ident) => {
                impl IPluginFactory_Impl for $for {
                    unsafe fn info(&self, out: *mut FactoryInfo) -> HRESULT {
                        unsafe { (*out).vendor = put("La casa") };
                        OK
                    }
                    unsafe fn count(&self) -> i32 {
                        ALL.len() as i32
                    }
                    unsafe fn class(&self, i: i32, out: *mut ClassInfo) -> HRESULT {
                        unsafe { *out = fill(i).base };
                        OK
                    }
                    unsafe fn create(&self, _: *const GUID, _: *const GUID, _: *mut *mut c_void) -> HRESULT {
                        E_NOTIMPL
                    }
                }
            };
        }
        factory!(New_Impl);
        factory!(Old_Impl);
        impl IPluginFactory2_Impl for New_Impl {
            unsafe fn class_2(&self, i: i32, out: *mut ClassInfo2) -> HRESULT {
                unsafe { *out = fill(i) };
                OK
            }
        }
    }

    #[test]
    fn de_cada_plugin_se_sabe_que_es() {
        let factory: IPluginFactory2 = fake::New.into();
        let found = unsafe { classes(&factory) };
        let brief: Vec<_> = found.iter().map(|p| (p.name.as_str(), p.vendor.as_str(), p.instrument, p.kinds.join(" "))).collect();
        assert_eq!(brief, [("Órgano", "Otra casa", true, "Synth Mono".into()), ("Sala", "La casa", false, "Reverb".into()), ("Raro", "La casa", false, String::new())]);
        assert_eq!((found[0].id.as_str(), found[0].version.as_str()), ("00000000000000000000000000000001", "1.2.0"));
    }

    #[test]
    fn los_antiguos_no_dicen_de_que_clase_son_pero_estan() {
        let found = unsafe { classes(&fake::Old.into()) };
        assert_eq!(found.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["Órgano", "Sala", "Raro"]);
        assert!(found.iter().all(|p| p.kinds.is_empty() && p.vendor == "La casa"));
    }

    #[test]
    fn se_encuentran_sueltos_y_en_carpeta_sin_mirar_dentro_de_ellos() {
        let at = std::env::temp_dir().join("mudio-vst");
        let _ = fs::remove_dir_all(&at);
        let bundle = at.join("Casa/Grande.vst3");
        fs::create_dir_all(bundle.join("Contents/x86_64-win")).unwrap();
        for name in ["Casa/Grande.vst3/Contents/x86_64-win/Grande.vst3", "Uno.VST3", "leeme.txt"] {
            fs::write(at.join(name), "").unwrap();
        }
        assert_eq!(find(&at), [bundle.clone(), at.join("Uno.VST3")]);
        assert_eq!(library(&bundle), Some(bundle.join("Contents/x86_64-win/Grande.vst3")));
        assert_eq!(library(&at.join("Uno.VST3")), Some(at.join("Uno.VST3")));
        assert_eq!(library(&at), None);
        // Lo que no es un plugin da un fallo, no un susto.
        assert!(open(&at.join("Uno.VST3")).is_err());
        fs::remove_dir_all(at).unwrap();
    }

    #[test]
    fn del_otro_proceso_se_lee_lo_suyo_y_a_uno_que_no_contesta_no_se_le_espera() {
        let shell = |line: &str| { let mut c = Command::new("cmd"); std::os::windows::process::CommandExt::raw_arg(&mut c, format!("/c {line}")); c };
        let good = r#"echo hola & echo mudio-plugin:{"Ok":[]}"#;
        assert_eq!(ask(&mut shell(good), PATIENCE), Ok(vec![]));
        assert_eq!(ask(&mut shell(r#"echo mudio-plugin:{"Err":"no"}"#), PATIENCE), Err("no".into()));
        assert!(ask(&mut shell("exit 3"), PATIENCE).unwrap_err().contains('3'));
        assert_eq!(ask(&mut shell("ping -n 9 127.0.0.1"), Duration::from_millis(200)), Err("no contesta".into()));
    }

    /// Los de este equipo: `cargo test los_de_verdad -- --ignored --nocapture`.
    #[test]
    #[ignore = "depende de lo que haya instalado"]
    fn los_de_verdad() {
        for path in usual_folders().iter().flat_map(|f| find(f)) {
            let start = Instant::now();
            println!("{} {:?} {:?}", path.display(), open(&path), start.elapsed());
        }
    }
}
