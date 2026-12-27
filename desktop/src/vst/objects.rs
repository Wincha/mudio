//! Los objetos que un plugin espera de quien lo abre: por donde pide mensajes, dice que se ha movido un mando, lee y escribe su
//! estado y recibe notas y mandos.

use super::com::*;
use std::cell::{Cell, RefCell, UnsafeCell};
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char, c_void};
use windows::Win32::Foundation::E_NOINTERFACE;
use windows::core::{ComObject, GUID, HRESULT, Interface, implement};

/// Da un objeto a quien lo pide, con su cuenta.
///
/// # Safety
/// `out` tiene que ser válido.
unsafe fn give<T: Interface>(object: &T, interface: *const GUID, out: *mut *mut c_void) -> HRESULT {
    // SAFETY: lo garantiza quien llama.
    unsafe { object.query(interface, out) }
}

#[implement(IHostApplication)]
pub struct App;

impl IHostApplication_Impl for App_Impl {
    unsafe fn name(&self, out: *mut u16) -> HRESULT {
        for (i, letter) in "mudio".encode_utf16().chain([0]).enumerate() {
            // SAFETY: caben 128.
            unsafe { *out.add(i) = letter };
        }
        OK
    }
    unsafe fn create(&self, class: *const GUID, interface: *const GUID, out: *mut *mut c_void) -> HRESULT {
        // SAFETY: los punteros son del plugin, que los da válidos.
        unsafe {
            *out = std::ptr::null_mut();
            match *class {
                IMessage::IID => give(&IMessage::from(Message::default()), interface, out),
                IAttributeList::IID => give(&IAttributeList::from(Attributes::default()), interface, out),
                _ => E_NOINTERFACE,
            }
        }
    }
}

#[implement(IMessage)]
struct Message {
    id: RefCell<CString>,
    attributes: IAttributeList,
}
impl Default for Message {
    fn default() -> Self {
        Message { id: RefCell::default(), attributes: Attributes::default().into() }
    }
}
impl IMessage_Impl for Message_Impl {
    unsafe fn id(&self) -> *const c_char {
        self.id.borrow().as_ptr()
    }
    unsafe fn set_id(&self, id: *const c_char) {
        // SAFETY: un texto con su cero, o nada.
        *self.id.borrow_mut() = if id.is_null() { CString::default() } else { unsafe { CStr::from_ptr(id) }.into() };
    }
    unsafe fn attributes(&self) -> *mut c_void {
        // Prestado: es del mensaje.
        self.attributes.as_raw()
    }
}

enum Value {
    Int(i64),
    Float(f64),
    Text(Vec<u16>),
    Bytes(Vec<u8>),
}

#[implement(IAttributeList)]
#[derive(Default)]
struct Attributes(RefCell<HashMap<CString, Value>>);

impl Attributes {
    unsafe fn put(&self, id: *const c_char, value: Value) -> HRESULT {
        if id.is_null() {
            return BAD;
        }
        // SAFETY: un texto con su cero.
        self.0.borrow_mut().insert(unsafe { CStr::from_ptr(id) }.into(), value);
        OK
    }
    unsafe fn take(&self, id: *const c_char, read: impl FnOnce(&Value) -> bool) -> HRESULT {
        // SAFETY: igual.
        let found = !id.is_null() && self.0.borrow().get(unsafe { CStr::from_ptr(id) }).is_some_and(read);
        if found { OK } else { NO }
    }
}
// SAFETY, en todas: los punteros son del plugin y miden lo que dice.
impl IAttributeList_Impl for Attributes_Impl {
    unsafe fn set_int(&self, id: *const c_char, value: i64) -> HRESULT {
        unsafe { self.put(id, Value::Int(value)) }
    }
    unsafe fn int(&self, id: *const c_char, out: *mut i64) -> HRESULT {
        unsafe { self.take(id, |v| if let Value::Int(x) = v { *out = *x; true } else { false }) }
    }
    unsafe fn set_float(&self, id: *const c_char, value: f64) -> HRESULT {
        unsafe { self.put(id, Value::Float(value)) }
    }
    unsafe fn float(&self, id: *const c_char, out: *mut f64) -> HRESULT {
        unsafe { self.take(id, |v| if let Value::Float(x) = v { *out = *x; true } else { false }) }
    }
    unsafe fn set_string(&self, id: *const c_char, text: *const u16) -> HRESULT {
        unsafe {
            let length = (0..).take_while(|&i| *text.add(i) != 0).count();
            self.put(id, Value::Text(std::slice::from_raw_parts(text, length + 1).into()))
        }
    }
    unsafe fn string(&self, id: *const c_char, out: *mut u16, bytes: u32) -> HRESULT {
        unsafe {
            self.take(id, |v| {
                let Value::Text(x) = v else { return false };
                let room = bytes as usize / 2;
                if room > 0 {
                    let count = x.len().min(room);
                    out.copy_from_nonoverlapping(x.as_ptr(), count);
                    *out.add(count - 1) = 0;
                }
                true
            })
        }
    }
    unsafe fn set_binary(&self, id: *const c_char, data: *const c_void, bytes: u32) -> HRESULT {
        unsafe { self.put(id, Value::Bytes(if bytes == 0 { Vec::new() } else { std::slice::from_raw_parts(data.cast(), bytes as usize).into() })) }
    }
    unsafe fn binary(&self, id: *const c_char, out: *mut *const c_void, bytes: *mut u32) -> HRESULT {
        // Prestado: vale mientras no se cambie.
        unsafe { self.take(id, |v| if let Value::Bytes(x) = v { (*out, *bytes) = (x.as_ptr().cast(), x.len() as u32); true } else { false }) }
    }
}

