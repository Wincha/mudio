//! CoreMIDI, que es por donde van los equipos MIDI en macOS: los del cable, los de Bluetooth que tenga emparejados el sistema y los
//! que ponen otros programas.

use super::{Heard, Port, Sent, Sink, messages};
use std::ffi::{CStr, CString, c_char, c_void};
use std::ptr::null;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

type Status = i32;
/// Un cliente, un puerto o un extremo de un equipo.
type Object = u32;
type Text = *const c_void;
type Read = extern "C" fn(*const u8, *mut c_void, *mut c_void);
type Notify = extern "C" fn(*const Notification, *mut c_void);

#[repr(C)]
struct Notification {
    kind: i32,
    size: u32,
}
/// Ha cambiado algo: lo demás que avisa, lo detalla.
const SETUP_CHANGED: i32 = 1;

/// Una `MIDIPacketList` con un solo mensaje corto.
#[repr(C, packed(4))]
struct Packet {
    count: u32,
    time: u64,
    long: u16,
    data: [u8; 256],
}

#[link(name = "CoreMIDI", kind = "framework")]
unsafe extern "C" {
    static kMIDIPropertyDisplayName: Text;
    static kMIDIPropertyUniqueID: Text;
    fn MIDIClientCreate(name: Text, notify: Option<Notify>, context: *mut c_void, out: *mut Object) -> Status;
    fn MIDIInputPortCreate(client: Object, name: Text, read: Read, context: *mut c_void, out: *mut Object) -> Status;
    fn MIDIOutputPortCreate(client: Object, name: Text, out: *mut Object) -> Status;
    fn MIDIGetNumberOfSources() -> usize;
    fn MIDIGetSource(index: usize) -> Object;
    fn MIDIGetNumberOfDestinations() -> usize;
    fn MIDIGetDestination(index: usize) -> Object;
    fn MIDIPortConnectSource(port: Object, source: Object, context: *mut c_void) -> Status;
    fn MIDIObjectGetStringProperty(object: Object, property: Text, out: *mut Text) -> Status;
    fn MIDIObjectGetIntegerProperty(object: Object, property: Text, out: *mut i32) -> Status;
    fn MIDISend(port: Object, to: Object, packets: *const Packet) -> Status;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFStringCreateWithCString(allocator: *const c_void, text: *const c_char, encoding: u32) -> Text;
    fn CFStringGetCString(text: Text, to: *mut c_char, size: isize, encoding: u32) -> u8;
    fn CFRelease(object: *const c_void);
}
const UTF8: u32 = 0x0800_0100;

unsafe extern "C" {
    fn mach_absolute_time() -> u64;
    fn mach_timebase_info(out: *mut [u32; 2]) -> i32;
}

/// Cuántos milisegundos dura cada unidad del reloj del sistema.
fn unit() -> f64 {
    static UNIT: LazyLock<f64> = LazyLock::new(|| {
        let mut ratio = [1, 1];
        // SAFETY: escribe los dos números.
        unsafe { mach_timebase_info(&mut ratio) };
        ratio[0] as f64 / ratio[1] as f64 * 1e-6
    });
    *UNIT
}

/// Milisegundos del reloj con el que CoreMIDI pone sus horas.
pub fn now() -> f64 {
    // SAFETY: no necesita nada.
    unsafe { mach_absolute_time() as f64 * unit() }
}

/// Un texto del sistema, que se suelta solo.
struct Name(Text);
impl Name {
    fn new(text: &str) -> Self {
        let text = CString::new(text).unwrap_or_default();
        // SAFETY: lo copia.
        Name(unsafe { CFStringCreateWithCString(null(), text.as_ptr(), UTF8) })
    }
}
impl Drop for Name {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: es de quien lo ha pedido, y no se vuelve a usar.
            unsafe { CFRelease(self.0) }
        }
    }
}

fn name_of(object: Object) -> String {
    let mut name = Name(null());
    let mut bytes = [0; 512];
    // SAFETY: no escribe más de lo que cabe, y lo que escribe acaba en cero.
    unsafe {
        if MIDIObjectGetStringProperty(object, kMIDIPropertyDisplayName, &mut name.0) != 0 || name.0.is_null()
            || CFStringGetCString(name.0, bytes.as_mut_ptr(), bytes.len() as isize, UTF8) == 0
        {
            return String::new();
        }
        CStr::from_ptr(bytes.as_ptr()).to_string_lossy().into_owned()
    }
}

/// Un número que sigue siendo el suyo aunque se desenchufe.
fn id_of(object: Object) -> i32 {
    let mut id = 0;
    // SAFETY: escribe un número.
    unsafe { MIDIObjectGetIntegerProperty(object, kMIDIPropertyUniqueID, &mut id) };
    id
}

