//! Un plugin abierto: su sonido, sus mandos, su estado y su ventana. Todo menos `Voice` va en el hilo de la ventana, como manda VST 3.

use super::com::*;
use super::objects::*;
use super::room::{Cue, MAX_BLOCK, Song};
use serde::Serialize;
use std::mem::zeroed;
use std::ptr::null_mut;
use std::sync::mpsc::{Receiver, Sender, channel};
use windows::core::{ComObject, GUID, HRESULT, Interface};

/// Un mando que se puede mover.
#[derive(Debug, Serialize)]
pub struct Knob {
    pub id: u32,
    pub name: String,
    pub units: String,
    /// 0, continuo; si no, los saltos que tiene.
    pub steps: i32,
    /// De 0 a 1, como el de ahora.
    pub default: f64,
    pub value: f64,
    /// Si se puede grabar.
    pub moves: bool,
}

pub struct Plugin {
    component: IComponent,
    processor: IAudioProcessor,
    controller: Option<IEditController>,
    /// El de los mandos es otro objeto, y hay que cerrarlo aparte.
    apart: bool,
    links: Option<[IConnectionPoint; 2]>,
    /// Lo que se mueve en su ventana, para el sonido.
    edits: Sender<(u32, f64)>,
    // Lo que se le ha prestado tiene que durar lo que él.
    _app: IHostApplication,
    _handler: IComponentHandler,
}

fn check(status: HRESULT, what: &str) -> Result<(), String> {
    if status == OK { Ok(()) } else { Err(format!("{what} ({:#x})", status.0)) }
}

/// # Safety
/// La fábrica tiene que ser la de un plugin abierto.
unsafe fn make<T: Interface>(factory: &IPluginFactory, class: &GUID) -> Option<T> {
    let mut raw = null_mut();
    // SAFETY: lo garantiza quien llama.
    unsafe { if factory.create(class, &T::IID, &mut raw) == OK { own(raw) } else { None } }
}

impl Plugin {
    /// `said` se entera de lo que se hace en su ventana.
    ///
    /// # Safety
    /// La fábrica tiene que ser la de un plugin abierto, y todo lo suyo se tiene que llamar desde este hilo.
    pub unsafe fn new(factory: &IPluginFactory, class: &GUID, rate: f64, state: &[u8], offline: bool, said: impl Fn(Said) + 'static) -> Result<(Plugin, Voice), String> {
        // SAFETY: lo garantiza quien llama; los punteros que se dan son de aquí y duran lo que la llamada o lo que el plugin.
        unsafe {
            let app: IHostApplication = App.into();
            let component: IComponent = make(factory, class).ok_or("no se puede crear")?;
            check(component.initialize(lend(&app)), "no arranca")?;
            let processor: IAudioProcessor = component.cast().map_err(|_| "no suena")?;
            let both = component.cast::<IEditController>().ok();
            let apart = both.is_none();
            let controller = both.or_else(|| {
                let mut id = GUID::zeroed();
                if component.controller_class(&mut id) != OK {
                    return None;
                }
                make::<IEditController>(factory, &id).filter(|c| c.initialize(lend(&app)) == OK)
            });
            let (edits, heard) = channel();
            let to_sound = edits.clone();
            let handler: IComponentHandler = Handler(Box::new(move |what| {
                if let Said::Edit(id, value) = what {
                    let _ = to_sound.send((id, value));
                }
                said(what);
            })).into();
            let mut links = None;
            if let Some(c) = &controller {
                c.set_handler(lend(&handler));
                if apart && let (Ok(a), Ok(b)) = (component.cast::<IConnectionPoint>(), c.cast::<IConnectionPoint>()) {
                    a.connect(lend(&b));
                    b.connect(lend(&a));
                    links = Some([a, b]);
                }
            }
            let plugin = Plugin { component, processor, controller, apart, links, edits, _app: app, _handler: handler };
            plugin.restore(state);
            let voice = plugin.voice(rate, offline, heard)?;
            Ok((plugin, voice))
        }
    }

