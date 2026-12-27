//! Lo que hace falta de VST 3 (MIT desde la 3.8), escrito aquí: en Windows son objetos COM, y no pide ninguna librería. Los nombres
//! de las interfaces son los suyos; lo que va de una a otra, siempre como puntero: quién suelta cada cosa se dice donde se usa.

use std::ffi::{c_char, c_void};
use windows::core::{GUID, HRESULT, IUnknown, IUnknown_Vtbl, interface};

pub const OK: HRESULT = HRESULT(0);
/// Un no que no es un fallo.
pub const NO: HRESULT = HRESULT(1);
pub const BAD: HRESULT = HRESULT(0x8007_0057_u32 as i32);

/// Un texto de VST 3: 128 letras de 16 bits, con su cero.
pub type Name = [u16; 128];

/// Como lo escriben todos los programas, igual en cualquier sistema: con esto se guarda en los proyectos.
pub fn text_of(id: &GUID) -> String {
    format!("{:032X}", id.to_u128())
}
pub fn id_of(text: &str) -> Option<GUID> {
    u128::from_str_radix(text, 16).ok().map(GUID::from_u128)
}

/// Un texto de tamaño fijo, hasta su cero.
pub fn text(chars: &[c_char]) -> String {
    let bytes: Vec<u8> = chars.iter().take_while(|&&c| c != 0).map(|&c| c as u8).collect();
    String::from_utf8_lossy(&bytes).trim().to_string()
}
pub fn wide_text(chars: &[u16]) -> String {
    let end = chars.iter().position(|&c| c == 0).unwrap_or(chars.len());
    String::from_utf16_lossy(&chars[..end]).trim().to_string()
}

// ---- La fábrica: lo que hay en un archivo

#[interface("7A4D811C-5211-4A1F-AED9-D2EE0B43BF9F")]
pub unsafe trait IPluginFactory: IUnknown {
    pub unsafe fn info(&self, out: *mut FactoryInfo) -> HRESULT;
    pub unsafe fn count(&self) -> i32;
    pub unsafe fn class(&self, index: i32, out: *mut ClassInfo) -> HRESULT;
    pub unsafe fn create(&self, class: *const GUID, interface: *const GUID, out: *mut *mut c_void) -> HRESULT;
}

/// La misma, con lo que dice qué clase de plugin es.
#[interface("0007B650-F24B-4C0B-A464-EDB9F00B2ABB")]
pub unsafe trait IPluginFactory2: IPluginFactory {
    pub unsafe fn class_2(&self, index: i32, out: *mut ClassInfo2) -> HRESULT;
}

