# Tocar y grabar con MIDI
> Playing and recording with MIDI

[← mudio](../README.md)

1. En **Configuración › MIDI**, pulsa «Conectar» (cable) o «Buscar…» (Bluetooth). El navegador pide permiso la primera vez, y solo deja usar MIDI en `https` o `localhost`.
   > In **Settings › MIDI**, press "Connect" (USB) or "Search…" (Bluetooth). The browser asks for permission the first time, and only allows MIDI on `https` or `localhost`.
2. Elige un canal en el rack: es el que toca el teclado.
   > Pick a channel in the rack: that's what the keyboard plays.
   - Debajo de los equipos eliges la **sensibilidad de las teclas** (suave, normal, dura o siempre igual) y cuántos semitonos se **transporta**.
     > Below the devices, choose the **key sensitivity** (light, normal, heavy or always the same) and how many semitones to **transpose**.
   - Para tocar **varios sonidos a la vez**, haz que otros canales reciban las notas del elegido (menú del canal, «Recibir notas de…»). Para **partir el teclado**, dale a cada uno su zona, en la regla de su teclado: el bajo a la izquierda y el piano a la derecha.
     > To play **several sounds at once**, make other channels receive the notes of the selected one (channel menu, "Receive notes from…"). To **split the keyboard**, give each one its zone, on the ruler of its keyboard: bass on the left, piano on the right.
   - Con una **batería electrónica** o unos pads, cada parche toca su canal sin tener que elegirlo: menú del canal, «Tocar con un pad o una batería…», elige el canal y golpea. Si tu batería sigue General MIDI, un botón los reparte todos. Cada golpe se graba como un paso del rack. Si agarras un plato que lo permita, se apaga; eso no se graba.
     > With an **electronic drum kit** or pads, each one plays its own channel without selecting it: channel menu, "Play with a pad or a drum kit…", pick the channel and hit. If your kit follows General MIDI, one button fills them all in. Each hit is recorded as a rack step. Grab a cymbal that supports it and it chokes; the choke isn't recorded.
3. Pulsa grabar y elige qué se graba: notas y mandos, solo notas o solo mandos. En modo canción, las notas van a un patrón nuevo, donde tocaste.
   > Press record and choose what to record: notes and knobs, notes only or knobs only. In song mode, notes go to a new pattern, where you played them.

| Para | Cómo |
|---|---|
| Reproducir o parar | `Espacio` |
| Reproducir o pausar | `Ctrl` + `Espacio` |
| Empezar o terminar de grabar | `Alt` + `R` |
| Metrónomo | `Ctrl` + `M` |
| Retocar los mandos grabados | «Ver los eventos grabados», en el panel de grabar, y dibujar encima |
| Enlazar un mando o un botón con uno del teclado | «Enlazar mandos», en Configuración › MIDI: toca el de mudio y mueve o pulsa el otro |
| Tocar un sintetizador externo | Añadir canal → «Equipo MIDI», y elegir la salida, el canal y el programa |
| Ver un vídeo de la música | Añadir canal → «Visualizador», escribir sus acciones en el piano roll y «Ver el vídeo» |
| Que el equipo siga el tempo | «Mandar el tempo a los equipos», en Configuración › MIDI |

> | To | How |
> |---|---|
> | Play or stop | `Space` |
> | Play or pause | `Ctrl` + `Space` |
> | Start or stop recording | `Alt` + `R` |
> | Metronome | `Ctrl` + `M` |
> | Edit recorded knob moves | "Show recorded events", in the record panel, and draw over them |
> | Link a knob or button to one on the keyboard | "Link knobs", in Settings › MIDI: touch mudio's and move or press the other one |
> | Play an external synth | Add channel → "MIDI device", then pick the output, channel and program |
> | Watch the music as a video | Add channel → "Visualizer", write its actions in the piano roll and "Watch the video" |
> | Make the device follow the tempo | "Send the tempo to the devices", in Settings › MIDI |

## Luz, atajos y registro
> Light, shortcuts and log

- **Luz MIDI** en la consola: se enciende con lo que entra y con lo que sale. Al pulsarla se abre la configuración de MIDI.
  > **MIDI light** in the console: it lights up with what comes in and what goes out. Click it to open the MIDI settings.
- **Atajos**: une una tecla, un pad o un mando de tu equipo a reproducir, parar, grabar, cambiar de patrón, pasar de canción en un repertorio y las demás órdenes. Se quedan en el programa, para todas tus canciones.
  > **Shortcuts**: bind a key, pad or knob on your gear to play, stop, record, switch patterns, move through a setlist and the other commands. They stay in the program, for all your songs.
- **Registro**: todo lo que entra y sale, con su hora, equipo, canal, valor y bytes, también lo que mudio no usa. Se filtra, se pausa y se guarda en un archivo. Sirve para saber qué manda cada tecla o por qué algo no suena.
  > **Log**: everything that comes in and goes out, with its time, device, channel, value and bytes, including what mudio does not use. Filter it, pause it and save it to a file. It tells you what each key sends, or why something makes no sound.