    /// Lo prepara para sonar, en estéreo donde se deje.
    unsafe fn voice(&self, rate: f64, offline: bool, edits: Receiver<(u32, f64)>) -> Result<Voice, String> {
        // SAFETY: como `new`.
        unsafe {
            let (component, processor) = (&self.component, &self.processor);
            let [ins, outs] = [IN, OUT].map(|way| component.bus_count(AUDIO, way).max(0));
            // Los que no se usan (cadenas laterales y salidas sueltas) siguen como vengan.
            let wanted = |way, count| -> Vec<u64> {
                (0..count).map(|i| {
                    let mut now = STEREO;
                    if i > 0 { processor.arrangement(way, i, &mut now); }
                    now
                }).collect()
            };
            let (mut from, mut to) = (wanted(IN, ins), wanted(OUT, outs));
            processor.set_arrangements(from.as_mut_ptr(), ins, to.as_mut_ptr(), outs);
            // 0, sonando; 2, sin prisa.
            let mode = if offline { 2 } else { 0 };
            let mut setup = ProcessSetup { mode, sample_size: 0, max_block: MAX_BLOCK as i32, rate };
            check(processor.setup(&mut setup), "no admite esta frecuencia")?;
            let sides = |way, count| -> Vec<usize> {
                (0..count).map(|i| {
                    let mut info: BusInfo = zeroed();
                    if component.bus_info(AUDIO, way, i, &mut info) == OK { info.channels.clamp(0, 64) as usize } else { 0 }
                }).collect()
            };
            let (inputs, outputs) = (Buses::new(&sides(IN, ins)), Buses::new(&sides(OUT, outs)));
            for (way, count) in [(IN, ins), (OUT, outs)] {
                (0..count).for_each(|i| { let _ = component.activate_bus(AUDIO, way, i, u8::from(i == 0)); });
            }
            let notes = component.bus_count(EVENTS, IN) > 0;
            if notes {
                component.activate_bus(EVENTS, IN, 0, 1);
            }
            check(component.set_active(1), "no se activa")?;
            // Los hay que no lo hacen y contestan que no.
            processor.set_processing(1);
            Ok(Voice {
                processor: processor.clone(), inputs, outputs, notes, edits, mode, rate, played: 0, held: Vec::with_capacity(256),
                events: Events::default().into(), changes: Changes::default().into(), changed: Changes::default().into(),
            })
        }
    }

    pub fn latency(&self) -> u32 {
        // SAFETY: como `new`.
        unsafe { self.processor.latency() }
    }

    /// El plugin ha pedido volver a empezar: ha cambiado su retraso, por ejemplo. El sonido tiene que estar parado.
    pub fn restart(&self) {
        // SAFETY: como `new`.
        unsafe {
            self.processor.set_processing(0);
            self.component.set_active(0);
            self.component.set_active(1);
            self.processor.set_processing(1);
        }
    }

    /// Lo suyo, para el proyecto: lo que mide la parte del sonido, esa parte y la de los mandos.
    pub fn state(&self) -> Vec<u8> {
        // SAFETY: como `new`.
        unsafe {
            let sound = Stream::written(|s| self.component.state(lend(s)));
            let knobs = self.controller.as_ref().map(|c| Stream::written(|s| c.state(lend(s)))).unwrap_or_default();
            [&(sound.len() as u32).to_le_bytes(), &sound[..], &knobs[..]].concat()
        }
    }

    /// Pone uno de `state`. Vacío, el de fábrica: la parte de los mandos se entera igual.
    pub fn restore(&self, state: &[u8]) {
        let saved = state.split_first_chunk::<4>().and_then(|(size, rest)| rest.split_at_checked(u32::from_le_bytes(*size) as usize));
        // SAFETY: como `new`.
        unsafe {
            let sound = match saved {
                Some((sound, _)) if !sound.is_empty() => {
                    self.component.set_state(lend(&Stream::new(sound.into())));
                    sound.to_vec()
                }
                _ => Stream::written(|s| self.component.state(lend(s))),
            };
            let Some(c) = &self.controller else { return };
            if !sound.is_empty() {
                c.set_component_state(lend(&Stream::new(sound)));
            }
            if let Some((_, knobs)) = saved && !knobs.is_empty() {
                c.set_state(lend(&Stream::new(knobs.into())));
            }
        }
    }

