//! El secuenciador de ALSA, que es por donde van los equipos MIDI en Linux: los del cable y los que ponen otros programas, y se
//! pueden compartir con ellos. La biblioteca, que es del sistema, se busca al usarla: donde no esté, mudio abre igual, sin MIDI.

use super::{Heard, Port, Sent, Sink};
use std::ffi::{CStr, c_char, c_int, c_long, c_short, c_uchar, c_uint, c_void};
use std::ptr::null_mut;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Instant;

type Seq = *mut c_void;
type Info = *mut c_void;

unsafe extern "C" {
    fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
}

macro_rules! library {
    ($file:literal: $($name:ident($($arg:ty),*) -> $ret:ty;)*) => {
        struct Library { $($name: unsafe extern "C" fn($($arg),*) -> $ret),* }
        impl Library {
            fn load() -> Option<Self> {
                const NOW: c_int = 2;
                // SAFETY: son nombres de C, y las firmas, las de `alsa/seq.h`.
                unsafe {
                    let library = dlopen($file.as_ptr(), NOW);
                    if library.is_null() {
                        return None;
                    }
                    Some(Library { $($name: {
                        let f = dlsym(library, concat!(stringify!($name), "\0").as_ptr().cast());
                        if f.is_null() {
                            return None;
                        }
                        std::mem::transmute::<*mut c_void, unsafe extern "C" fn($($arg),*) -> $ret>(f)
                    }),* })
                }
            }
        }
    };
}

library! { c"libasound.so.2":
    snd_seq_open(*mut Seq, *const c_char, c_int, c_int) -> c_int;
    snd_seq_close(Seq) -> c_int;
    snd_seq_client_id(Seq) -> c_int;
    snd_seq_set_client_name(Seq, *const c_char) -> c_int;
    snd_seq_create_simple_port(Seq, *const c_char, c_uint, c_uint) -> c_int;
    snd_seq_connect_from(Seq, c_int, c_int, c_int) -> c_int;
    snd_seq_connect_to(Seq, c_int, c_int, c_int) -> c_int;
    snd_seq_client_info_malloc(*mut Info) -> c_int;
    snd_seq_client_info_free(Info) -> ();
    snd_seq_client_info_set_client(Info, c_int) -> ();
    snd_seq_client_info_get_client(Info) -> c_int;
    snd_seq_client_info_get_name(Info) -> *const c_char;
    snd_seq_query_next_client(Seq, Info) -> c_int;
    snd_seq_port_info_malloc(*mut Info) -> c_int;
    snd_seq_port_info_free(Info) -> ();
    snd_seq_port_info_set_client(Info, c_int) -> ();
    snd_seq_port_info_set_port(Info, c_int) -> ();
    snd_seq_port_info_get_port(Info) -> c_int;
    snd_seq_port_info_get_name(Info) -> *const c_char;
    snd_seq_port_info_get_capability(Info) -> c_uint;
    snd_seq_query_next_port(Seq, Info) -> c_int;
    snd_seq_alloc_queue(Seq) -> c_int;
    snd_seq_control_queue(Seq, c_int, c_int, c_int, *mut Event) -> c_int;
    snd_seq_drain_output(Seq) -> c_int;
    snd_seq_queue_status_malloc(*mut Info) -> c_int;
    snd_seq_queue_status_free(Info) -> ();
    snd_seq_queue_status_get_real_time(Info) -> *const Time;
    snd_seq_get_queue_status(Seq, c_int, Info) -> c_int;
    snd_seq_event_input(Seq, *mut *mut Event) -> c_int;
    snd_seq_event_output_direct(Seq, *mut Event) -> c_int;
    snd_midi_event_new(usize, *mut Info) -> c_int;
    snd_midi_event_free(Info) -> ();
    snd_midi_event_no_status(Info, c_int) -> ();
    snd_midi_event_reset_encode(Info) -> ();
    snd_midi_event_encode(Info, *const c_uchar, c_long, *mut Event) -> c_long;
    snd_midi_event_decode(Info, *mut c_uchar, c_long, *const Event) -> c_long;
}

static ALSA: LazyLock<Option<Library>> = LazyLock::new(Library::load);
fn alsa() -> &'static Library {
    ALSA.as_ref().expect("se comprueba al abrir")
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Time {
    seconds: c_uint,
    nanos: c_uint,
}
#[repr(C)]
#[derive(Clone, Copy, Default, PartialEq, Debug)]
struct Address {
    client: c_uchar,
    port: c_uchar,
}
/// `snd_seq_event_t`.
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Event {
    kind: c_uchar,
    flags: c_uchar,
    tag: c_uchar,
    queue: c_uchar,
    time: Time,
    source: Address,
    dest: Address,
    data: [c_uint; 3],
}
const _: () = assert!(size_of::<Event>() == 28 && size_of::<c_short>() == 2);

