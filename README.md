# mudio: DAW online y de código abierto para crear música en el navegador
> mudio: a free, open-source online DAW to make music in your browser

**Un estudio de música en una página web: gratis, sin cuenta y sin instalar nada.**
> **A music studio in a web page: free, no account, nothing to install.**

mudio (**mu**sic + stu**dio**) es un **DAW** para hacer beats, ritmos y canciones desde el ordenador, la tablet o el móvil. Programas ritmos, escribes melodías o las tocas con un teclado MIDI, y ordenas los patrones hasta tener el tema entero. Tus proyectos se guardan en tu ordenador: nada se sube a ningún servidor.
> mudio (**mu**sic + stu**dio**) is an online **DAW** (digital audio workstation) and **beat maker** for computers, tablets and phones. Program beats, write melodies or play them on a MIDI keyboard, and arrange your patterns into a full song. Your projects stay on your computer: nothing is uploaded anywhere.

![mudio en el escritorio: navegador de archivos, rack de canales, playlist y visor de vídeo](docs/img/escritorio.png)

**En desarrollo**, pero ya sirve para componer, tocar, grabar, mezclar y exportar canciones enteras.
> **Work in progress**, but you can already compose, play, record, mix and export full songs.

## Índice
> Contents

| | |
|---|---|
| [Lo más importante](#lo-más-importante) · Highlights | [Empezar](#empezar) · Get started |
| [Todo lo que trae](docs/funciones.md) · Every feature | [Todas las ventanas](docs/galeria.md) · Every window |
| [Instalar, navegadores y plugins VST](docs/instalar.md) · Install, browsers and VST plugins | [Atajos de teclado](docs/atajos.md) · Keyboard shortcuts |
| [Teclados y equipos MIDI](docs/midi.md) · MIDI keyboards and gear | [Asistente de IA (MCP)](docs/asistente.md) · AI assistant (MCP) |
| [Hacer un tema](docs/temas.md) · Make a theme | [Formatos de archivo](docs/archivos.md) · File formats |
| [Tests](docs/desarrollo.md) | [Licencia](#licencia) · License |

## Lo más importante
> Highlights

### Componer
> Compose

Rack de pasos, piano roll y playlist, con la onda de cada patrón. Acordes, generador de melodías y músicos de sesión para arrancar, y veintisiete canciones de fábrica para ver cómo se hace.
> Step rack, piano roll and playlist, with each pattern's waveform. Chords, a melody generator and session players to get going, and twenty-seven demo songs to see how it's done.

| Playlist | Piano roll |
|---|---|
| ![Playlist de una canción sonando, con la onda de cada patrón](docs/img/playlist.png) | ![Piano roll con un solo](docs/img/piano-roll.png) |

### Tocar en directo
> Play live

Modo JAM: patrones y sonidos en botones, que entran a compás y se graban en bucle. Con el ratón, los dedos, el teclado o un equipo MIDI.
> JAM mode: patterns and sounds on pads that come in on the bar and record in a loop. With the mouse, your fingers, the keyboard or MIDI gear.

| Canción · Song | Modo JAM · JAM mode |
|---|---|
| ![Una canción sonando en el playlist](docs/img/sonando.gif) | ![Modo JAM: patrones y sonidos en botones, y una grabación en bucle](docs/img/jam.gif) |

### Instrumentos y mezcla
> Instruments and mixing

Sampler, sintetizadores, guitarra, percusión, granular, SoundFont y una voz que canta tu letra. Mixer de 125 pistas con efectos de sobra para mezclar y masterizar. En la aplicación de Windows, también tus plugins VST 3.
> Sampler, synths, guitar, drums, granular, SoundFont and a voice that sings your lyrics. A 125-track mixer with all the effects you need to mix and master. In the Windows app, your VST 3 plugins too.

| Wave Synth | Guitar Synth | Mixer |
|---|---|---|
| ![Wave Synth, sintetizador de tablas de ondas](docs/img/wave-synth.png) | ![Guitar Synth, cuerda pulsada](docs/img/guitarra.png) | ![Mixer, con una cadena de masterizar en el Master](docs/img/mixer.png) |

### Vídeo y karaoke
> Video and karaoke

Canales de vídeo que se mueven con la música, con tus fotos y vídeos si quieres. Se exportan con la canción.
> Video channels that move with the music, with your own photos and clips if you like. They export along with the song.

| Bailarines · Dancers | Visualizador · Visualizer | Karaoke |
|---|---|---|
| ![Tres bailarines con distintos aspectos](docs/img/baile.gif) | ![Visualizador con varias escenas](docs/img/luces.gif) | ![Karaoke con la letra a compás](docs/img/karaoke.gif) |

### En el móvil
> On your phone

Lo mismo, con una ventana cada vez y pestañas abajo.
> The same, one window at a time with tabs at the bottom.

<p>
  <img src="docs/img/movil-rack.png" width="24%" alt="mudio en el móvil: rack de canales">
  <img src="docs/img/movil-notas.png" width="24%" alt="mudio en el móvil: piano roll">
  <img src="docs/img/movil-playlist.png" width="24%" alt="mudio en el móvil: playlist">
  <img src="docs/img/movil-video.png" width="24%" alt="mudio en el móvil: karaoke">
</p>

### Y además
> And also

- Teclados MIDI, por cable y por Bluetooth, y grabar el micro o la tarjeta. [Cómo](docs/midi.md)
  > MIDI keyboards, over USB and Bluetooth, and recording from the mic or sound card. [How](docs/midi.md)
- Exportar a WAV, FLAC, MP3, MIDI, partitura, vídeo y pistas sueltas, con la sonoridad medida.
  > Export to WAV, FLAC, MP3, MIDI, sheet music, video and separate tracks, with loudness measured.
- Separar una canción en voz, batería, bajo y lo demás, y corregir el tono de una voz.
  > Split a song into vocals, drums, bass and the rest, and fix the pitch of a voice.
- En 11 idiomas, sin conexión, y se maneja sin ratón y con lector de pantalla.
  > In 11 languages, offline, and usable without a mouse and with a screen reader.
- Motor de audio propio en Rust, sin librerías de audio de terceros.
  > Its own audio engine in Rust, with no third-party audio libraries.

**[Ver todo lo que trae](docs/funciones.md)**
> **[See every feature](docs/funciones.md)**

## Empezar
> Get started

**Como aplicación:** [descarga la última versión](https://github.com/Wincha/mudio/releases/latest) para Windows, Linux o Android. [Más sobre cada una](docs/instalar.md)
> **As an app:** [download the latest version](https://github.com/Wincha/mudio/releases/latest) for Windows, Linux or Android. [More about each one](docs/instalar.md)

**En el navegador:** con [Node.js](https://nodejs.org), [pnpm](https://pnpm.io) y [Rust](https://rustup.rs) instalados, en Chrome, Edge, Firefox o Safari:
> **In the browser:** with [Node.js](https://nodejs.org), [pnpm](https://pnpm.io) and [Rust](https://rustup.rs) installed, in Chrome, Edge, Firefox or Safari:

```sh
pnpm install
pnpm dev     # http://localhost:5173
```

## Tu música es tuya
> Your music is yours

- La licencia de mudio cubre el programa, no lo que creas con él. Puedes publicar y vender tus canciones sin pagar ni citar a nadie.
  > mudio's license covers the program, not what you make with it. You can publish and sell your songs without paying or crediting anyone.
- Los sonidos incluidos (Kick, Clap, Hat y Snare) se pueden usar libremente en cualquier obra, también comercial.
  > The bundled sounds (Kick, Clap, Hat and Snare) are free to use in any work, commercial included.
- Las canciones de fábrica son obras de dominio público (Beethoven, Grieg, Pachelbel, Bach y Satie) arregladas para mudio, más otras originales: úsalas como punto de partida.
  > The demo songs are public-domain works (Beethoven, Grieg, Pachelbel, Bach and Satie) arranged for mudio, plus original ones: use them as a starting point.
- Los sonidos que cargues tú conservan su propia licencia: comprueba que puedes usarlos.
  > Sounds you load keep their own license: make sure you're allowed to use them.

## Licencia
> License

Copyright © 2026 Dj'Wincha y quienes contribuyan a mudio.
> Copyright © 2026 Dj'Wincha and mudio contributors.

mudio es software libre, con licencia [GNU AGPL, versión 3](LICENSE) (`AGPL-3.0-only`). Puedes usarlo, modificarlo y distribuirlo, también con fines comerciales. Si lo distribuyes, o publicas una versión modificada, aunque sea como página web, tienes que ofrecer su código con esta misma licencia.
> mudio is free software, licensed under the [GNU AGPL, version 3](LICENSE) (`AGPL-3.0-only`). You can use, modify and distribute it, commercially too. If you distribute it, or publish a modified version, even as a web page, you must offer its source code under this same license.

Las letras incluidas, Outfit, Archivo y Barlow, tienen licencia [SIL Open Font License 1.1](https://openfontlicense.org).
> The bundled fonts, Outfit, Archivo and Barlow, are licensed under the [SIL Open Font License 1.1](https://openfontlicense.org).

Las voces grabadas están montadas con grabaciones de [LibriVox](https://librivox.org), de dominio público, y de [CMU ARCTIC](http://festvox.org/cmu_arctic/), modificadas, de uso libre con [su aviso](public/voices-notice.txt). Lo que cantes con ellas es tuyo.
> The recorded voices are built from public domain [LibriVox](https://librivox.org) recordings and modified [CMU ARCTIC](http://festvox.org/cmu_arctic/) ones, free to use with [their notice](public/voices-notice.txt). What you sing with them is yours.

La voz de la canción «El faro» está montada con grabaciones de [CMU ARCTIC](http://festvox.org/cmu_arctic/) (Carnegie Mellon University), modificadas, de uso libre con [su aviso](public/lighthouse-notice.txt).
> The voice in the song "The lighthouse" is built from modified [CMU ARCTIC](http://festvox.org/cmu_arctic/) recordings (Carnegie Mellon University), free to use with [their notice](public/lighthouse-notice.txt).

## Sin garantía ni responsabilidad
> No warranty, no liability

mudio se ofrece **tal cual, sin garantía de ningún tipo**. En la medida en que lo permita la ley, sus autores y quienes contribuyan **no se hacen responsables de ningún daño** derivado de usarlo o de no poder usarlo, como la pérdida de proyectos o de datos, daños en equipos o en la audición, pérdidas económicas o reclamaciones por los sonidos que use cada persona. Lo usas bajo tu responsabilidad: guarda copias de tus proyectos y cuida el volumen. Los términos completos están en los apartados 15, 16 y 17 de la [licencia](LICENSE).
> mudio is provided **as is, without warranty of any kind**. To the extent permitted by law, its authors and contributors **are not liable for any damage** arising from using it or being unable to use it, such as lost projects or data, damage to equipment or hearing, financial loss or claims over the sounds each person uses. You use it at your own risk: keep backups of your projects and mind the volume. The full terms are in sections 15, 16 and 17 of the [license](LICENSE).

La primera vez, la aplicación pide aceptar estas condiciones. La fecha y la versión aceptadas se guardan en el navegador y en los proyectos y entornos que guardes; no se envían a ningún servidor.
> On first launch, the app asks you to accept these terms. The accepted date and version are stored in the browser and in the projects and environments you save; they are never sent to any server.