/// Lo que hace el usuario en la ventana del plugin, y lo que cambia por dentro.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Said {
    Begin(u32),
    Edit(u32, f64),
    End(u32),
    /// Han cambiado cosas: ver `RestartFlags`.
    Restart(i32),
}

#[implement(IComponentHandler)]
pub struct Handler(pub Box<dyn Fn(Said)>);

impl IComponentHandler_Impl for Handler_Impl {
    unsafe fn begin(&self, id: u32) -> HRESULT {
        (self.0)(Said::Begin(id));
        OK
    }
    unsafe fn edit(&self, id: u32, value: f64) -> HRESULT {
        (self.0)(Said::Edit(id, value));
        OK
    }
    unsafe fn end(&self, id: u32) -> HRESULT {
        (self.0)(Said::End(id));
        OK
    }
    unsafe fn restart(&self, flags: i32) -> HRESULT {
        (self.0)(Said::Restart(flags));
        OK
    }
}

/// El plugin quiere otro tamaño para su ventana.
#[implement(IPlugFrame)]
pub struct Frame(pub Box<dyn Fn(ViewRect)>);

impl IPlugFrame_Impl for Frame_Impl {
    unsafe fn resize(&self, _view: *mut c_void, size: *mut ViewRect) -> HRESULT {
        // SAFETY: del plugin.
        (self.0)(unsafe { *size });
        OK
    }
}

/// Un estado, en memoria.
#[implement(IBStream)]
#[derive(Default)]
pub struct Stream {
    bytes: RefCell<Vec<u8>>,
    at: Cell<usize>,
}

impl Stream {
    pub fn new(bytes: Vec<u8>) -> IBStream {
        Stream { bytes: bytes.into(), at: Cell::new(0) }.into()
    }
    /// Lo que se escriba a través de `write`, acabado.
    pub fn written(write: impl FnOnce(&IBStream) -> HRESULT) -> Vec<u8> {
        let stream = ComObject::new(Stream::default());
        if write(&stream.to_interface()) == OK { stream.bytes.take() } else { Vec::new() }
    }
}

impl IBStream_Impl for Stream_Impl {
    unsafe fn read(&self, to: *mut c_void, bytes: i32, done: *mut i32) -> HRESULT {
        let all = self.bytes.borrow();
        let left = all.get(self.at.get()..).unwrap_or(&[]);
        let count = left.len().min(bytes.max(0) as usize);
        // SAFETY: del plugin, que pide lo que le cabe.
        unsafe {
            to.cast::<u8>().copy_from_nonoverlapping(left.as_ptr(), count);
            if !done.is_null() {
                *done = count as i32;
            }
        }
        self.at.set(self.at.get() + count);
        OK
    }
    unsafe fn write(&self, from: *const c_void, bytes: i32, done: *mut i32) -> HRESULT {
        let mut all = self.bytes.borrow_mut();
        let (at, count) = (self.at.get(), bytes.max(0) as usize);
        if all.len() < at + count {
            all.resize(at + count, 0);
        }
        // SAFETY: igual.
        unsafe {
            all.as_mut_ptr().add(at).copy_from_nonoverlapping(from.cast(), count);
            if !done.is_null() {
                *done = count as i32;
            }
        }
        self.at.set(at + count);
        OK
    }
    unsafe fn seek(&self, to: i64, from: i32, now: *mut i64) -> HRESULT {
        let start = match from {
            0 => 0,
            1 => self.at.get() as i64,
            _ => self.bytes.borrow().len() as i64,
        };
        let at = (start + to).max(0);
        self.at.set(at as usize);
        // SAFETY: igual.
        if !now.is_null() {
            unsafe { *now = at };
        }
        OK
    }
    unsafe fn tell(&self, now: *mut i64) -> HRESULT {
        // SAFETY: igual.
        unsafe { *now = self.at.get() as i64 };
        OK
    }
}