const OUTPUT: c_int = 1;
const INPUT: c_int = 2;
/// Lo que deja hacer un puerto: leer y escribir, y hacerlo suscrito.
const READ: c_uint = 1 | 1 << 5;
const WRITE: c_uint = 1 << 1 | 1 << 6;
const NO_EXPORT: c_uint = 1 << 7;
/// MIDI general, y de un programa.
const GENERIC: c_uint = 1 << 1 | 1 << 20;
const START: c_int = 30;
/// El sistema avisa por aquí de lo que se enchufa y se desenchufa.
const SYSTEM: c_int = 0;
const ANNOUNCE: c_int = 1;
/// De un cliente que se va a un puerto que cambia.
const CHANGES: std::ops::RangeInclusive<c_uchar> = 61..=65;
/// Sin cola: ya.
const DIRECT: c_uchar = 253;
/// La hora, en segundos y nanosegundos desde que echó a andar la cola.
const REAL: c_uchar = 1;
const NO_SPACE: c_int = -28;

/// Milisegundos de un reloj que solo va hacia delante.
pub fn now() -> f64 {
    static START: LazyLock<Instant> = LazyLock::new(Instant::now);
    START.elapsed().as_secs_f64() * 1e3
}

/// Un cliente del secuenciador, con un puerto.
struct Client {
    seq: Seq,
    port: c_int,
    /// Pasa mensajes a eventos, o al revés.
    coder: Info,
}
// SAFETY: cada uno lo usa un hilo cada vez: el que escucha, el suyo, y el que manda, tras un `Mutex`.
unsafe impl Send for Client {}

impl Drop for Client {
    fn drop(&mut self) {
        // SAFETY: nadie más los tiene.
        unsafe {
            (alsa().snd_midi_event_free)(self.coder);
            (alsa().snd_seq_close)(self.seq);
        }
    }
}

impl Client {
    fn open(name: &CStr, streams: c_int, caps: c_uint) -> Result<Self, String> {
        let a = ALSA.as_ref().ok_or("no está libasound")?;
        // SAFETY: cada función recibe lo que ha dado la anterior, y lo que falla no sigue.
        unsafe {
            let mut coder = null_mut();
            (a.snd_midi_event_new)(16, &mut coder);
            let mut seq = null_mut();
            let failed = (a.snd_seq_open)(&mut seq, c"default".as_ptr(), streams, 0);
            if failed < 0 {
                (a.snd_midi_event_free)(coder);
                return Err(format!("el secuenciador de ALSA no abre ({failed})"));
            }
            (a.snd_midi_event_no_status)(coder, 1);
            (a.snd_seq_set_client_name)(seq, name.as_ptr());
            let port = (a.snd_seq_create_simple_port)(seq, name.as_ptr(), caps, GENERIC);
            Ok(Client { seq, port, coder })
        }
    }

    fn id(&self) -> c_int {
        // SAFETY: está abierto.
        unsafe { (alsa().snd_seq_client_id)(self.seq) }
    }

    /// Lo próximo que llegue. Espera lo que haga falta; `None`, si ya no va a llegar nada.
    fn next(&self) -> Option<Event> {
        loop {
            let mut event = null_mut();
            // SAFETY: lo que apunta vale hasta la siguiente llamada, y se copia aquí.
            unsafe {
                match (alsa().snd_seq_event_input)(self.seq, &mut event) {
                    // Han llegado más de los que caben: se han perdido, pero se sigue.
                    NO_SPACE => continue,
                    failed if failed < 0 || event.is_null() => return None,
                    _ => return Some(*event),
                }
            }
        }
    }

    /// El mensaje que lleva un evento, si es uno corto.
    fn decode(&self, event: &Event) -> Option<Vec<u8>> {
        let mut bytes = [0; 16];
        // SAFETY: no escribe más de lo que cabe.
        let long = unsafe { (alsa().snd_midi_event_decode)(self.coder, bytes.as_mut_ptr(), bytes.len() as c_long, event) };
        super::messages(bytes.get(..usize::try_from(long).ok()?)?).next().map(<[u8]>::to_vec)
    }

    fn encode(&self, data: &[u8]) -> Option<Event> {
        let mut event = Event::default();
        // SAFETY: lee los bytes que se le dicen.
        unsafe {
            (alsa().snd_midi_event_reset_encode)(self.coder);
            (alsa().snd_midi_event_encode)(self.coder, data.as_ptr(), data.len() as c_long, &mut event);
        }
        event.source.port = self.port as c_uchar;
        // 255: no ha salido ninguno entero.
        (event.kind != 255).then_some(event)
    }
}