#[repr(C)]
pub struct FactoryInfo {
    pub vendor: [c_char; 64],
    pub url: [c_char; 256],
    pub email: [c_char; 128],
    pub flags: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ClassInfo {
    pub id: GUID,
    pub cardinality: i32,
    pub category: [c_char; 32],
    pub name: [c_char; 64],
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct ClassInfo2 {
    pub base: ClassInfo,
    pub flags: u32,
    pub kinds: [c_char; 128],
    pub vendor: [c_char; 64],
    pub version: [c_char; 64],
    pub sdk: [c_char; 64],
}

// ---- Lo que tiene un plugin: el que suena y el de los mandos

#[interface("22888DDB-156E-45AE-8358-B34808190625")]
pub unsafe trait IPluginBase: IUnknown {
    pub unsafe fn initialize(&self, host: *mut c_void) -> HRESULT;
    pub unsafe fn terminate(&self) -> HRESULT;
}

pub const AUDIO: i32 = 0;
pub const EVENTS: i32 = 1;
pub const IN: i32 = 0;
pub const OUT: i32 = 1;

#[repr(C)]
pub struct BusInfo {
    pub media: i32,
    pub direction: i32,
    pub channels: i32,
    pub name: Name,
    /// 0, el principal; 1, otro: una cadena lateral, por ejemplo.
    pub kind: i32,
    pub flags: u32,
}

#[interface("E831FF31-F2D5-4301-928E-BBEE25697802")]
pub unsafe trait IComponent: IPluginBase {
    pub unsafe fn controller_class(&self, out: *mut GUID) -> HRESULT;
    pub unsafe fn set_io_mode(&self, mode: i32) -> HRESULT;
    pub unsafe fn bus_count(&self, media: i32, direction: i32) -> i32;
    pub unsafe fn bus_info(&self, media: i32, direction: i32, index: i32, out: *mut BusInfo) -> HRESULT;
    pub unsafe fn routing(&self, from: *mut c_void, to: *mut c_void) -> HRESULT;
    pub unsafe fn activate_bus(&self, media: i32, direction: i32, index: i32, on: u8) -> HRESULT;
    pub unsafe fn set_active(&self, on: u8) -> HRESULT;
    pub unsafe fn set_state(&self, stream: *mut c_void) -> HRESULT;
    pub unsafe fn state(&self, stream: *mut c_void) -> HRESULT;
}

#[repr(C)]
pub struct ProcessSetup {
    /// 0, sonando; 2, sin prisa: al exportar.
    pub mode: i32,
    /// 0, de 32 bits.
    pub sample_size: i32,
    pub max_block: i32,
    pub rate: f64,
}

#[repr(C)]
pub struct Bus {
    pub channels: i32,
    pub silent: u64,
    pub sides: *mut *mut f32,
}

#[repr(C)]
pub struct ProcessData {
    pub mode: i32,
    pub sample_size: i32,
    pub frames: i32,
    pub inputs: i32,
    pub outputs: i32,
    pub input: *mut Bus,
    pub output: *mut Bus,
    pub changes: *mut c_void,
    pub changes_out: *mut c_void,
    pub events: *mut c_void,
    pub events_out: *mut c_void,
    pub context: *mut Context,
}

/// Dónde va la canción.
#[repr(C)]
#[derive(Default)]
pub struct Context {
    pub state: u32,
    pub rate: f64,
    pub samples: i64,
    pub system_time: i64,
    pub continuous: i64,
    /// En negras, como los tres siguientes.
    pub beats: f64,
    pub bar: f64,
    pub cycle: [f64; 2],
    pub tempo: f64,
    pub meter: [i32; 2],
    pub chord: [u8; 4],
    pub smpte: i32,
    pub frame_rate: [u32; 2],
    pub to_next_clock: i32,
}
pub const PLAYING: u32 = 1 << 1;
pub const HAS_BEATS: u32 = 1 << 9;
pub const HAS_TEMPO: u32 = 1 << 10;
pub const HAS_BAR: u32 = 1 << 11;
pub const HAS_METER: u32 = 1 << 13;
pub const HAS_CONTINUOUS: u32 = 1 << 17;

/// Izquierda y derecha.
pub const STEREO: u64 = 3;

#[interface("42043F99-B7DA-453C-A569-E79D9AAEC33D")]
pub unsafe trait IAudioProcessor: IUnknown {
    pub unsafe fn set_arrangements(&self, inputs: *mut u64, count_in: i32, outputs: *mut u64, count_out: i32) -> HRESULT;
    pub unsafe fn arrangement(&self, direction: i32, index: i32, out: *mut u64) -> HRESULT;
    pub unsafe fn can_process(&self, sample_size: i32) -> HRESULT;
    pub unsafe fn latency(&self) -> u32;
    pub unsafe fn setup(&self, setup: *mut ProcessSetup) -> HRESULT;
    pub unsafe fn set_processing(&self, on: u8) -> HRESULT;
    pub unsafe fn process(&self, data: *mut ProcessData) -> HRESULT;
    pub unsafe fn tail(&self) -> u32;
}

#[repr(C)]
pub struct ParameterInfo {
    pub id: u32,
    pub title: Name,
    pub short: Name,
    pub units: Name,
    /// 0, continuo; si no, los saltos que tiene.
    pub steps: i32,
    pub default: f64,
    pub unit: i32,
    pub flags: i32,
}
pub const CAN_AUTOMATE: i32 = 1;
pub const READ_ONLY: i32 = 1 << 1;
pub const HIDDEN: i32 = 1 << 4;

/// Todos los valores, de 0 a 1.
#[interface("DCD7BBE3-7742-448D-A874-AACC979C759E")]
pub unsafe trait IEditController: IPluginBase {
    pub unsafe fn set_component_state(&self, stream: *mut c_void) -> HRESULT;
    pub unsafe fn set_state(&self, stream: *mut c_void) -> HRESULT;
    pub unsafe fn state(&self, stream: *mut c_void) -> HRESULT;
    pub unsafe fn count(&self) -> i32;
    pub unsafe fn info(&self, index: i32, out: *mut ParameterInfo) -> HRESULT;
    pub unsafe fn text_of(&self, id: u32, value: f64, out: *mut u16) -> HRESULT;
    pub unsafe fn value_of(&self, id: u32, text: *mut u16, out: *mut f64) -> HRESULT;
    pub unsafe fn to_plain(&self, id: u32, value: f64) -> f64;
    pub unsafe fn from_plain(&self, id: u32, value: f64) -> f64;
    pub unsafe fn get(&self, id: u32) -> f64;
    pub unsafe fn set(&self, id: u32, value: f64) -> HRESULT;
    pub unsafe fn set_handler(&self, handler: *mut c_void) -> HRESULT;
    pub unsafe fn create_view(&self, name: *const c_char) -> *mut c_void;
}

#[interface("70A4156F-6E6E-4026-9891-48BFAA60D8D1")]
pub unsafe trait IConnectionPoint: IUnknown {
    pub unsafe fn connect(&self, other: *mut c_void) -> HRESULT;
    pub unsafe fn disconnect(&self, other: *mut c_void) -> HRESULT;
    pub unsafe fn notify(&self, message: *mut c_void) -> HRESULT;
}

// ---- Su ventana

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ViewRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[interface("5BC32507-D060-49EA-A615-1B522B755B29")]
pub unsafe trait IPlugView: IUnknown {
    pub unsafe fn supports(&self, kind: *const c_char) -> HRESULT;
    pub unsafe fn attached(&self, parent: *mut c_void, kind: *const c_char) -> HRESULT;
    pub unsafe fn removed(&self) -> HRESULT;
    pub unsafe fn on_wheel(&self, distance: f32) -> HRESULT;
    pub unsafe fn on_key_down(&self, key: u16, code: i16, modifiers: i16) -> HRESULT;
    pub unsafe fn on_key_up(&self, key: u16, code: i16, modifiers: i16) -> HRESULT;
    pub unsafe fn size(&self, out: *mut ViewRect) -> HRESULT;
    pub unsafe fn on_size(&self, size: *mut ViewRect) -> HRESULT;
    pub unsafe fn on_focus(&self, on: u8) -> HRESULT;
    pub unsafe fn set_frame(&self, frame: *mut c_void) -> HRESULT;
    pub unsafe fn can_resize(&self) -> HRESULT;
    pub unsafe fn constrain(&self, size: *mut ViewRect) -> HRESULT;
}

#[interface("65ED9690-8AC4-4525-8AAD-EF7A72EA703F")]
pub unsafe trait IPlugViewContentScaleSupport: IUnknown {
    pub unsafe fn set_scale(&self, scale: f32) -> HRESULT;
}

#[interface("367FAF01-AFA9-4693-8D4D-A2A0ED0882A3")]
pub unsafe trait IPlugFrame: IUnknown {
    pub unsafe fn resize(&self, view: *mut c_void, size: *mut ViewRect) -> HRESULT;
}

// ---- Lo que ponemos nosotros: lo implementa `objects.rs`

#[interface("58E595CC-DB2D-4969-8B6A-AF8C36A664E5")]
pub unsafe trait IHostApplication: IUnknown {
    pub unsafe fn name(&self, out: *mut u16) -> HRESULT;
    pub unsafe fn create(&self, class: *const GUID, interface: *const GUID, out: *mut *mut c_void) -> HRESULT;
}

#[interface("93A0BEA3-0BD0-45DB-8E89-0B0CC1E46AC6")]
pub unsafe trait IComponentHandler: IUnknown {
    pub unsafe fn begin(&self, id: u32) -> HRESULT;
    pub unsafe fn edit(&self, id: u32, value: f64) -> HRESULT;
    pub unsafe fn end(&self, id: u32) -> HRESULT;
    pub unsafe fn restart(&self, flags: i32) -> HRESULT;
}

#[interface("C3BF6EA2-3099-4752-9B6B-F9901EE33E9B")]
pub unsafe trait IBStream: IUnknown {
    pub unsafe fn read(&self, to: *mut c_void, bytes: i32, done: *mut i32) -> HRESULT;
    pub unsafe fn write(&self, from: *const c_void, bytes: i32, done: *mut i32) -> HRESULT;
    pub unsafe fn seek(&self, to: i64, from: i32, now: *mut i64) -> HRESULT;
    pub unsafe fn tell(&self, now: *mut i64) -> HRESULT;
}

#[interface("936F033B-C6C0-47DB-BB08-82F813C1E613")]
pub unsafe trait IMessage: IUnknown {
    pub unsafe fn id(&self) -> *const c_char;
    pub unsafe fn set_id(&self, id: *const c_char);
    pub unsafe fn attributes(&self) -> *mut c_void;
}

#[interface("1E5F0AEB-CC7F-4533-A254-401138AD5EE4")]
pub unsafe trait IAttributeList: IUnknown {
    pub unsafe fn set_int(&self, id: *const c_char, value: i64) -> HRESULT;
    pub unsafe fn int(&self, id: *const c_char, out: *mut i64) -> HRESULT;
    pub unsafe fn set_float(&self, id: *const c_char, value: f64) -> HRESULT;
    pub unsafe fn float(&self, id: *const c_char, out: *mut f64) -> HRESULT;
    pub unsafe fn set_string(&self, id: *const c_char, text: *const u16) -> HRESULT;
    pub unsafe fn string(&self, id: *const c_char, out: *mut u16, bytes: u32) -> HRESULT;
    pub unsafe fn set_binary(&self, id: *const c_char, data: *const c_void, bytes: u32) -> HRESULT;
    pub unsafe fn binary(&self, id: *const c_char, out: *mut *const c_void, bytes: *mut u32) -> HRESULT;
}

/// Una nota que empieza (`kind` 0) o acaba (1). Los demás no se mandan ni se leen.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Event {
    pub bus: i32,
    pub offset: i32,
    pub beats: f64,
    pub flags: u16,
    pub kind: u16,
    pub what: What,
}
#[repr(C)]
#[derive(Clone, Copy)]
pub union What {
    pub on: NoteOn,
    pub off: NoteOff,
    /// Lo que ocupa el más grande.
    pub any: [u64; 3],
}
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NoteOn {
    pub channel: i16,
    pub pitch: i16,
    /// En centésimas.
    pub tuning: f32,
    pub velocity: f32,
    pub length: i32,
    pub id: i32,
}
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NoteOff {
    pub channel: i16,
    pub pitch: i16,
    pub velocity: f32,
    pub id: i32,
    pub tuning: f32,
}

#[interface("3A2C4214-3463-49FE-B2C4-F397B9695A44")]
pub unsafe trait IEventList: IUnknown {
    pub unsafe fn count(&self) -> i32;
    pub unsafe fn get(&self, index: i32, out: *mut Event) -> HRESULT;
    pub unsafe fn add(&self, event: *const Event) -> HRESULT;
}

/// Lo que cambia un mando dentro de un bloque.
#[interface("01263A18-ED07-4F6F-98C9-D3564686F9BA")]
pub unsafe trait IParamValueQueue: IUnknown {
    pub unsafe fn id(&self) -> u32;
    pub unsafe fn count(&self) -> i32;
    pub unsafe fn point(&self, index: i32, offset: *mut i32, value: *mut f64) -> HRESULT;
    pub unsafe fn add(&self, offset: i32, value: f64, index: *mut i32) -> HRESULT;
}

#[interface("A4779663-0BB6-4A56-B443-84A8466FEB9D")]
pub unsafe trait IParameterChanges: IUnknown {
    pub unsafe fn count(&self) -> i32;
    pub unsafe fn queue(&self, index: i32) -> *mut c_void;
    pub unsafe fn add(&self, id: *const u32, index: *mut i32) -> *mut c_void;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::mem::{offset_of, size_of};

    /// Los tamaños en 64 bits, contados en sus cabeceras.
    #[test]
    fn cada_cosa_mide_lo_que_en_el_plugin() {
        assert_eq!((size_of::<Event>(), offset_of!(Event, what)), (48, 24));
        assert_eq!((size_of::<Bus>(), size_of::<ProcessData>()), (24, 80));
        assert_eq!((size_of::<ProcessSetup>(), size_of::<BusInfo>()), (24, 276));
        assert_eq!((size_of::<ParameterInfo>(), size_of::<Context>()), (792, 112));
        assert_eq!((size_of::<ClassInfo>(), size_of::<ClassInfo2>(), size_of::<FactoryInfo>()), (116, 440, 452));
    }

    #[test]
    fn el_nombre_de_una_clase_va_y_vuelve() {
        let id = GUID::from_u128(0x0102_0304_0506_0708_090A_0B0C_0D0E_0F10);
        assert_eq!(text_of(&id), "0102030405060708090A0B0C0D0E0F10");
        assert_eq!(id_of(&text_of(&id)), Some(id));
        assert_eq!(id_of("no"), None);
    }
}