/// Las notas de un bloque. Solo la toca el hilo de audio, que la llena antes de llamar al plugin.
#[implement(IEventList)]
#[derive(Default)]
pub struct Events(UnsafeCell<Vec<Event>>);

impl Events {
    #[allow(clippy::mut_from_ref)]
    pub fn all(&self) -> &mut Vec<Event> {
        // SAFETY: un solo hilo, y nadie se queda la referencia.
        unsafe { &mut *self.0.get() }
    }
}
impl IEventList_Impl for Events_Impl {
    unsafe fn count(&self) -> i32 {
        self.all().len() as i32
    }
    unsafe fn get(&self, index: i32, out: *mut Event) -> HRESULT {
        let Some(event) = self.all().get(index as usize) else { return BAD };
        // SAFETY: del plugin.
        unsafe { *out = *event };
        OK
    }
    unsafe fn add(&self, _event: *const Event) -> HRESULT {
        // Las notas que da un plugin no se usan.
        OK
    }
}

/// Los mandos que se mueven en un bloque. Las colas se guardan de uno a otro, para no pedir memoria.
#[implement(IParameterChanges)]
#[derive(Default)]
pub struct Changes {
    queues: UnsafeCell<Vec<ComObject<Queue>>>,
    used: Cell<usize>,
}
#[implement(IParamValueQueue)]
#[derive(Default)]
pub struct Queue {
    id: Cell<u32>,
    points: UnsafeCell<Vec<(i32, f64)>>,
}
impl Queue {
    #[allow(clippy::mut_from_ref)]
    fn all(&self) -> &mut Vec<(i32, f64)> {
        // SAFETY: como `Events`.
        unsafe { &mut *self.points.get() }
    }
}

impl Changes {
    #[allow(clippy::mut_from_ref)]
    fn all(&self) -> &mut Vec<ComObject<Queue>> {
        // SAFETY: como `Events`.
        unsafe { &mut *self.queues.get() }
    }
    pub fn clear(&self) {
        self.used.set(0);
    }
    /// El lugar de su cola.
    fn queue_of(&self, id: u32) -> usize {
        let (all, used) = (self.all(), self.used.get());
        if let Some(i) = all[..used].iter().position(|q| q.id.get() == id) {
            return i;
        }
        if used == all.len() {
            all.push(ComObject::new(Queue::default()));
        }
        all[used].id.set(id);
        all[used].all().clear();
        self.used.set(used + 1);
        used
    }
    pub fn put(&self, id: u32, offset: i32, value: f64) {
        let i = self.queue_of(id);
        self.all()[i].all().push((offset, value));
    }
    fn lend(&self, i: usize) -> *mut c_void {
        // Prestada: sigue siendo de aquí.
        self.all()[i].as_interface::<IParamValueQueue>().as_raw()
    }
}
impl IParameterChanges_Impl for Changes_Impl {
    unsafe fn count(&self) -> i32 {
        self.used.get() as i32
    }
    unsafe fn queue(&self, index: i32) -> *mut c_void {
        if (index as usize) < self.used.get() { self.lend(index as usize) } else { std::ptr::null_mut() }
    }
    unsafe fn add(&self, id: *const u32, index: *mut i32) -> *mut c_void {
        // SAFETY: del plugin.
        unsafe {
            let i = self.queue_of(*id);
            if !index.is_null() {
                *index = i as i32;
            }
            self.lend(i)
        }
    }
}
impl IParamValueQueue_Impl for Queue_Impl {
    unsafe fn id(&self) -> u32 {
        self.id.get()
    }
    unsafe fn count(&self) -> i32 {
        self.all().len() as i32
    }
    unsafe fn point(&self, index: i32, offset: *mut i32, value: *mut f64) -> HRESULT {
        let Some(&point) = self.all().get(index as usize) else { return BAD };
        // SAFETY: del plugin.
        unsafe { (*offset, *value) = point };
        OK
    }
    unsafe fn add(&self, offset: i32, value: f64, index: *mut i32) -> HRESULT {
        self.all().push((offset, value));
        // SAFETY: del plugin.
        if !index.is_null() {
            unsafe { *index = self.all().len() as i32 - 1 };
        }
        OK
    }
}

/// El puntero que se le da a un plugin: prestado, él pide su cuenta si se lo queda.
pub fn lend(object: &impl Interface) -> *mut c_void {
    object.as_raw()
}