/// Los puertos de los demás, menos los de los clientes `ours` y los del sistema.
fn list(seq: Seq, ours: &[c_int]) -> Vec<Port> {
    let a = alsa();
    let mut out = Vec::new();
    // SAFETY: la información se pide y se suelta aquí, y los nombres se copian antes.
    unsafe {
        let text = |s: *const c_char| CStr::from_ptr(s).to_string_lossy().into_owned();
        let (mut client, mut port) = (null_mut(), null_mut());
        (a.snd_seq_client_info_malloc)(&mut client);
        (a.snd_seq_port_info_malloc)(&mut port);
        (a.snd_seq_client_info_set_client)(client, -1);
        while (a.snd_seq_query_next_client)(seq, client) >= 0 {
            let id = (a.snd_seq_client_info_get_client)(client);
            if id == SYSTEM || ours.contains(&id) {
                continue;
            }
            let of = text((a.snd_seq_client_info_get_name)(client));
            (a.snd_seq_port_info_set_client)(port, id);
            (a.snd_seq_port_info_set_port)(port, -1);
            while (a.snd_seq_query_next_port)(seq, port) >= 0 {
                let caps = (a.snd_seq_port_info_get_capability)(port);
                let own = text((a.snd_seq_port_info_get_name)(port));
                // «Teclado MIDI 1» ya dice de quién es; «Puerto 1», no.
                let name = if own.starts_with(&of) { own } else { format!("{of} {own}") };
                let id = format!("{id}:{}", (a.snd_seq_port_info_get_port)(port));
                for (input, needs) in [(true, READ), (false, WRITE)] {
                    if caps & needs == needs && caps & NO_EXPORT == 0 {
                        out.push(Port { id: id.clone(), name: name.clone(), input });
                    }
                }
            }
        }
        (a.snd_seq_client_info_free)(client);
        (a.snd_seq_port_info_free)(port);
    }
    out
}

fn address(id: &str) -> Option<Address> {
    let (client, port) = id.split_once(':')?;
    Some(Address { client: client.parse().ok()?, port: port.parse().ok()? })
}

/// Por donde se manda. El propio secuenciador espera a la hora de cada mensaje.
struct Output {
    client: Client,
    queue: c_int,
    /// Lo que hay que restar a `now` para tener la hora de la cola, y cuándo se midió.
    start: f64,
    measured: f64,
}

/// Cada cuánto se vuelve a mirar si los dos relojes van a la par, y lo que se deja pasar, en ms.
const MEASURE: f64 = 2000.0;
const SLACK: f64 = 1.0;

impl Output {
    fn open() -> Result<Self, String> {
        let client = Client::open(c"mudio", OUTPUT, READ | NO_EXPORT)?;
        // SAFETY: está abierto.
        let queue = unsafe {
            let queue = (alsa().snd_seq_alloc_queue)(client.seq);
            (alsa().snd_seq_control_queue)(client.seq, queue, START, 0, null_mut());
            (alsa().snd_seq_drain_output)(client.seq);
            queue
        };
        if queue < 0 {
            return Err(format!("ALSA no da una cola ({queue})"));
        }
        let mut output = Output { client, queue, start: 0.0, measured: f64::NEG_INFINITY };
        output.start = output.measure();
        Ok(output)
    }

    fn measure(&mut self) -> f64 {
        self.measured = now();
        // SAFETY: lo que se pide se suelta aquí, y la hora se copia antes.
        let time = unsafe {
            let mut status = null_mut();
            (alsa().snd_seq_queue_status_malloc)(&mut status);
            (alsa().snd_seq_get_queue_status)(self.client.seq, self.queue, status);
            let time = *(alsa().snd_seq_queue_status_get_real_time)(status);
            (alsa().snd_seq_queue_status_free)(status);
            time
        };
        self.measured - (time.seconds as f64 * 1e3 + time.nanos as f64 * 1e-6)
    }

    fn send(&mut self, to: Address, data: &[u8], at: Option<f64>) {
        let Some(mut event) = self.client.encode(data) else { return };
        event.dest = to;
        event.queue = DIRECT;
        if let Some(at) = at.filter(|&at| at > now()) {
            if now() - self.measured > MEASURE {
                let start = self.measure();
                if (start - self.start).abs() > SLACK {
                    self.start = start;
                }
            }
            let ms = (at - self.start).max(0.0);
            event.queue = self.queue as c_uchar;
            event.flags |= REAL;
            event.time = Time { seconds: (ms / 1e3) as c_uint, nanos: (ms % 1e3 * 1e6) as c_uint };
        }
        // SAFETY: el evento va entero dentro: es un mensaje corto.
        unsafe { (alsa().snd_seq_event_output_direct)(self.client.seq, &mut event) };
    }
}