    /// Los que se ven, en su orden.
    pub fn knobs(&self) -> Vec<Knob> {
        let Some(c) = &self.controller else { return Vec::new() };
        // SAFETY: como `new`.
        unsafe {
            (0..c.count()).filter_map(|i| {
                let mut info: ParameterInfo = zeroed();
                if c.info(i, &mut info) != OK || info.flags & (READ_ONLY | HIDDEN) != 0 {
                    return None;
                }
                Some(Knob {
                    id: info.id, name: wide_text(&info.title), units: wide_text(&info.units), steps: info.steps,
                    default: info.default, value: c.get(info.id), moves: info.flags & CAN_AUTOMATE != 0,
                })
            }).collect()
        }
    }

    /// Lo que pone en su mando con ese valor.
    pub fn text(&self, id: u32, value: f64) -> String {
        let mut out = [0; 128];
        // SAFETY: como `new`; caben 128.
        match &self.controller {
            Some(c) if unsafe { c.text_of(id, value, out.as_mut_ptr()) } == OK => wide_text(&out),
            _ => String::new(),
        }
    }

    /// Mueve un mando desde fuera: se entera su ventana y, con `sound`, lo que suena.
    pub fn set(&self, id: u32, value: f64, sound: bool) {
        if let Some(c) = &self.controller {
            // SAFETY: como `new`.
            unsafe { c.set(id, value) };
        }
        if sound {
            let _ = self.edits.send((id, value));
        }
    }

    pub fn view(&self) -> Option<IPlugView> {
        // SAFETY: como `new`.
        unsafe { own(self.controller.as_ref()?.create_view(c"editor".as_ptr())) }
    }
}

impl Drop for Plugin {
    fn drop(&mut self) {
        // SAFETY: como `new`. En el orden que manda VST 3, y con el sonido ya parado.
        unsafe {
            self.processor.set_processing(0);
            self.component.set_active(0);
            if let Some([a, b]) = &self.links {
                a.disconnect(lend(b));
                b.disconnect(lend(a));
            }
            if let Some(c) = &self.controller {
                c.set_handler(null_mut());
                if self.apart {
                    c.terminate();
                }
            }
            self.component.terminate();
        }
    }
}

/// Las entradas o las salidas de un plugin, con su sitio para cada lado.
struct Buses {
    sound: Vec<Vec<f32>>,
    _sides: Vec<Vec<*mut f32>>,
    list: Vec<Bus>,
}

impl Buses {
    fn new(sides: &[usize]) -> Buses {
        let mut sound = vec![vec![0.0; MAX_BLOCK]; sides.iter().sum()];
        let mut left = sound.iter_mut();
        let mut pointers: Vec<Vec<*mut f32>> = sides.iter().map(|&n| left.by_ref().take(n).map(|s| s.as_mut_ptr()).collect()).collect();
        let list = pointers.iter_mut().map(|p| Bus { channels: p.len() as i32, silent: 0, sides: p.as_mut_ptr() }).collect();
        Buses { sound, _sides: pointers, list }
    }
    /// Los lados del primero, que es el que se usa.
    fn main(&self) -> usize {
        self.list.first().map_or(0, |b| b.channels as usize)
    }
}

/// Lo que suena de un plugin. Es del hilo de audio.
pub struct Voice {
    processor: IAudioProcessor,
    inputs: Buses,
    outputs: Buses,
    notes: bool,
    edits: Receiver<(u32, f64)>,
    mode: i32,
    rate: f64,
    played: i64,
    /// Las que suenan: identificador y nota.
    held: Vec<(i32, i16)>,
    events: ComObject<Events>,
    changes: ComObject<Changes>,
    /// Lo que mueve él solo. No se mira, pero los hay que lo piden.
    changed: ComObject<Changes>,
}
// SAFETY: VST 3 deja sonar en otro hilo que el de la ventana, siempre en uno.
unsafe impl Send for Voice {}