/// Las entradas y las salidas que hay, con su extremo.
fn list() -> Vec<(Port, Object)> {
    let port = |object: Object, input| (Port { id: id_of(object).to_string(), name: name_of(object), input }, object);
    // SAFETY: un número que ya no exista da un objeto vacío.
    unsafe {
        let sources = (0..MIDIGetNumberOfSources()).map(|i| MIDIGetSource(i)).filter(|&o| o != 0).map(|o| port(o, true));
        let destinations = (0..MIDIGetNumberOfDestinations()).map(|i| MIDIGetDestination(i)).filter(|&o| o != 0).map(|o| port(o, false));
        sources.chain(destinations).collect()
    }
}

struct Shared {
    sink: Sink,
    ports: Mutex<Vec<(Port, Object)>>,
    /// Por donde llega lo de todos. Se sabe al crearlo, que ya necesita esto.
    input: Mutex<Object>,
}

impl Shared {
    /// Se conecta a los que han aparecido, y dice si ha cambiado algo. Los que se van se desconectan solos.
    fn connect(&self) -> bool {
        let ports = list();
        let mut known = self.ports.lock().unwrap();
        if *known == ports {
            return false;
        }
        let input = *self.input.lock().unwrap();
        for new in ports.iter().filter(|p| p.0.input && !known.contains(p)) {
            // SAFETY: lo que se le da para reconocerlo es su número, no una dirección.
            unsafe { MIDIPortConnectSource(input, new.1, id_of(new.1) as isize as *mut c_void) };
        }
        *known = ports;
        true
    }

    fn list(&self) -> Vec<Port> {
        self.ports.lock().unwrap().iter().map(|(port, _)| port.clone()).collect()
    }
}

/// Lo llama el hilo en el que se abrió, cuando cambia algo.
extern "C" fn changed(notification: *const Notification, context: *mut c_void) {
    // SAFETY: `context` es el `Shared` que se dio al abrir, y no se suelta nunca.
    let (kind, shared) = unsafe { ((*notification).kind, &*context.cast::<Shared>()) };
    if kind == SETUP_CHANGED && shared.connect() {
        (shared.sink)(Heard::Ports { ports: shared.list() });
    }
}

/// Lo que hay en una `MIDIPacketList`: cada trozo, con su hora.
///
/// # Safety
/// `packets` tiene que ser una entera.
unsafe fn read(packets: *const u8, mut tell: impl FnMut(&[u8], f64)) {
    // SAFETY: cuatro bytes con cuántos hay, y cada uno con su hora (8), lo que ocupa (2) y sus bytes. En ARM, alineados a cuatro.
    unsafe {
        let count = packets.cast::<u32>().read_unaligned();
        let mut packet = packets.add(4);
        for _ in 0..count {
            let time = packet.cast::<u64>().read_unaligned();
            let long = packet.add(8).cast::<u16>().read_unaligned() as usize;
            let at = if time == 0 { now() } else { time as f64 * unit() };
            for message in messages(std::slice::from_raw_parts(packet.add(10), long)) {
                tell(message, at);
            }
            packet = packet.add(10 + long);
            if cfg!(target_arch = "aarch64") {
                packet = packet.add(packet.align_offset(4));
            }
        }
    }
}

/// Lo llama un hilo de CoreMIDI, con lo que llega.
extern "C" fn heard(packets: *const u8, context: *mut c_void, source: *mut c_void) {
    // SAFETY: como en `changed`; lo demás lo da CoreMIDI.
    unsafe {
        let shared = &*context.cast::<Shared>();
        read(packets, |data, at| (shared.sink)(Heard::Message { port: (source as isize as i32).to_string(), data: data.to_vec(), at }));
    }
}

fn check(what: &str, status: Status) -> Result<(), String> {
    if status == 0 { Ok(()) } else { Err(format!("CoreMIDI: {what} ({status})")) }
}

