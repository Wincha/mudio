# Instalar mudio y dónde funciona
> Installing mudio and where it works

[← mudio](../README.md)

## Navegadores
> Browsers

- Funciona en **Chrome, Edge, Firefox y Safari**. Se prueba con el motor de cada uno; el de Safari, en su versión actual, en macOS y en Linux.
  > Works in **Chrome, Edge, Firefox and Safari**. It is tested on each one's engine; Safari's, in its current version, on macOS and Linux.
- Guardar encima del mismo archivo, recordar las carpetas y los proyectos recientes: solo en Chrome y Edge. En Firefox y Safari, cada guardado es una descarga y las carpetas se vuelven a elegir al recargar.
  > Saving over the same file, remembering folders and recent projects: Chrome and Edge only. In Firefox and Safari, every save is a download and folders are picked again after reloading.
- Safari, y en iPhone y iPad todos los navegadores, borra lo que guarda una página si pasas siete días usándolo sin abrirla. Guarda tus canciones en un archivo, o añade mudio al Dock o a la pantalla de inicio y ábrelo desde ahí. mudio lo recuerda en la bienvenida y en la configuración.
  > Safari, and every browser on iPhone and iPad, deletes what a page stores if you use it for seven days without opening that page. Save your songs to a file, or add mudio to the Dock or the Home Screen and open it from there. mudio reminds you in the welcome window and in the settings.
- Elegir la tarjeta de sonido depende del navegador: donde no se puede, suena por la del sistema.
  > Choosing the audio device depends on the browser: where it can't, the system one is used.
- Si la tarjeta se desconecta (unos cascos Bluetooth, por ejemplo), el sonido vuelve solo al conectarla, sin recargar. Si la que se va es la elegida y hay otra, suena por la del sistema hasta que vuelva. A mano, «Reiniciar el sonido», en los ajustes de audio.
  > If the sound card disconnects (Bluetooth headphones, for example), sound returns by itself when it is back, without reloading. If the chosen one leaves and there is another, the system one is used until it returns. By hand, "Restart the sound" in the audio settings.
- El micro y la entrada de audio, como el MIDI, solo en `https` o `localhost`.
  > The microphone and audio input, like MIDI, only on `https` or `localhost`.
- MIDI por cable: Chrome, Edge y Firefox. Por Bluetooth: Chrome y Edge, en PC y Android. Safari no deja usar MIDI y, en iPhone y iPad, ningún navegador; la aplicación de macOS sí.
  > USB MIDI: Chrome, Edge and Firefox. Bluetooth MIDI: Chrome and Edge, on desktop and Android. Safari does not allow MIDI and, on iPhone and iPad, no browser does; the macOS app does.
- Las voces grabadas y los archivos `.ogg` necesitan Safari 18.4 o posterior; en la aplicación de macOS, macOS 15.4.
  > Recorded voices and `.ogg` files need Safari 18.4 or later; in the macOS app, macOS 15.4.
- En un iPhone suena aunque esté puesto el interruptor de silencio, desde iOS 17.
  > On an iPhone it plays even with the silent switch on, from iOS 17.

## Ponerlo en marcha
> Getting started