impl Voice {
    /// Un bloque. `output` llega con cualquier cosa.
    pub fn play(&mut self, input: &[[f32; MAX_BLOCK]; 2], output: &mut [[f32; MAX_BLOCK]; 2], frames: usize, cues: &[Cue], song: Song) {
        let (events, changes) = (self.events.all(), &self.changes);
        events.clear();
        changes.clear();
        self.changed.clear();
        for (id, value) in self.edits.try_iter() {
            changes.put(id, 0, value);
        }
        let event = |at: u32, kind, what| Event { bus: 0, offset: at.min(frames.saturating_sub(1) as u32) as i32, beats: song.beats, flags: 1, kind, what };
        let off = |at, id, pitch| event(at, 1, What { off: NoteOff { channel: 0, pitch, velocity: 0.0, id, tuning: 0.0 } });
        for cue in cues {
            match *cue {
                Cue::On { at, id, note, velocity } => {
                    let pitch = note.round().clamp(0.0, 127.0);
                    let on = NoteOn { channel: 0, pitch: pitch as i16, tuning: 100.0 * (note - pitch), velocity, length: 0, id };
                    events.push(event(at, 0, What { on }));
                    self.held.push((id, pitch as i16));
                }
                // Con la nota con la que empezó: los hay que no miran el identificador.
                Cue::Off { at, id } => {
                    if let Some(i) = self.held.iter().position(|h| h.0 == id) {
                        events.push(off(at, id, self.held.swap_remove(i).1));
                    }
                }
                Cue::Knob { at, id, value } => changes.put(id, at.min(frames as u32) as i32, f64::from(value)),
                Cue::Hush => events.extend(self.held.drain(..).map(|(id, pitch)| off(0, id, pitch))),
            }
        }
        let main = self.inputs.main();
        for (i, side) in self.inputs.sound.iter_mut().take(main).enumerate() {
            match (main, i) {
                (1, _) => (0..frames).for_each(|n| side[n] = (input[0][n] + input[1][n]) / 2.0),
                (_, 0 | 1) => side[..frames].copy_from_slice(&input[i][..frames]),
                _ => side[..frames].fill(0.0),
            }
        }
        for bus in self.inputs.list.iter_mut().chain(&mut self.outputs.list) {
            bus.silent = 0;
        }
        self.outputs.sound.iter_mut().for_each(|s| s[..frames].fill(0.0));
        let mut context = Context {
            state: HAS_CONTINUOUS | HAS_TEMPO | HAS_METER | if song.playing { PLAYING | HAS_BEATS | HAS_BAR } else { 0 },
            rate: self.rate, continuous: self.played, tempo: song.tempo, meter: [4, 4], beats: song.beats, bar: (song.beats / 4.0).floor() * 4.0,
            samples: (song.beats * 60.0 / song.tempo.max(1.0) * self.rate) as i64, ..Context::default()
        };
        let mut data = ProcessData {
            mode: self.mode, sample_size: 0, frames: frames as i32,
            inputs: self.inputs.list.len() as i32, outputs: self.outputs.list.len() as i32,
            input: self.inputs.list.as_mut_ptr(), output: self.outputs.list.as_mut_ptr(),
            changes: lend(&changes.to_interface::<IParameterChanges>()), changes_out: lend(&self.changed.to_interface::<IParameterChanges>()),
            events: if self.notes { lend(&self.events.to_interface::<IEventList>()) } else { null_mut() }, events_out: null_mut(),
            context: &mut context,
        };
        // SAFETY: todo lo que lleva es de aquí y dura lo que la llamada: los objetos los sigue teniendo `self`.
        let status = unsafe { self.processor.process(&mut data) };
        self.played += frames as i64;
        let main = if status == OK { self.outputs.main() } else { 0 };
        for (i, side) in output.iter_mut().enumerate() {
            match main {
                0 => side[..frames].fill(0.0),
                n => side[..frames].copy_from_slice(&self.outputs.sound[i.min(n - 1)][..frames]),
            }
        }
        // Uno que se atasca da números que no lo son, y ensuciarían todo lo de detrás.
        for x in output.iter_mut().flat_map(|side| &mut side[..frames]) {
            if !x.is_finite() {
                *x = 0.0;
            }
        }
    }
}