/// Lo que da un plugin, que ya viene contado.
///
/// # Safety
/// `raw` tiene que ser de esa interfaz, o nulo.
pub unsafe fn own<T: Interface>(raw: *mut c_void) -> Option<T> {
    // SAFETY: lo garantiza quien llama.
    (!raw.is_null()).then(|| unsafe { T::from_raw(raw) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_mensaje_lleva_lo_que_se_le_pone() {
        let app: IHostApplication = App.into();
        let mut raw = std::ptr::null_mut();
        unsafe {
            let mut name = [1; 128];
            assert_eq!(app.name(name.as_mut_ptr()), OK);
            assert_eq!(wide_text(&name), "mudio");
            assert_eq!(app.create(&IMessage::IID, &IMessage::IID, &mut raw), OK);
            let message: IMessage = own(raw).unwrap();
            assert_eq!(*message.id(), 0);
            message.set_id(c"hola".as_ptr());
            assert_eq!(CStr::from_ptr(message.id()), c"hola");
            let raw = message.attributes();
            let list = IAttributeList::from_raw_borrowed(&raw).unwrap();
            let (mut int, mut float, mut text, mut data, mut size) = (0, 0.0, [0; 4], std::ptr::null(), 0);
            assert_eq!(list.int(c"a".as_ptr(), &mut int), NO);
            list.set_int(c"a".as_ptr(), -7);
            list.set_float(c"b".as_ptr(), 0.5);
            list.set_string(c"c".as_ptr(), windows::core::w!("largo").as_ptr());
            list.set_binary(c"d".as_ptr(), [1u8, 2, 3].as_ptr().cast(), 3);
            assert_eq!((list.int(c"a".as_ptr(), &mut int), int), (OK, -7));
            assert_eq!((list.float(c"b".as_ptr(), &mut float), float), (OK, 0.5));
            assert_eq!(list.float(c"a".as_ptr(), &mut float), NO);
            // Lo que no cabe se corta, siempre con su cero.
            assert_eq!(list.string(c"c".as_ptr(), text.as_mut_ptr(), 8), OK);
            assert_eq!(wide_text(&text), "lar");
            assert_eq!(list.binary(c"d".as_ptr(), &mut data, &mut size), OK);
            assert_eq!(std::slice::from_raw_parts(data.cast::<u8>(), size as usize), [1, 2, 3]);
            // Otra cosa no la damos.
            let mut other = std::ptr::null_mut();
            assert_ne!(app.create(&IPlugView::IID, &IPlugView::IID, &mut other), OK);
            assert!(other.is_null());
        }
    }

    #[test]
    fn un_estado_se_escribe_se_recorre_y_se_lee() {
        let bytes = Stream::written(|s| unsafe {
            let mut now = 0;
            s.write([1u8, 2, 3, 4].as_ptr().cast(), 4, std::ptr::null_mut());
            s.seek(-3, 1, &mut now);
            assert_eq!(now, 1);
            s.write([9u8].as_ptr().cast(), 1, std::ptr::null_mut());
            s.seek(0, 2, &mut now);
            assert_eq!(now, 4);
            s.write([5u8].as_ptr().cast(), 1, std::ptr::null_mut())
        });
        assert_eq!(bytes, [1, 9, 3, 4, 5]);
        assert!(Stream::written(|_| NO).is_empty());
        let stream = Stream::new(bytes);
        let (mut to, mut done) = ([0u8; 8], 0);
        unsafe { stream.read(to.as_mut_ptr().cast(), 8, &mut done) };
        assert_eq!((done, &to[..5]), (5, &[1, 9, 3, 4, 5][..]));
        unsafe { stream.read(to.as_mut_ptr().cast(), 8, &mut done) };
        assert_eq!(done, 0);
    }

    #[test]
    fn los_mandos_de_un_bloque_van_cada_uno_en_su_cola() {
        let changes = ComObject::new(Changes::default());
        for round in 0..2 {
            changes.clear();
            changes.put(7, 0, 0.1);
            changes.put(9, 3, 0.2);
            changes.put(7, 64, 0.3 + round as f64);
            let all: IParameterChanges = changes.to_interface();
            unsafe {
                assert_eq!(all.count(), 2);
                let raw = all.queue(0);
                let queue = IParamValueQueue::from_raw_borrowed(&raw).unwrap();
                let (mut at, mut value) = (0, 0.0);
                assert_eq!((queue.id(), queue.count(), queue.point(1, &mut at, &mut value)), (7, 2, OK));
                assert_eq!((at, value), (64, 0.3 + round as f64));
                assert_ne!(queue.point(2, &mut at, &mut value), OK);
                assert!(all.queue(2).is_null());
            }
        }
    }
}