Hacen falta [Node.js](https://nodejs.org), [pnpm](https://pnpm.io) y [Rust](https://rustup.rs).
> You need [Node.js](https://nodejs.org), [pnpm](https://pnpm.io) and [Rust](https://rustup.rs).

```sh
pnpm install
pnpm dev     # http://localhost:5173
```

## Aplicación de escritorio
> Desktop app

La misma mudio en su propia ventana, sin navegador ni conexión. La hace [Tauri](https://tauri.app) con lo que ya trae el sistema, así que ocupa unos 32 MB, voces grabadas incluidas. Abre los `.mudio` con doble clic y guarda encima.
> The same mudio in its own window, with no browser and no connection. [Tauri](https://tauri.app) builds it on top of what the system already has, so it takes about 32 MB, recorded voices included. It opens `.mudio` files with a double click and saves over them.

**[Descargar los instaladores](https://github.com/Wincha/mudio/releases/latest)**: `.exe` o `.msi` para Windows; `.deb`, `.rpm` o AppImage para Linux; `.dmg` para macOS, en las versiones que lo llevan.
> **[Download the installers](https://github.com/Wincha/mudio/releases/latest)**: `.exe` or `.msi` for Windows; `.deb`, `.rpm` or AppImage for Linux; `.dmg` for macOS, in the releases that include it.

No llevan la firma de un certificado de pago, así que Windows puede avisar de un editor desconocido: se sigue con «Más información» › «Ejecutar de todas formas». Lo de macOS, más abajo.
> They are not signed with a paid certificate, so Windows may warn about an unknown publisher: go on with "More info" › "Run anyway". For macOS, see below.

Para hacerla tú, además de lo de arriba hace falta [lo que pide Tauri en cada sistema](https://tauri.app/start/prerequisites/).
> To build it yourself, on top of the above you need [what Tauri asks for on each system](https://tauri.app/start/prerequisites/).

```sh
pnpm desktop         # con los cambios al momento / with live changes
pnpm desktop:build   # el instalador, en desktop/target/release/bundle / the installer
```

- En Windows el sonido no pasa por la página: el mismo motor, compilado para el procesador y repartido entre varios núcleos, le habla directamente a la tarjeta. Gasta la mitad y se oye antes. Si en tu equipo no va bien, la variable de entorno `MUDIO_WEB_AUDIO=1` vuelve al del navegador.
  > On Windows, sound does not go through the page: the same engine, compiled for the processor and spread over several cores, talks straight to the sound card. It uses half as much and you hear it sooner. If it misbehaves on your machine, the environment variable `MUDIO_WEB_AUDIO=1` goes back to the browser's.
- En Linux suena por la página, y en Configuración › Audio, «Por dónde suena», se puede elegir **ALSA, directo**: el mismo motor nativo, que habla con la tarjeta o con PulseAudio y PipeWire.
  > On Linux sound goes through the page, and in Settings › Audio, "Sound path", you can pick **ALSA, direct**: the same native engine, talking to the sound card or to PulseAudio and PipeWire.

## Plugins VST 3
> VST 3 plugins

Solo en Windows.
> Windows only.

- En Configuración › Plugins, «Buscar plugins» mira en las carpetas donde los dejan los instaladores y en las que añadas. Cada uno se abre aparte: si alguno falla, se dice cuál y se sigue con los demás.
  > In Settings › Plugins, "Find plugins" looks in the folders installers use and in any you add. Each one is opened on its own: if one fails, you are told which and the rest go on.
- Salen por clases (sintetizadores, baterías, ecualización, dinámica, reverb…) en el navegador de archivos, los instrumentos en «+» y en «Reemplazar por», y los efectos en las ranuras del mixer.
  > They are listed by class (synths, drums, EQ, dynamics, reverb…) in the file browser, instruments under "+" and "Replace with", and effects in the mixer slots.
- Cada plugin corre en su propio proceso, con su ventana: si se cierra solo, la canción sigue y se puede volver a abrir. No añade retraso al sonido.
  > Each plugin runs in its own process, with its own window: if it crashes, the song goes on and you can open it again. It adds no delay to the sound.
- Sus mandos se graban, se automatizan y se enlazan como los demás. Cómo está cada uno va con la canción.
  > Their knobs can be recorded, automated and linked like any other. The state of each plugin is saved with the song.
- También suenan en lo exportado y al pasar un canal a audio. Donde no estén, en un navegador por ejemplo, el instrumento calla, el efecto deja pasar y lo suyo no se pierde: pasa antes el canal a audio.
  > They are also heard in exports and when turning a channel into audio. Where they are missing, such as in a browser, the instrument is silent, the effect lets the sound through and nothing of theirs is lost: turn the channel into audio first.
- Todavía no: VST 2, CLAP, los de 32 bits y las notas que deslizan.
  > Not yet: VST 2, CLAP, 32-bit plugins and slide notes.

## Los tres sistemas
> The three systems

- Probada en Windows, en Linux (Ubuntu 24.04), donde salen un `.deb`, un `.rpm` y un AppImage, y en macOS (26, con Apple Silicon), donde sale un `.dmg` que vale también para Intel, desde macOS 13.3. En macOS suena por la página. El AppImage tarda unos segundos más la primera vez.
  > Tested on Windows, on Linux (Ubuntu 24.04), where you get a `.deb`, an `.rpm` and an AppImage, and on macOS (26, on Apple Silicon), where you get a `.dmg` that works on Intel too, from macOS 13.3 on. On macOS, sound goes through the page. The AppImage takes a few seconds longer the first time.
- El `.dmg` no lleva la firma de una cuenta de desarrollador de Apple, así que la primera vez macOS no deja abrir mudio: se permite en Ajustes del Sistema › Privacidad y seguridad › «Abrir igualmente».
  > The `.dmg` is not signed with an Apple developer account, so the first time macOS will not open mudio: allow it in System Settings › Privacy & Security › "Open Anyway".
- Los equipos MIDI funcionan en los tres. En Windows los da la ventana; en macOS y Linux, mudio habla directamente con el sistema (CoreMIDI y ALSA), también con los que ponen otros programas y, en macOS, con los de Bluetooth que tenga emparejados.
  > MIDI gear works on all three. On Windows the window provides it; on macOS and Linux, mudio talks straight to the system (CoreMIDI and ALSA), including the ports other programs open and, on macOS, the Bluetooth gear it has paired.
- En `Actions` › `desktop` se hacen los instaladores en GitHub, a mano: los de los tres sistemas o los de uno.
  > `Actions` › `desktop` builds the installers on GitHub, run by hand: for all three systems or just one.
- `pnpm test:desktop` la compila y la prueba de verdad (solo en Windows): abrir un proyecto, tocarlo, guardarlo y cerrarla.
  > `pnpm test:desktop` builds it and tests the real thing (Windows only): opening a project, playing it, saving it and closing the app.

## Aplicación de Android
> Android app

La misma mudio como aplicación, sin conexión: también la hace Tauri, con la ventana del sistema. Es para móviles y tabletas de 64 bits con Android 7 o posterior y el «WebView del sistema» al día.
> The same mudio as an app, with no connection: Tauri builds it too, on the system's own web view. It is for 64-bit phones and tablets with Android 7 or later and an up-to-date "Android System WebView".

El `.apk` está con [los instaladores](https://github.com/Wincha/mudio/releases/latest), en las versiones que lo llevan. No está en Google Play: al abrirlo, Android pide permiso para instalar aplicaciones de ese origen.
> The `.apk` comes with [the installers](https://github.com/Wincha/mudio/releases/latest), in the releases that include it. It is not on Google Play: when you open it, Android asks for permission to install apps from that source.

- Abre y guarda con el selector de archivos de Android, también en tarjetas y en la nube, y recuerda las carpetas de sonidos. Una canción se abre también desde el gestor de archivos.
  > It opens and saves with Android's file picker, on cards and cloud storage too, and remembers your sound folders. You can also open a song from the file manager.
- Sigue sonando con la pantalla apagada o con otra aplicación delante. «Atrás» cierra lo que tengas abierto y, si no hay nada, deja mudio detrás.
  > It keeps playing with the screen off or another app in front. "Back" closes whatever is open and, if nothing is, leaves mudio in the background.
- Lo exportado se puede pasar a otra aplicación con «Compartir», y lo que grabas de la salida queda en las descargas.
  > You can hand exports to another app with "Share", and what you record from the output goes to your downloads.
- Los equipos MIDI, por cable. El Bluetooth MIDI de mudio todavía no está en la aplicación: con el navegador Chrome sí.
  > MIDI gear works over USB. mudio's Bluetooth MIDI is not in the app yet: in the Chrome browser it is.

Para hacerla tú hacen falta el SDK y el NDK de Android, un JDK 17 o posterior y `rustup target add aarch64-linux-android`, con `JAVA_HOME`, `ANDROID_HOME` y `NDK_HOME` puestas. Sale sin firmar, y así Android no la instala: `MUDIO_KEY` es la ruta de un archivo con `storeFile`, `keyAlias` y `password`. Con `--debug` se firma sola, para probar.
> To build it yourself you need the Android SDK and NDK, a JDK 17 or later and `rustup target add aarch64-linux-android`, with `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` set. It comes out unsigned, and Android will not install it like that: `MUDIO_KEY` is the path to a file with `storeFile`, `keyAlias` and `password`. With `--debug` it signs itself, for testing.

```sh
pnpm android   # el .apk, en mobile/gen/android/app/build/outputs/apk / the .apk
```
