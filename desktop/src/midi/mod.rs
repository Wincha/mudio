//! Los equipos MIDI donde la ventana no los da (macOS y Linux), hablando directamente con el sistema: CoreMIDI y ALSA. La página
//! los ve como los de un navegador (`src/core/shell-midi.ts`).

#[cfg(target_os = "linux")]
mod alsa;
#[cfg(target_os = "macos")]
mod core_midi;
#[cfg(target_os = "linux")]
use alsa as system;
#[cfg(target_os = "macos")]
use core_midi as system;

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub mod commands;

use serde::{Deserialize, Serialize};

/// Una entrada o una salida de un equipo.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Port {
    pub id: String,
    pub name: String,
    pub input: bool,
}

/// Lo que avisa el sistema. Las horas, en milisegundos del reloj de `system::now`.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Heard {
    /// Los que hay ahora: se ha enchufado o desenchufado algo.
    Ports { ports: Vec<Port> },
    Message { port: String, data: Vec<u8>, at: f64 },
}
#[cfg(not(windows))]
pub type Sink = std::sync::Arc<dyn Fn(Heard) + Send + Sync>;

/// Un mensaje para un equipo. Sin hora, ya.
#[derive(Debug, Deserialize)]
#[cfg_attr(windows, allow(dead_code))]
pub struct Sent {
    pub port: String,
    pub data: Vec<u8>,
    pub at: Option<f64>,
}

/// Los mensajes cortos que hay en unos bytes. Los exclusivos de un fabricante, que son largos y pueden venir a trozos, se saltan.
pub fn messages(bytes: &[u8]) -> impl Iterator<Item = &[u8]> {
    let mut at = 0;
    std::iter::from_fn(move || {
        while at < bytes.len() {
            let long = match bytes[at] {
                0x80..=0xbf | 0xe0..=0xef | 0xf2 => 3,
                0xc0..=0xdf | 0xf1 | 0xf3 => 2,
                0xf6 | 0xf8..=0xff => 1,
                _ => {
                    at += 1;
                    continue;
                }
            };
            let message = bytes.get(at..at + long)?;
            at += long;
            return Some(message);
        }
        None
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn de_unos_bytes_salen_sus_mensajes() {
        let of = |bytes: &[u8]| messages(bytes).map(<[u8]>::to_vec).collect::<Vec<_>>();
        assert_eq!(of(&[0x90, 60, 100, 0xc1, 5, 0xf8, 0x80, 60, 0]), [vec![0x90, 60, 100], vec![0xc1, 5], vec![0xf8], vec![0x80, 60, 0]]);
        // Un exclusivo con un golpe de reloj en medio, y el final de otro.
        assert_eq!(of(&[0xf0, 1, 2, 0xf8, 3, 0xf7, 0xe0, 0, 64]), [vec![0xf8], vec![0xe0, 0, 64]]);
        assert_eq!(of(&[4, 5, 0xf7]), Vec::<Vec<u8>>::new());
        // Cortado.
        assert_eq!(of(&[0x90, 60]), Vec::<Vec<u8>>::new());
    }

    #[test]
    fn lo_que_lee_la_pagina() {
        let port = Port { id: "20:0".into(), name: "Teclado".into(), input: true };
        assert_eq!(serde_json::to_string(&Heard::Ports { ports: vec![port] }).unwrap(), r#"{"ports":[{"id":"20:0","name":"Teclado","input":true}]}"#);
        assert_eq!(serde_json::to_string(&Heard::Message { port: "20:0".into(), data: vec![0x90, 60, 1], at: 1.5 }).unwrap(), r#"{"port":"20:0","data":[144,60,1],"at":1.5}"#);
        let sent: Sent = serde_json::from_str(r#"{"port":"20:0","data":[248],"at":null}"#).unwrap();
        assert!(sent.at.is_none() && sent.data == [248]);
    }

    /// Con un equipo de mentira que hace el propio sistema. Donde no hay MIDI (un WSL, un contenedor) no se puede; con `MUDIO_MIDI`,
    /// tiene que haberlo.
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[test]
    fn un_equipo_se_ve_se_oye_y_recibe_a_su_hora() {
        use std::sync::{Arc, mpsc::channel};
        use std::time::Duration;
        const NAME: &str = "Caja de ritmos ñ";
        const LATER: f64 = 80.0;
        let device = match system::fake::Device::plug(NAME) {
            Ok(device) => device,
            Err(e) => {
                assert!(std::env::var("MUDIO_MIDI").unwrap_or_default().is_empty(), "este sistema no tiene MIDI: {e}");
                return;
            }
        };
        let (tell, heard) = channel();
        let midi = system::Midi::open(Arc::new(move |h| drop(tell.send(h)))).unwrap();
        let ports = midi.ports();
        let of = |input: bool| ports.iter().find(|p| p.input == input && p.name.contains(NAME)).unwrap_or_else(|| panic!("{ports:?}")).id.clone();

        let before = system::now();
        device.play(&[0x90, 60, 100]);
        device.play(&[0xe0, 0, 64]);
        for want in [vec![0x90, 60, 100], vec![0xe0, 0, 64]] {
            // Puede avisar antes de que ha cambiado algo.
            let (port, data, at) = loop {
                if let Heard::Message { port, data, at } = heard.recv_timeout(Duration::from_secs(3)).expect("no ha llegado") {
                    break (port, data, at);
                }
            };
            assert_eq!((port, data), (of(true), want));
            assert!((before - 1.0..before + 500.0).contains(&at), "{before} {at}");
        }

        let start = system::now();
        for (data, at) in [(vec![0x80, 60, 0], Some(start + LATER)), (vec![0x90, 60, 90], Some(start + LATER)), (vec![0xfa], None), (vec![0xf8], Some(start - 5.0))] {
            midi.send(&Sent { port: of(false), data, at });
        }
        // A uno que ya no está no le llega a nadie.
        midi.send(&Sent { port: "99999:0".into(), data: vec![0xf8], at: None });
        let mut got = device.received(4, Duration::from_secs(3));
        // A un equipo virtual, macOS le puede entregar todo ya, cada cosa con su hora: es él quien espera.
        got.sort_by(|a, b| a.1.total_cmp(&b.1));
        assert_eq!(got.iter().map(|(data, _)| data.clone()).collect::<Vec<_>>(), [got[0].0.clone(), got[1].0.clone(), vec![0x80, 60, 0], vec![0x90, 60, 90]]);
        assert!([0xf8, 0xfa].iter().all(|b| got[..2].iter().any(|m| m.0 == [*b])), "{got:?}");
        assert!(got[1].1 - start < LATER / 2.0, "{start} {got:?}");
        // La máquina de los tests puede ir cargada: tarde, algo; pronto, nada.
        for (_, at) in &got[2..] {
            assert!((LATER - 1.0..LATER + 60.0).contains(&(at - start)), "{start} {got:?}");
        }

        // Lo que se enchufa y se desenchufa después.
        let there = |ports: &[Port]| ports.iter().any(|p| p.input && p.name.contains("Otro"));
        let until = |want: bool| {
            let told = (0..60).any(|_| {
                system::fake::rest(Duration::from_millis(50));
                heard.try_iter().any(|h| matches!(h, Heard::Ports { ports } if there(&ports) == want))
            });
            assert!(told && there(&midi.ports()) == want, "{want} {:?}", midi.ports());
        };
        let other = system::fake::Device::plug("Otro").unwrap();
        until(true);
        drop(other);
        until(false);
    }
}
