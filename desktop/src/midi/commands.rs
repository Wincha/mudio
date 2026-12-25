//! Lo que puede pedir la página.

use super::{Port, Sent, system};
use std::sync::{Arc, Mutex};
use tauri::{State, WebviewWindow};

/// El MIDI del sistema, desde que lo pide la página.
#[derive(Default)]
pub struct Midi(Mutex<Option<system::Midi>>);

/// Los equipos que hay. Desde aquí, lo que pase llega con el evento `desktop-midi`.
#[tauri::command]
pub fn midi_open(window: WebviewWindow, midi: State<Midi>) -> Result<Vec<Port>, String> {
    let mut midi = midi.0.lock().unwrap();
    if midi.is_none() {
        *midi = Some(system::Midi::open(Arc::new(move |heard| {
            if let Ok(detail) = serde_json::to_string(&heard) {
                let _ = window.eval(format!("dispatchEvent(new CustomEvent('desktop-midi', {{ detail: {detail} }}))"));
            }
        }))?);
    }
    Ok(midi.as_ref().map(system::Midi::ports).unwrap_or_default())
}

/// La hora con la que van los mensajes, en milisegundos.
#[tauri::command]
pub fn midi_now() -> f64 {
    system::now()
}

#[tauri::command]
pub fn midi_send(midi: State<Midi>, messages: Vec<Sent>) {
    if let Some(midi) = midi.0.lock().unwrap().as_ref() {
        messages.iter().for_each(|m| midi.send(m));
    }
}