struct Shared {
    ports: Mutex<Vec<Port>>,
    output: Mutex<Output>,
}

/// Vive mientras el programa: el hilo que escucha no acaba.
pub struct Midi(Arc<Shared>);

impl Midi {
    pub fn open(sink: Sink) -> Result<Self, String> {
        now();
        let input = Client::open(c"mudio", INPUT, WRITE | NO_EXPORT)?;
        let shared = Arc::new(Shared { ports: Mutex::default(), output: Mutex::new(Output::open()?) });
        // SAFETY: está abierto.
        unsafe { (alsa().snd_seq_connect_from)(input.seq, input.port, SYSTEM, ANNOUNCE) };
        shared.connect(&input);
        let listening = shared.clone();
        std::thread::Builder::new().name("midi".into()).spawn(move || {
            while let Some(event) = input.next() {
                let at = now();
                if CHANGES.contains(&event.kind) {
                    if listening.connect(&input) {
                        sink(Heard::Ports { ports: listening.ports.lock().unwrap().clone() });
                    }
                } else if let Some(data) = input.decode(&event) {
                    sink(Heard::Message { port: format!("{}:{}", event.source.client, event.source.port), data, at });
                }
            }
        }).map_err(|e| e.to_string())?;
        Ok(Midi(shared))
    }

    pub fn ports(&self) -> Vec<Port> {
        self.0.ports.lock().unwrap().clone()
    }

    pub fn send(&self, message: &Sent) {
        if let Some(to) = address(&message.port) {
            self.0.output.lock().unwrap().send(to, &message.data, message.at);
        }
    }
}

impl Shared {
    /// Se conecta a los que han aparecido, y dice si ha cambiado algo. A los que ya lo estaban, no pasa nada por repetir.
    fn connect(&self, input: &Client) -> bool {
        let output = self.output.lock().unwrap();
        let ports = list(input.seq, &[input.id(), output.client.id()]);
        let mut known = self.ports.lock().unwrap();
        if *known == ports {
            return false;
        }
        for (port, to) in ports.iter().filter_map(|p| Some((p, address(&p.id)?))) {
            let (client, number) = (to.client as c_int, to.port as c_int);
            // SAFETY: los dos están abiertos. Suscribirse es lo que abre el equipo, también para mandarle.
            unsafe {
                if port.input {
                    (alsa().snd_seq_connect_from)(input.seq, input.port, client, number);
                } else {
                    (alsa().snd_seq_connect_to)(output.client.seq, output.client.port, client, number);
                }
            }
        }
        *known = ports;
        true
    }
}

#[cfg(test)]
pub mod fake {
    use super::*;
    use std::ffi::CString;
    use std::sync::mpsc::{Receiver, channel};
    use std::time::Duration;

    /// Otro programa del secuenciador, con una entrada y una salida.
    pub struct Device {
        output: Client,
        received: Receiver<(Vec<u8>, f64)>,
    }

    /// Aquí los avisos llegan a su hilo: basta con esperar.
    pub fn rest(time: Duration) {
        std::thread::sleep(time);
    }

    impl Device {
        pub fn plug(name: &str) -> Result<Self, String> {
            now();
            let name = CString::new(name).unwrap();
            let input = Client::open(&name, INPUT, WRITE)?;
            let output = Client::open(&name, OUTPUT, READ)?;
            let (tell, received) = channel();
            std::thread::spawn(move || {
                while let Some(event) = input.next() {
                    let at = now();
                    if let Some(data) = input.decode(&event) {
                        let _ = tell.send((data, at));
                    }
                }
            });
            Ok(Device { output, received })
        }

        /// A quien esté suscrito.
        pub fn play(&self, data: &[u8]) {
            let mut event = self.output.encode(data).unwrap();
            event.dest = Address { client: 254, port: 253 };
            event.queue = DIRECT;
            // SAFETY: como en `Output::send`.
            assert!(unsafe { (alsa().snd_seq_event_output_direct)(self.output.seq, &mut event) } >= 0);
        }

        pub fn received(&self, count: usize, wait: Duration) -> Vec<(Vec<u8>, f64)> {
            (0..count).map(|i| self.received.recv_timeout(wait).unwrap_or_else(|_| panic!("solo han llegado {i}"))).collect()
        }
    }
}