/// Se presenta a CoreMIDI. Su servicio se apaga con el último programa que lo usa, y si pilla en medio, no contesta: se insiste un poco.
fn client(name: &Name, notify: Option<Notify>, context: *mut c_void) -> Result<Object, String> {
    let mut client = 0;
    let mut status = 0;
    for _ in 0..6 {
        // SAFETY: escribe un número, y `context` vale para siempre.
        status = unsafe { MIDIClientCreate(name.0, notify, context, &mut client) };
        if status == 0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    check("no abre", status).map(|()| client)
}

/// Vive mientras el programa.
pub struct Midi {
    shared: Arc<Shared>,
    output: Object,
}

impl Midi {
    /// Los avisos llegan al hilo que lo abre, que tiene que ser el de la ventana.
    pub fn open(sink: Sink) -> Result<Self, String> {
        let shared = Arc::new(Shared { sink, ports: Mutex::default(), input: Mutex::default() });
        // El sistema lo puede llamar en cualquier momento: no se suelta.
        let context = Arc::into_raw(shared.clone()) as *mut c_void;
        let name = Name::new("mudio");
        let client = client(&name, Some(changed), context)?;
        let mut output = 0;
        // SAFETY: escriben un número cada una, y `context` vale para siempre.
        unsafe {
            check("no deja escuchar", MIDIInputPortCreate(client, name.0, heard, context, &mut *shared.input.lock().unwrap()))?;
            check("no deja mandar", MIDIOutputPortCreate(client, name.0, &mut output))?;
        }
        shared.connect();
        Ok(Midi { shared, output })
    }

    pub fn ports(&self) -> Vec<Port> {
        self.shared.list()
    }

    pub fn send(&self, message: &Sent) {
        let to = self.shared.ports.lock().unwrap().iter().find(|(p, _)| !p.input && p.id == message.port).map(|p| p.1);
        let mut packet = packet(&message.data);
        // Sin hora, cero, que es ya.
        packet.time = message.at.map_or(0, |at| (at / unit()) as u64);
        if let Some(to) = to {
            // SAFETY: lo copia antes de volver.
            unsafe { MIDISend(self.output, to, &packet) };
        }
    }
}

fn packet(message: &[u8]) -> Packet {
    let mut data = [0; 256];
    let long = message.len().min(data.len());
    data[..long].copy_from_slice(&message[..long]);
    Packet { count: 1, time: 0, long: long as u16, data }
}

#[cfg(test)]
pub mod fake {
    use super::*;
    use std::sync::mpsc::{Receiver, Sender, channel};

    #[link(name = "CoreMIDI", kind = "framework")]
    unsafe extern "C" {
        fn MIDISourceCreate(client: Object, name: Text, out: *mut Object) -> Status;
        fn MIDIDestinationCreate(client: Object, name: Text, read: Read, context: *mut c_void, out: *mut Object) -> Status;
        fn MIDIReceived(source: Object, packets: *const Packet) -> Status;
        fn MIDIEndpointDispose(endpoint: Object) -> Status;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        static kCFRunLoopDefaultMode: Text;
        fn CFRunLoopRunInMode(mode: Text, seconds: f64, once: u8) -> i32;
    }

    /// Los avisos llegan a este hilo, si se le deja: en la aplicación lo hace la ventana.
    pub fn rest(time: Duration) {
        // SAFETY: no necesita nada.
        if unsafe { CFRunLoopRunInMode(kCFRunLoopDefaultMode, time.as_secs_f64(), 0) } != 3 {
            std::thread::sleep(time);
        }
    }

    impl Drop for Device {
        fn drop(&mut self) {
            // SAFETY: es suyo.
            unsafe { MIDIEndpointDispose(self.source) };
        }
    }

    /// Un equipo virtual, con una entrada y una salida.
    pub struct Device {
        source: Object,
        received: Receiver<(Vec<u8>, f64)>,
    }

    type Tell = Sender<(Vec<u8>, f64)>;
    extern "C" fn told(packets: *const u8, context: *mut c_void, _: *mut c_void) {
        // SAFETY: `context` es el `Tell` de `plug`, que no se suelta.
        unsafe {
            let tell = &*context.cast::<Tell>();
            // Llega antes de tiempo, con la hora a la que tiene que sonar: es quien lo recibe quien espera.
            read(packets, |data, at| drop(tell.send((data.to_vec(), at))));
        }
    }

    impl Device {
        pub fn plug(name: &str) -> Result<Self, String> {
            let (tell, received) = channel::<(Vec<u8>, f64)>();
            let context = Box::into_raw(Box::new(tell)) as *mut c_void;
            let name = Name::new(name);
            let client = client(&name, None, std::ptr::null_mut())?;
            let (mut source, mut destination) = (0, 0);
            // SAFETY: como en `Midi::open`.
            unsafe {
                check("no deja tocar", MIDISourceCreate(client, name.0, &mut source))?;
                check("no deja recibir", MIDIDestinationCreate(client, name.0, told, context, &mut destination))?;
            }
            Ok(Device { source, received })
        }

        pub fn play(&self, data: &[u8]) {
            // SAFETY: lo copia antes de volver.
            assert_eq!(unsafe { MIDIReceived(self.source, &packet(data)) }, 0);
        }

        pub fn received(&self, count: usize, wait: Duration) -> Vec<(Vec<u8>, f64)> {
            (0..count).map(|i| self.received.recv_timeout(wait).unwrap_or_else(|_| panic!("solo han llegado {i}"))).collect()
        }
    }
}
