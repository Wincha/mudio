# mudio: DAW online y de código abierto para crear música en el navegador
> mudio: a free, open-source online DAW to make music in your browser

**Un estudio de música en una página web: gratis, sin cuenta y sin instalar nada.**
> **A music studio in a web page: free, no account, nothing to install.**

mudio (**mu**sic + stu**dio**) es un **DAW** para hacer beats, ritmos y canciones desde el ordenador, la tablet o el móvil. Programas ritmos, escribes melodías o las tocas con un teclado MIDI, y ordenas los patrones hasta tener el tema entero. Tus proyectos se guardan en tu ordenador: nada se sube a ningún servidor.
> mudio (**mu**sic + stu**dio**) is an online **DAW** (digital audio workstation) and **beat maker** for computers, tablets and phones. Program beats, write melodies or play them on a MIDI keyboard, and arrange your patterns into a full song. Your projects stay on your computer: nothing is uploaded anywhere.

En el ordenador: navegador de archivos, rack, playlist y el visor de vídeo, con una canción de fábrica sonando.
> On a computer: file browser, channel rack, playlist and the video viewer, with a demo song playing.

![mudio en el escritorio: navegador de archivos, rack de canales, playlist y visor de vídeo](docs/img/escritorio.png)

En movimiento: la canción sonando y el modo JAM, para tocar patrones y sonidos en directo y grabarlos en bucle.
> In motion: a song playing and JAM mode, to play patterns and sounds live and record them in a loop.

| Canción · Song | Modo JAM · JAM mode |
|---|---|
| ![Una canción sonando en el playlist](docs/img/sonando.gif) | ![Modo JAM: patrones y sonidos en botones, y una grabación en bucle](docs/img/jam.gif) |

Los canales de vídeo, que se mueven con la música: bailarines, visualizador y karaoke.
> Video channels, moving with the music: dancers, visualizer and karaoke.

| Bailarines · Dancers | Visualizador · Visualizer | Karaoke |
|---|---|---|
| ![Tres bailarines con distintos aspectos](docs/img/baile.gif) | ![Visualizador con varias escenas](docs/img/luces.gif) | ![Karaoke con la letra a compás](docs/img/karaoke.gif) |

En el móvil, una ventana cada vez, con pestañas abajo: rack, notas, playlist y vídeo. Las que dejas a medias esperan en una tira. Deslizar sobre un mando desplaza la ventana; de lado, o esperando un instante, lo gira.
> On a phone, one window at a time, with tabs at the bottom: rack, notes, playlist and video. The ones you leave wait in a strip. Swiping over a knob scrolls the window; swipe sideways, or wait a moment, to turn it.

<p>
  <img src="docs/img/movil-rack.png" width="24%" alt="mudio en el móvil: rack de canales">
  <img src="docs/img/movil-notas.png" width="24%" alt="mudio en el móvil: piano roll">
  <img src="docs/img/movil-playlist.png" width="24%" alt="mudio en el móvil: playlist">
  <img src="docs/img/movil-video.png" width="24%" alt="mudio en el móvil: karaoke">
</p>

<details>
<summary><b>Todas las ventanas · Every window</b></summary>

Escribir y ordenar.
> Writing and arranging.

| Piano roll | Playlist | Lanzador por pistas · Track launcher |
|---|---|---|
| ![Piano roll con un solo](docs/img/piano-roll.png) | ![Playlist de una canción](docs/img/playlist.png) | ![Patrones que entran a compás, por pistas](docs/img/lanzador.gif) |

Instrumentos.
> Instruments.

| 3 Osc | Wave Synth | FM Synth |
|---|---|---|
| ![3 Osc, sintetizador sustractivo](docs/img/tres-osc.png) | ![Wave Synth, sintetizador de tablas de ondas](docs/img/wave-synth.png) | ![FM Synth, cuatro operadores](docs/img/fm-synth.png) |

| Kick Synth | Drum Synth | Granular |
|---|---|---|
| ![Kick Synth, sintetizador de bombos](docs/img/kick-synth.png) | ![Drum Synth, sintetizador de percusión](docs/img/drum-synth.png) | ![Granular, con el sample de su canal](docs/img/granular.png) |

| Guitar Synth | Pedales · Pedals | Voz · Voice | Multisample |
|---|---|---|---|
| ![Guitar Synth, cuerda pulsada](docs/img/guitarra.png) | ![Caja, pastilla y amplificador del Guitar Synth](docs/img/pedales.png) | ![Voz, que canta la letra](docs/img/voz.png) | ![Multisample con un piano](docs/img/multisample.png) |

Samples y voces grabadas.
> Samples and recorded vocals.

| Sampler | Troceador · Slicer | Editor de tono · Pitch editor |
|---|---|---|
| ![Ventana de un sample](docs/img/sampler.png) | ![Troceador de un bucle de batería](docs/img/trocear.png) | ![Editor de tono de una voz](docs/img/editor-tono.png) |

Mezclar y masterizar.
> Mixing and mastering.

| Mixer | Modulador · Modulator |
|---|---|
| ![Mixer, con una cadena de masterizar en el Master](docs/img/mixer.png) | ![Modulador que mueve el volumen de un canal](docs/img/modulador.png) |

| Ecualizador paramétrico · Parametric EQ | Ecualizador dinámico · Dynamic EQ | Multibanda · Multiband |
|---|---|---|
| ![Ecualizador paramétrico de siete bandas](docs/img/parametrico.png) | ![Ecualizador dinámico de cuatro bandas](docs/img/ecualizador-dinamico.png) | ![Compresor multibanda](docs/img/multibanda.png) |

| Limitador · Limiter | Sonoridad · Loudness | Exportar · Export |
|---|---|---|
| ![Limitador con su medidor](docs/img/limitador.png) | ![Analizador en LUFS](docs/img/sonoridad.png) | ![Exportar la canción](docs/img/exportar.png) |

</details>

**En desarrollo.** Ya se puede componer, tocar y grabar con un teclado MIDI, y guardar y exportar canciones con samples, sintetizadores y efectos.
> **Work in progress.** You can already compose, play and record with a MIDI keyboard, and save and export songs with samples, synths and effects.

## Qué trae
> What's inside

### Componer
> Compose

- **Rack de canales**: cada canal con sus pasos, volumen, balance y tono. Arrastra su borde derecho para ver hasta 64 pasos.
  > **Channel rack**: every channel has its steps, volume, pan and pitch. Drag its right edge to see up to 64 steps.
- **Patrones** de hasta 512 pasos. Duran hasta el compás de su última nota, o lo que les fijes (también 3, 5, 6 o 7 tiempos).
  > **Patterns** up to 512 steps long. They last until the bar of their last note, or whatever length you set (3, 5, 6 or 7 beats too).
- **Menú del canal** (botón derecho en su nombre): cargar, insertar, clonar, borrar, cambiar de instrumento sin perder las notas, llevarlo a una pista libre del mixer, y rellenar, rotar, copiar y pegar sus pasos.
  > **Channel menu** (right click on its name): load, insert, clone, delete, swap the instrument keeping the notes, send it to a free mixer track, and fill, rotate, copy and paste its steps.
- **Relleno avanzado**: uno de cada tantos pasos, golpes repartidos lo más igual posible (ritmos euclídeos), al azar con semilla o a mano. Se oye mientras lo ajustas.
  > **Advanced fill**: every N steps, hits spread as evenly as possible (Euclidean rhythms), random with a seed, or by hand. You hear it while you tweak it.
- **Piano roll** con las notas de los otros canales detrás, y herramientas:
  > **Piano roll** with the other channels' notes as ghosts, and tools:
  - cuantizar (Ctrl+Q), legato (Ctrl+L), unir notas (Ctrl+G), duplicar detrás (Ctrl+B) y quitar solapes;
    > quantize (Ctrl+Q), legato (Ctrl+L), glue notes (Ctrl+G), duplicate after (Ctrl+B) and remove overlaps;
  - flam, trocear y arpegiar a la rejilla, voltear, rasgueo y diez acordes.
    > flam, chop and arpeggiate to the grid, flip, strum and ten chords.
  - **Groove y humanizar**: cuantizar en parte, siete grooves o el de otro canal, y un poco de azar en el tiempo y la fuerza, oyéndolo mientras lo ajustas.
    > **Groove and humanize**: partial quantize, seven grooves or another channel's, and a little randomness in timing and velocity, heard as you tweak it.
  - **Tonalidad de la canción** (en las herramientas): el piano roll oscurece lo que se sale de la escala, puede dibujar solo dentro de ella, y lleva a ella lo que elijas. El generador de melodías y el editor de tono la proponen.
    > **Song key** (in the tools): the piano roll dims whatever is outside the scale, can draw only inside it, and snaps your selection to it. The melody generator and the pitch editor suggest it.
- **Generador de melodías**: 17 escalas y modos, rango, rejilla, contorno, acordes, motivos, acentos y semilla. Aceptar es un solo paso de deshacer.
  > **Melody generator**: 17 scales and modes, range, grid, contour, chords, motifs, accents and a seed. Accepting it is a single undo step.
- **Notas que deslizan** (botón del piano roll): no suenan ellas, llevan a su altura lo que esté sonando, a lo largo de lo que duran. En el sampler y en todos los instrumentos.
  > **Slide notes** (piano roll button): they make no sound themselves; they bend whatever is playing to their pitch, over their length. In the sampler and in every instrument.
- **Músicos de sesión** (en «+», o con clic derecho en el patrón): batería, bajo y acordes en catorce estilos, de house, techno y makina a rumba, folk con la guitarra rasgueada y balada, sobre los canales que ya tienes o con canales nuevos con su sonido. Siguen los acordes de la canción o una progresión, con complejidad, swing, redoble y semilla.
  > **Session players** (under "+", or right-click the pattern): drums, bass and chords in fourteen styles, from house, techno and makina to rumba, folk with a strummed guitar and ballad, on the channels you already have or on new ones with their own sound. They follow the chords of the song or a progression, with complexity, swing, fills and a seed.
- **Playlist** con modo canción: dibujar (P), silenciar (T), cortar (C) y hacer único (U, un patrón solo para ese clip) clips, partir un patrón por canales, y pistas con nombre y color. Un clip de patrón estirado se repite hasta llenarlo; con el botón de su esquina, deja de hacerlo.
  > **Playlist** with song mode: draw (P), mute (T), cut (C) and make clips unique (U, a pattern of their own), split a pattern by channel, and name and color the tracks. A stretched pattern clip repeats until it is full; the button in its corner turns that off.
- **Estirar**: en la ventana de un sample, alárgalo o acórtalo sin cambiar su tono, haz que siga el tempo de la canción o cámbiale el tono sin que dure otra cosa. Con un modo para voz o un instrumento y otro para mezclas. Se calcula una vez: al sonar no gasta nada.
  > **Stretch**: in a sample's window, make it longer or shorter without changing its pitch, have it follow the song's tempo, or change its pitch without changing its length. One mode for voice or a single instrument, another for full mixes. It is computed once: it costs nothing while playing.
- **Disposiciones**: varias versiones del playlist en la misma canción (corta, larga, para directo…), con los mismos patrones y canales. Suena y se exporta la elegida.
  > **Arrangements**: several versions of the playlist in the same song (short, long, for live…), sharing patterns and channels. The selected one plays and gets exported.
- **Grupos de pistas** (clic derecho en su cabecera): se pliegan para ver solo lo que hace falta, y se callan juntas.
  > **Track groups** (right-click a track header): fold them to see only what you need, and mute them together.
- **Cruce automático** (botón del playlist): los clips de audio que se pisan en una pista se funden uno con otro.
  > **Automatic crossfade** (playlist button): audio clips that overlap on a track fade into each other.
- **Modo JAM** (botón de la consola, `F10` o su pestaña en el móvil): dieciséis botones grandes con cuatro bancos, como un sampler. Los patrones están en el banco A y los sonidos de cada canal en el B, y todos pueden sonar a la vez. Se tocan con varios dedos, el ratón, las teclas del `1` a la `V` o los pads de un equipo MIDI.
  > **JAM mode** (console button, `F10`, or its tab on phones): sixteen big pads with four banks, like a sampler. Patterns are in bank A and each channel's sound in bank B, and all of them can play together. Play with several fingers, the mouse, the keys from `1` to `V`, or the pads of a MIDI device.
  - **Cómo se pulsan**, en general o botón a botón: pulsar y pulsar (suena en bucle hasta que lo tocas otra vez), mantener (al soltar para), una vez, o volver a empezar. También cada cuánto entran (al momento o a compás; si llegas un poco tarde, entra ya en su sitio), qué toca cada uno, su nota y su grupo: los de un grupo se callan entre ellos.
    > **How they respond**, globally or pad by pad: press on, press off (loops until you press again), hold (stops on release), once, or restart. Also how they come in (right away or on the bar; if you are slightly late, it comes in at once and in place), what each one plays, its note and its group: pads in a group cut each other.
  - **Grabar en bucle**: «Grabar» abre un patrón que da vueltas y suma, capa a capa, los sonidos que tocas y los patrones que lanzas y sueltas. «Deshacer vuelta» quita lo último. También los mandos que muevas, que dan la vuelta con él. Al acabar queda como un patrón más, con su botón.
    > **Loop recording**: "Record" opens a looping pattern that adds, layer by layer, the sounds you play and the patterns you launch and release. "Undo lap" removes the last layer. It also takes the knobs you move, looping with it. When you finish it stays as one more pattern with its own pad.
  - **Todo queda apuntado**: «Pasar al playlist» lleva lo que has lanzado y los mandos que has movido a una disposición nueva, para seguir desde ahí o exportarlo.
    > **Everything is kept**: "Send to playlist" takes what you launched and the knobs you moved to a new arrangement, ready to work on or export.
- **Lanzador por pistas**, en la otra pestaña del JAM (o desde el playlist): cada pista enseña sus patrones y sus clips de audio como botones, que entran y salen a compás, uno por pista a la vez. Cada uno tiene su tecla (del `1` a la `M`, por orden) y, con «Pads MIDI», su nota en un equipo. Los marcadores son escenas: lanzan todo lo que suena en su sitio, también con `Mayús` y su número o con un pad enlazado. Lo tocado pasa al playlist en una disposición nueva. En directo, mudio pregunta antes de cerrarse y avisa si se suelta un equipo MIDI.
  > **Track launcher**, in the other JAM tab (or from the playlist): each track shows its patterns and audio clips as pads that come in and out on the bar, one per track at a time. Each has its own key (from `1` to `M`, in order) and, with "MIDI pads", its note on a device. Markers are scenes: they launch everything that plays at their place, also with `Shift` and their number or a linked pad. Your performance goes to the playlist as a new arrangement. During a live set, mudio asks before closing and warns you if a MIDI device gets disconnected.
- **Clips de audio**: suelta un sonido en una pista del playlist, o usa «Poner en el playlist» en el menú de un canal. Se ve su onda, se cortan y se acortan, y suenan desde cualquier punto de la canción. Pueden seguir el tempo sin cambiar de tono (ver «Estirar»); lo que grabas y lo que pasas a audio lo hacen solos.
  > **Audio clips**: drop a sound on a playlist track, or use "Place in the playlist" in a channel's menu. They show their waveform, can be cut and shortened, and play from any point of the song. They can follow the tempo without changing pitch (see "Stretch"); what you record or render to audio does so by itself.
  - Cada clip de audio tiene su **volumen y sus fundidos** de entrada y salida: se arrastran con los tiradores de arriba, y con doble clic vuelven a como estaban.
    > Every audio clip has its own **volume and fades** in and out: drag the handles at the top, double-click to reset.
- **Regla**: pulsando en ella eliges dónde empieza a sonar la canción (en el playlist) o el patrón (en el piano roll). Los dos siguen la reproducción.
  > **Ruler**: click it to choose where the song (playlist) or the pattern (piano roll) starts playing. Both follow the playhead.
- **Graph editor** bajo el rack: nota, velocidad, afinado, balance, retraso y probabilidad de cada paso.
  > **Graph editor** under the rack: note, velocity, fine pitch, pan, shift and chance of each step.
- **Probabilidad por nota**: en el graph editor o en el carril del piano roll. Una nota al 50 % suena en unas vueltas sí y en otras no, siempre en las mismas, así que lo exportado suena como lo que se oye. En el piano roll se ve más tenue.
  > **Chance per note**: in the graph editor or the piano roll lane. A note at 50% plays on some passes of the loop and not on others, always the same ones, so the export sounds like what you hear. In the piano roll it looks fainter.
- **Swing** del rack, y en cada canal cuánto le llega, un retraso y una duración máxima de sus notas.
  > **Swing** for the rack, plus per-channel swing amount, note delay and maximum note length.
- **Arpegiador** (sube, baja, sube y baja o al azar, hasta cuatro octavas) y **eco de notas** (hasta diez, con caída, balance, tono y ping-pong) en cada canal. Los dos suenan también al tocar en vivo. Se pueden escribir en las notas.
  > **Arpeggiator** (up, down, up and down or random, up to four octaves) and **note echo** (up to ten, with decay, pan, pitch and ping-pong) on every channel. Both also work while playing live. You can burn them into notes.

### Instrumentos
> Instruments

- **Sampler**: wav, ogg, mp3 y flac.
  > **Sampler**: wav, ogg, mp3 and flac.
  - Filtro con resonancia; envolventes y LFO (al compás, si quieres) para el volumen, el balance, el tono, el corte y la resonancia.
    > Resonant filter; envelopes and LFOs (tempo-synced if you like) for volume, pan, pitch, cutoff and resonance.
  - Bucle hacia delante o de ida y vuelta, con fundido. Los puntos de bucle del wav se respetan.
    > Forward or ping-pong loop, with crossfade. Loop points in the wav are kept.
  - **Troceador** (menú del canal, «Trocear…»): parte el sample por sus golpes, al tempo o en partes iguales. Cada nota desde C5 toca un trozo, y el patrón se llena con todos en su sitio para quedarte con los que quieras. También con el sample estirado al tempo de la canción.
    > **Slicer** (channel menu, "Slice…"): chops the sample at its hits, to the tempo or in equal parts. Each note from C5 up plays one slice, and the pattern gets all of them in place so you keep the ones you want. It also works on a sample stretched to the song's tempo.
  - **Pasar a notas** (menú del canal): lo que suena en el sample se escribe como notas en canales nuevos que lo tocan. Una melodía de una sola voz, unos acordes, o una batería con el bombo, la caja y el charles por separado. Los acordes también pueden ir a la regla del playlist.
    > **Convert to notes** (channel menu): what plays in the sample is written as notes on new channels that play it. A single-voice melody, chords, or drums with kick, snare and hi-hat apart. Chords can also go onto the playlist ruler.
  - **Editor de tono** (menú del canal, «Editar el tono…»): las notas que canta una voz grabada, cada una a su altura. Se arrastran a otra, se llevan todas a una escala, del todo o en parte, y se les quita el vibrato que sobre. El timbre de la voz se conserva, y al sonar no gasta nada.
    > **Pitch editor** (channel menu, "Edit pitch…"): the notes sung in a recorded voice, each at its own height. Drag them to another, snap them all to a scale, fully or partly, and take out unwanted vibrato. The character of the voice is kept, and playing it costs nothing.
  - **Quitar silencios** (menú del canal, «Quitar silencios…»): deja los clips de una grabación en trozos con lo que se dice, con los huecos cerrados o cada uno en su sitio. Se ajusta viéndolo y oyéndolo, y estirando un trozo vuelve lo quitado.
    > **Remove silences** (channel menu, "Remove silences…"): turns the clips of a recording into pieces with just the speech, with the gaps closed or each one in place. You tune it while seeing and hearing it, and stretching a piece brings back what was removed.
  - **Separar pistas** (menú del canal, «Separar pistas…»): saca de una canción ya mezclada la voz, la batería, el bajo y lo demás, cada cosa en su canal, para remezclar o cantar encima. Sin inteligencia artificial y sin salir del navegador; la separación es aproximada, y va mejor con la voz en el centro de una mezcla estéreo.
    > **Split into stems** (channel menu, "Split into stems…"): pulls vocals, drums, bass and the rest out of a finished song, each onto its own channel, to remix or sing over. No AI, and nothing leaves the browser; the split is approximate, and works best with the vocals in the centre of a stereo mix.
  - **Antichasquido**: solo el final, un golpe apenas suavizado, o rampas de 20, 100 o 200 ms para pads.
    > **Declicking**: end only, a barely softened attack, or 20, 100 or 200 ms ramps for pads.
  - **Zona de teclas**: arrastra en la regla del teclado del canal para elegir en qué notas suena.
    > **Key zone**: drag on the channel keyboard's ruler to choose which notes it plays.
  - Grupos de corte (el charles cerrado calla al abierto) y máximo de voces.
    > Cut groups (closed hi-hat chokes the open one) and voice limit.
  - **Capas** (menú del canal, «Recibir notas de…»): un canal toca, además de las suyas, las notas de otro, con su propio sonido, tiempo y arpegio.
    > **Layers** (channel menu, "Receive notes from…"): a channel plays another one's notes on top of its own, with its own sound, timing and arpeggio.
  - **Canal MIDI propio** (menú del canal, «Tocar con el canal MIDI…»): lo que llegue por él toca siempre ese canal, aunque no esté elegido. Así, dos teclados o un teclado partido tocan cosas distintas a la vez.
    > **Its own MIDI channel** (channel menu, "Play from MIDI channel…"): whatever arrives on it always plays that channel, even when it is not selected. So two keyboards, or a split one, can play different things at once.
- **Efectos del sample**: pogo, al revés, normalizar, recortar, fundidos, saturación, filtro, modulación en anillo, reverb y retardo. Se calculan una vez y no gastan al tocar.
  > **Sample effects**: pogo, reverse, normalize, trim, fades, saturation, filter, ring modulation, reverb and delay. They are rendered once and cost nothing while playing.
- **3 Osc**: tres osciladores, unísono de 8 voces, filtro, envolventes, LFO, caída de tono, deslizamiento y una salida con saturación y corte de graves. Más de 150 presets: 42 con nombre (bajos tipo 303 y sonidos de consola de 8 bits incluidos) y las familias de makina: bajos, ácidos, melodías, stabs y rayadas.
  > **3 Osc**: three oscillators, 8-voice unison, filter, envelopes, LFO, pitch drop, glide and an output stage with drive and low cut. Over 150 presets: 42 named ones (303-style basses and 8-bit console sounds included) and the makina families: basses, acids, leads, stabs and hoovers.
- **Wave Synth**: tablas de ondas con dos osciladores de hasta 16 voces, dos filtros, tres envolventes, cuatro LFO dibujables y cuatro macros.
  > **Wave Synth**: wavetable synth with two oscillators of up to 16 voices, two filters, three envelopes, four drawable LFOs and four macros.
  - Se modula arrastrando una fuente a un mando, o con la matriz de 16 filas.
    > Modulate by dragging a source onto a knob, or with the 16-row matrix.
  - Tablas propias, dibujadas a mano o sacadas de un audio. 34 presets, con guitarras: española, acústica, eléctrica limpia, saturada y de solo.
    > Your own tables, drawn by hand or taken from audio. 34 presets, guitars included: nylon, acoustic, clean electric, crunch and lead.
- **FM Synth**: cuatro operadores con proporción, envolvente y fuerza propias, ocho algoritmos que se eligen por su dibujo, realimentación, unísono de 4 voces, LFO y 30 presets: pianos eléctricos, campanas, marimba, bajos, metales, flauta, órganos y fondos.
  > **FM Synth**: four operators, each with its own ratio, envelope and velocity, eight algorithms picked by their diagram, feedback, 4-voice unison, LFO and 30 presets: electric pianos, bells, marimba, basses, brass, flute, organs and pads.
- **Voz**: canta la letra que le escribas. El texto se separa en sílabas y se reparte en las notas del patrón, y se lee en el idioma que elijas: español, catalán, gallego, euskera, italiano, portugués, francés, inglés o japonés (en kana o en letras latinas). Voz sintética propia, por modelado del tracto vocal, sin grabaciones de nadie: tamaño, tono, tensión, brillo de cantante, nariz, aire, aspereza, vibrato, enlace entre notas, ataque desde abajo, desvío humano, consonantes y coro de hasta siete. 26 presets: pop, balada, soprano, tenor, barítono, flamenco, rock, coros, monjes, susurro, robot, monstruo…
  > **Voice**: sings the lyrics you write. The text is split into syllables and spread over the pattern's notes, and read in the language you choose: Spanish, Catalan, Galician, Basque, Italian, Portuguese, French, English or Japanese (in kana or Latin letters). Our own synthetic voice, modeling the vocal tract, with nobody's recordings: size, tone, tension, singer’s ring, nasality, breath, growl, vibrato, note glide, scoop, human drift, consonants and a choir of up to seven. 26 presets: pop, ballad, soprano, tenor, baritone, flamenco, rock, choirs, monks, whisper, robot, monster…
  - La letra se guarda tal como la escribes, con sus renglones, aunque todavía no haya notas. Un guion suelto alarga la sílaba anterior otra nota, y con «Traer de la Voz» pasa al karaoke ya colocada.
    > Lyrics are kept exactly as you write them, line breaks included, even before there are any notes. A lone hyphen holds the previous syllable for one more note, and "Take from the Voice" sends them to the karaoke already in time.
  - **Cantada por una persona**: escribe la letra, elige una voz grabada y pulsa «Cantar con ella». mudio busca en lo que leyó esa persona los trozos que dicen cada sílaba, los une y los lleva a tu melodía, sin inteligencia artificial. Queda en un clip de audio, en la octava donde esa voz canta bien; si cambias algo, vuelve a pulsar y se sustituye. Hay una de mujer y otra de hombre en español e inglés, y una de hombre en italiano. Las españolas cantan también en gallego y euskera; la de mujer, además, en catalán, italiano, portugués y japonés, y la italiana, en portugués: con su acento, pero se entiende. Cada una se baja la primera vez que se usa, unos 5 MB.
    > **Sung by a person**: write the lyrics, pick a recorded voice and press "Sing with it". mudio searches what that person once read for the pieces that say each syllable, joins them and moves them to your melody, with no artificial intelligence. You get an audio clip, in the octave where that voice sings well; change something, press again and it is replaced. There is a woman and a man in Spanish and in English, and a man in Italian. The Spanish ones also sing in Galician and Basque; the woman, in Catalan, Italian, Portuguese and Japanese too, and the Italian, in Portuguese: with their accent, but you can understand them. Each one is downloaded the first time you use it, about 5 MB.
- **Granular**: toca cualquier sample a trocitos que se pisan. El tono va con la tecla y la velocidad va aparte, así que se congela, se estira, se da la vuelta o se desordena. Tamaño, densidad, dispersión, octavas sueltas y 16 presets. Un canal de sample se convierte en uno desde «Reemplazar instrumento…» sin perder su sonido.
  > **Granular**: plays any sample as small overlapping grains. Pitch follows the key while speed goes its own way, so you can freeze it, stretch it, reverse it or scramble it. Size, density, spray, stray octaves and 16 presets. A sample channel becomes one from "Replace instrument…" and keeps its sound.
- **Drum Synth**: cajas, palmas, charles, platos, toms y percusión sin samples: un cuerpo de dos osciladores cuyo tono cae, ruido filtrado con varios golpes seguidos, metal, clic y saturación. Más de 100 presets: los clásicos 808 y 909, los de una consola de 8 bits, percusión de mano (congas, bongós, cajón, timbal, güiro, palmas…) y familias de makina con cajas, palmas, charles, percusión, platos y efectos.
  > **Drum Synth**: snares, claps, hats, cymbals, toms and percussion without samples: a two-oscillator body with a falling pitch, filtered noise with repeated hits, metal, click and drive. Over 100 presets: the 808 and 909 classics, 8-bit console ones, hand percussion (congas, bongos, cajon, timbale, guiro, flamenco claps…) and makina families with snares, claps, hats, percussion, crashes and effects.
- **Multisample**: pianos, cuerdas, baterías y lo que tengas en SoundFont (`.sf2`) o en SFZ con sus samples (wav, flac, ogg o mp3). Respeta las zonas de tecla y de fuerza, los bucles, las envolventes, los filtros, los grupos y las repeticiones por turnos, y añade fuerza, ataque, relajación, corte, vibrato, modo mono y apertura. De un archivo con muchos instrumentos eliges el que quieras, y solo ese se guarda con la canción.
  > **Multisample**: pianos, strings, drums and whatever you have as a SoundFont (`.sf2`) or as SFZ with its samples (wav, flac, ogg or mp3). It follows key and velocity zones, loops, envelopes, filters, groups and round robins, and adds velocity, attack, release, cutoff, vibrato, mono mode and width. Pick any instrument from a file that has many, and only that one is saved with the song.
  - Suelta el `.sf2` en cualquier parte. Un SFZ solo nombra sus samples: ábrelo con «Carpeta SFZ…» o desde el navegador de archivos. De los SoundFont no se tocan los moduladores, la envolvente del filtro ni los envíos a chorus y reverb; de los SFZ, lo que va por mandos MIDI ni lo que suena al soltar la tecla.
    > Drop the `.sf2` anywhere. An SFZ only names its samples: open it with "SFZ folder…" or from the file browser. SoundFont modulators, filter envelopes and chorus/reverb sends are not played, nor are SFZ regions driven by MIDI controllers or by releasing the key.
- **Guitar Synth**: cuerdas pulsadas por modelado físico (Karplus-Strong): dónde se pulsa, brillo de la púa, apagado al soltar, vibrato y deslizar en modo mono. Dos tipos, acústica (caja) y eléctrica (pastilla), con amplificador de válvulas y pedales dentro del propio instrumento: compresor, wah, chorus, phaser, trémolo, delay y reverb. 25 presets: guitarras acústicas y eléctricas (eléctrica, limpia, jazz, funk, surf, saturada, rock, metal, solo, blues, con phaser), bajos, arpa, koto, banjo, mandolina, ukelele y pizzicato.
  > **Guitar Synth**: physically modeled plucked strings (Karplus-Strong): pluck position, pick brightness, muting on release, vibrato and mono glide. Two types, acoustic (body) and electric (pickup), with a tube amp and pedals built into the instrument itself: compressor, wah, chorus, phaser, tremolo, delay and reverb. 25 presets: acoustic and electric guitars (electric, clean, jazz, funk, surf, crunch, rock, metal, lead, blues, phased), basses, harp, koto, banjo, mandolin, ukulele and pizzicato.
- **Kick Synth**: bombos con barrido de tono, clic, ruido, cola y saturación. 81 presets: house, techno, makina, hardcore, uptempo, hardstyle, drum & bass y cajas de ritmos (808, 909, 707, 606, CR-78). La frecuencia se lee y se escribe también como nota («C2»), y los 808 largos están en Do para hacer de bajo.
  > **Kick Synth**: kicks with pitch sweep, click, noise, tail and saturation. 81 presets: house, techno, makina, hardcore, uptempo, hardstyle, drum & bass and drum machines (808, 909, 707, 606, CR-78). The frequency also reads and types as a note ("C2"), and the long 808s are tuned to C so they can play the bass line.
- **Tono general**, junto al swing: sube o baja todos los canales que lo siguen.
  > **Main pitch**, next to the swing knob: shifts every channel that follows it.
- **Plugins VST 3**, en la aplicación de Windows: los instrumentos y los efectos que tengas instalados, ordenados por lo que hacen. [Cómo se usan](#plugins-vst-3).
  > **VST 3 plugins**, in the Windows app: the instruments and effects you have installed, sorted by what they do. [How to use them](#plugins-vst-3).
- **Equipos externos**: un canal puede tocar un sintetizador o una caja de ritmos de verdad, y mandarle el tempo.
  > **External gear**: a channel can play a real synth or drum machine, and send it the tempo.

### Mezclar
> Mix

- **Mixer** de 125 pistas y Master: volumen, balance, separación estéreo, fase, solo y nivel. Limitador en la salida.
  > **Mixer** with 125 tracks and Master: volume, pan, stereo separation, phase, solo and meters. Limiter on the output.
- **Envíos**: una pista va a varias, cada una con su nivel, para agrupar una batería o compartir una reverb.
  > **Sends**: a track can feed several others, each at its own level, to group drums or share a reverb.
- **Entrada de audio** en cualquier pista: el micro o la entrada de la tarjeta (los dos lados o uno) suena por ella con sus efectos. El equipo se elige en los ajustes de audio.
  > **Audio input** on any track: the microphone or the sound card input (both sides or one) plays through it with its effects. Pick the device in the audio settings.
- **Acordes de la canción**: con clic derecho en la regla del playlist, uno a uno o una progresión entera (pop, jazz, cadencia andaluza…) en la tónica que elijas. El piano roll sombrea sus notas, el generador de melodías los sigue, y desde sus herramientas se escriben como notas o se ajusta a ellos lo que ya hay.
  > **Song chords**: right-click the playlist ruler, one by one or a whole progression (pop, jazz, Andalusian cadence…) in the key you choose. The piano roll shades their notes, the melody generator follows them, and its tools can write them as notes or fit existing notes to them.
- **Corrector de tono**: efecto de pista que lleva una voz a la nota de la escala que elijas, en vivo. Despacio suena natural y conserva el vibrato; al momento, da el efecto robot. También transporta hasta una octava.
  > **Pitch corrector**: a track effect that pulls a voice to the notes of the scale you choose, live. Slow sounds natural and keeps the vibrato; instant gives the robot effect. It also transposes up to an octave.
- **Efectos de pista**, hasta 10 por pista: reverb (también a contratiempo y cortada), distorsión, delay al tempo y ecualizador. Los que no suenan no gastan.
  > **Track effects**, up to 10 per track: reverb (also off-beat and gated), distortion, tempo-synced delay and EQ. Idle effects cost nothing.
- **Compresor** con cadena lateral: puede escuchar otra pista, como el bombo que hace bombear el bajo, aunque esa pista no suene en la general.
  > **Compressor** with sidechain: it can listen to another track, like the kick that makes the bass pump, even if that track isn't heard in the master.
- **Compresor multibanda**: graves, medios y agudos por separado, cada uno con su umbral, sus tiempos y su ganancia, y que además puede subir lo flojo. Se escucha cada banda sola y se regula todo con un mando de cantidad.
  > **Multiband compressor**: lows, mids and highs apart, each with its own threshold, timing and gain, and able to lift quiet parts too. Listen to a single band, and scale it all with one amount knob.
- **Amplificador** de guitarra y de bajo: limpio, crunch, alta ganancia o de bajo, con sus tonos, cuatro altavoces y el micro más al centro o al borde. El empuje cambia el carácter y no el volumen. Con la cadena «Guitarra enchufada», del cable a sonar.
  > Guitar and bass **amplifier**: clean, crunch, high gain or bass, with its tone controls, four speakers and a mic closer to the centre or the edge. Drive changes the character, not the volume. The "Plugged-in guitar" chain takes you from cable to sound.
- **Masterizar**: excitador (cuerpo abajo y aire arriba), recortador limpio con techo, cinta (tres velocidades, graves y lloro), ecualizador dinámico de cuatro bandas que solo actúa cuando una frecuencia se pasa, y el paramétrico también solo en el centro o solo en los lados.
  > **Mastering**: exciter (body below, air on top), clean clipper with ceiling, tape (three speeds, low bump and wow), a four-band dynamic EQ that acts only when a frequency goes over, and the parametric EQ can also work on the middle or the sides alone.
- **Cadenas** de efectos ya hechas, en el panel del mixer: para masterizar (natural, plataformas, discoteca, cálida, a todo volumen, casete, voz hablada) y para una voz, una batería, un bajo, una guitarra (también recién enchufada, igual que el bajo) o un fondo. Lo fuerte se remata con la ganancia del limitador, mirando los LUFS del analizador que llevan al final.
  > Ready-made effect **chains**, in the mixer panel: for mastering (natural, streaming, club, warm, loud, cassette, spoken voice) and for a vocal, drums, bass, guitar (also straight from the cable, like the bass) or pad. Finish the loudness with the limiter gain, watching the LUFS in the analyzer at the end of the chain.
- **Modulador**: un efecto que no toca el sonido y mueve otros mandos (de canales, de instrumentos o del mixer) con lo que suena por su pista, con un LFO al compás o con los dos. Se elige el mando tocándolo, y de dónde a dónde va. Mientras suena, se ve moverse.
  > **Modulator**: an effect that leaves the sound alone and moves other controls (channels, instruments or mixer) with the level of its track, a tempo-synced LFO, or both. Click the control to pick it, and set its range. You can see it move as it plays.
- **Puerta de ruido**, también con cadena lateral (un fondo que solo suena con cada golpe de otra pista), **de-esser** para las eses de la voz y **limitador** con techo para el final del Master.
  > **Noise gate**, also with sidechain (a pad that only plays with each hit of another track), **de-esser** for vocal sibilance and a **limiter** with ceiling for the end of the master.
- Compresores, puerta, de-esser y limitador enseñan en su ventana cuánto bajan la señal mientras suena.
  > Compressors, gate, de-esser and limiter show in their window how much they reduce the signal as it plays.
- **Analizador** en cualquier punto de una pista: el espectro (con la frecuencia que más suena y su nota), la onda, el campo estéreo con la correlación entre los lados o la sonoridad en LUFS mientras suena.
  > **Analyzer** anywhere on a track: the spectrum (with the loudest frequency and its note), the waveform, the stereo field with the correlation between sides, or the loudness in LUFS as it plays.
- **Afinador** en una pista o con el micro: la nota, su frecuencia y cuánto se desvía, en verde dentro del margen. Su La (440 Hz) es el del tono general.
  > **Tuner** on a track or with the microphone: the note, its frequency and how far off it is, green within the tolerance. Its A (440 Hz) follows the master pitch.
- **Reverb por convolución**: habitación, estudio, sala de conciertos, iglesia, cueva, placa, muelles, al revés y altavoz de guitarra, o la respuesta de cualquier sitio en un archivo tuyo, que se guarda con la canción. Sin retraso.
  > **Convolution reverb**: room, studio, concert hall, church, cave, plate, springs, backwards and guitar speaker, or the response of any place from a file of yours, saved with the song. No latency.
- **Vocoder** de 4 a 32 bandas: la voz de la pista da forma a otra pista (un pad con los acordes) o a su propia sierra, con formantes, ruido para las consonantes, ataque y caída.
  > **Vocoder** with 4 to 32 bands: the track's voice shapes another track (a pad playing the chords) or its own saw, with formant shift, noise for consonants, attack and release.
- **Ecualizador paramétrico** de siete bandas (campana, estantes, cortes de 12 y 24 dB por octava y rechazo), que se arrastran sobre la curva con lo que suena detrás. La rueda cambia la anchura; el botón derecho, el tipo.
  > **Parametric EQ** with seven bands (bell, shelves, 12 and 24 dB per octave cuts, and notch), dragged over the curve with the sound behind it. The wheel changes the width; right-click changes the type.
- El **compresor** y la **puerta** pueden escuchar solo desde una frecuencia, para que no mande el bombo; el **delay** va en pasos o en milisegundos y pierde graves en cada vuelta; y el **filtro con LFO** puede abrirse también con lo que suena, como un wah automático.
  > The **compressor** and **gate** can listen only above a frequency, so the kick does not rule; the **delay** runs in steps or milliseconds and loses lows on each repeat; and the **LFO filter** can also open with the sound itself, like an auto-wah.
- **Todo a la vez**: si un efecto retrasa su pista (el corrector de tono o el limitador), las demás la esperan solas, y lo exportado empieza donde debe. El **limitador** puede mirar hasta 10 ms por delante, para no deformar los picos, y contar los picos de verdad. De fábrica no retrasa nada.
  > **Everything in sync**: when an effect delays its track (the pitch corrector or the limiter), the others wait for it on their own, and exports start where they should. The **limiter** can look up to 10 ms ahead, so it does not bend the peaks, and count true peaks. By default it adds no delay.
- **Modelador de golpes** (más o menos ataque y cola, sin umbral), **reductor de bits** (bits, muestreo y desorden) e **imagen estéreo** (graves en el centro, anchura, y otra para los agudos).
  > **Transient shaper** (more or less attack and sustain, no threshold), **bitcrusher** (bits, sample rate and jitter) and **stereo image** (lows in the centre, width, and a separate one for the highs).
- **Repetidor** al compás: en el tramo que elijas de cada compás, repite el trozo que entra, con caída, tono, sentido y probabilidad. Redobles, tartamudeo y cinta que se para, también al exportar.
  > **Beat repeater**: in the part of each bar you choose, it repeats the incoming slice, with decay, pitch, direction and chance. Rolls, stutters and tape stops, in exports too.
- **Corte** al compás: trocea la voz (o lo que sea) con un patrón de 16 trozos, y en los cortados deja silencio, repite el trozo anterior, lo da la vuelta o hace un glitch distinto en cada uno.
  > **Cutter**: chops the vocal (or anything) to the beat with a 16-slice pattern, and fills the cut slices with silence, the previous slice, that slice reversed or a different glitch each time.
- **Modulación**: chorus de hasta 4 voces, flanger con realimentación positiva o negativa y phaser de 2 a 12 etapas, todos con los lados separables.
  > **Modulation**: chorus with up to 4 voices, flanger with positive or negative feedback and a 2 to 12 stage phaser, all with adjustable stereo spread.
- **Filtro con LFO** al compás: paso bajo, banda o alto que se abre y se cierra con la canción, de 1/32 a cuatro compases, con seno, triángulo, sierra, cuadrada o pasos al azar.
  > **LFO filter** synced to the song: low, band or high pass that opens and closes with the beat, from 1/32 to four bars, with sine, triangle, saw, square or random steps.
- **Presets** por categorías en cada sintetizador y efecto. Los tuyos sirven en todos tus proyectos y se exportan como `.mdpreset`.
  > **Presets** by category for every synth and effect. Yours work across all your projects and export as `.mdpreset`.
  - El elegido se guarda con el proyecto: aunque lo retoques, se sabe cuál era y cada mando puede volver a él. El canal toma su nombre mientras no le pongas otro.
    > The chosen one is saved with the project: even after tweaking it, you can tell which it was and send any knob back to it. The channel takes its name until you give it another.
- Una pista, o el mixer entero, se exporta como `.mdmixer` y se importa en otra canción.
  > A track, or the whole mixer, exports as `.mdmixer` and imports into another song.

### Tocar y grabar
> Play and record

- **Teclados MIDI** por cable y por Bluetooth, con fuerza, pedal y rueda de tono. Se conectan en marcha.
  > **MIDI keyboards** over USB and Bluetooth, with velocity, sustain pedal and pitch wheel. Hot-plug supported.
- **Grabar lo que tocas** con el teclado MIDI, el del ordenador o el de la pantalla: metrónomo, cuenta atrás, ajuste a la rejilla y vueltas.
  > **Record what you play** with a MIDI keyboard, your computer keyboard or the on-screen one: metronome, count-in, snap to grid and loop recording.
- **Escribir paso a paso**: con el botón del piano roll, cada nota o acorde que tocas se pone en la rejilla y se avanza al soltarlo.
  > **Step entry**: with the piano roll button, every note or chord you play goes onto the grid, moving on as you let go.
- **Grabar lo que suena a un archivo** (panel de grabar): todo lo que sale, tal como se oye, en un wav de 24 bits. Para un directo con el lanzador o unos mandos movidos a mano. El tiempo va a la vista, con su botón para guardar.
  > **Record the output to a file** (record panel): everything you hear, as a 24-bit wav. For a live set with the launcher, or knobs moved by hand. The time stays in view, with a button to save.
- **Recuperar lo tocado**: ¿ha salido bien y no estabas grabando? En el panel de grabar, o con `Alt` + `Mayús` + `R`, eliges entre tus últimas cinco tomas y se convierte en notas. Si sonaba el patrón, en su sitio del compás.
  > **Recover what you played**: did it come out great and you were not recording? From the record panel, or with `Alt` + `Shift` + `R`, pick one of your last five takes and it becomes notes. If the pattern was playing, in its place in the bar.
- **Pasar un canal a audio**: en el menú del canal. Lo que toca queda como clip de audio en el playlist, con sus notas, su arpegio y sus mandos ya dentro, y el canal original se silencia. Gasta menos y se puede cortar. También una pista entera del mixer, en su menú: con sus efectos dentro.
  > **Render a channel to audio**: in the channel's menu. What it plays becomes an audio clip in the playlist, with its notes, arpeggio and knob moves baked in, and the original channel is muted. It uses less CPU and can be cut. A whole mixer track too, from its menu: with its effects baked in.
- **Grabar el micro o la entrada de la tarjeta**: elige la entrada en una pista del mixer y graba «Audio de entrada». Queda como clip de audio en el playlist, sin efectos: suena por esa misma pista, con los suyos, y los puedes cambiar después. Con una base en el patrón y el playlist vacío, la oyes mientras grabas y queda debajo de lo grabado.
  > **Record the mic or the audio interface input**: choose the input on a mixer track and record "Audio input". It becomes an audio clip in the playlist, recorded dry: it plays through that same track, with its effects, so you can change them later. With a beat in the pattern and an empty playlist, you hear it while recording and it stays under your take.
- **Clips de automatización**: toca un mando, y pulsa el botón de la curva en el playlist (o «Clip de automatización» en los eventos). Dibujas una curva suave, con puntos que se arrastran y se curvan, y se coloca, se corta y se repite en el playlist como cualquier clip.
  > **Automation clips**: touch a knob and press the curve button in the playlist (or "Automation clip" in the events). You draw a smooth curve, with points to drag and bend, and place, cut and repeat it in the playlist like any clip.
- **Tomas**: elige en el panel de grabar los compases de cada toma, o pon un bucle en el playlist, y cada vuelta que grabas es una toma en su pista. Suena la última entera. Con «Cortar» se parten todas por el mismo sitio, y con «Silenciar» eliges cuál suena en cada trozo.
  > **Takes**: set the bars per take in the record panel, or put a loop marker in the playlist, and each lap you record becomes a take on its own track. The last complete one plays. "Slice" splits them all at the same point, and "Mute" picks which one plays in each part.
- **Grabar los mandos**: lo que gires mientras grabas se mueve solo al sonar, y se retoca dibujando.
  > **Record knob moves**: what you turn while recording moves by itself on playback, and you can redraw it.
- **Tempo que cambia**: el tempo se graba y se dibuja como cualquier mando, en BPM: la curva enseña solo lo que hay alrededor, y el valor de cada punto se puede escribir (de 90 a 110 entre dos compases). Lo siguen las notas, el reloj, el metrónomo, los equipos MIDI y lo exportado.
  > **Changing tempo**: tempo is recorded and drawn like any other knob, in BPM: the curve only shows the range around it, and you can type each point's value (from 90 to 110 between two bars). Notes, the clock, the metronome, MIDI devices and exports follow it.
- **Tempo a golpes** (clic derecho en el tempo) y **medir el tempo** de un sample (menú del canal): para llevar la canción al suyo, o estirarlo para que la siga.
  > **Tap tempo** (right-click the tempo) and **tempo detection** for a sample (channel menu): set the song to it, or stretch the sample to follow the song.
- **Marcadores, bucles y compás**: con clic derecho en la regla del playlist. Un marcador lleva a su sitio con un clic; un bucle hace que la canción repita solo desde él hasta el marcador siguiente; un cambio de compás (2/4 a 12/8) renumera la regla, dibuja así los compases del playlist y del piano roll, ajusta a ellos lo que mueves y mueve los acentos del metrónomo. Lo exportado es siempre la canción entera.
  > **Markers, loops and time signature**: right-click the playlist ruler. A marker takes you there with a click; a loop makes the song repeat only from it to the next marker; a time signature change (2/4 to 12/8) renumbers the ruler, draws and snaps to its real bars in the playlist and the piano roll, and moves the metronome accents. Exports are always the whole song.
- **Música para un vídeo**: la regla del playlist dice el compás y el segundo que hay bajo el ratón. Con clic derecho, «Que suene en el segundo…» cambia el tempo para que ese punto caiga justo en el momento que escribas (`12.4`, `1:02.5`), como un corte de la imagen. El tempo admite tres decimales.
  > **Music for video**: the playlist ruler shows the bar and the second under the mouse. Right-click and "Make it play at the second…" changes the tempo so that point lands exactly at the time you type (`12.4`, `1:02.5`), such as a cut in the picture. Tempo takes three decimals.
- **Tramos de la canción**: con Mayús y arrastrando en la regla eliges uno, y suena en bucle. Se puede exportar solo, repetir detrás, meter el mismo tiempo vacío o quitarlo (Ctrl+Supr): los clips, los mandos, los marcadores, los acordes y la letra se mueven con él. En el menú de la regla, lo mismo con un compás.
  > **Song ranges**: hold Shift and drag on the ruler to select one, and it loops. Export just that part, duplicate it, insert as much empty time or remove it (Ctrl+Del): clips, automation, markers, chords and lyrics move along. The ruler menu does the same with a single bar.
- **Menú de cada mando** (clic derecho, o mantener pulsado): escribir el valor («440», «1,5 kHz», «30 izq»), volver al del preset o al de fábrica, automatizarlo con un clip o enlazarlo con uno de tu equipo MIDI. `Intro` escribe el valor sin abrir el menú.
  > **A menu on every knob** (right-click, or press and hold): type the value ("440", "1.5 kHz", "30 left"), go back to the preset's or the default one, automate it with a clip or link it to your MIDI controller. `Enter` types the value without opening the menu.
- **Enlazar mandos, botones y pads**: tocas uno de mudio, mueves uno del teclado MIDI y quedan unidos. También reproducir, parar, grabar, callar todo, cambiar de patrón, los bancos del JAM, las escenas del lanzador, y encender canales, pistas y efectos: un toque los cambia, y mantenido, solo mientras lo pulsas.
  > **Link knobs, buttons and pads**: touch one in mudio, move one on your MIDI controller, and they're linked. Play, stop, record, stop all, switching patterns, the JAM banks, the launcher scenes, and turning channels, tracks and effects on or off can be linked too: a tap toggles them, and holding keeps them only while pressed.

### Archivos
> Files

- **Proyectos** en un solo archivo `.mudio`, con sus sonidos dentro. Lo último se guarda solo en el navegador.
  > **Projects** in a single `.mudio` file, sounds included. Your latest work is saved in the browser automatically.
  - **Copias en el navegador**: lo que descartas, lo que dejó otra pestaña y, cada diez minutos de cambios, lo que haya. Las doce últimas están en «Recientes». Se pueden tener varias pestañas abiertas, cada una con su proyecto.
    > **Copies in the browser**: what you discard, what another tab left behind and, every ten minutes of changes, the current state. The last twelve are under "Recent". You can have several tabs open, each with its own project.
- **Deshacer y rehacer**, con la lista de pasos para volver a cualquiera.
  > **Undo and redo**, with a step history to jump back to any point.
- **Información del proyecto**: título, autor, género, comentarios y enlace. Va también en el audio exportado.
  > **Project info**: title, artist, genre, comments and link. It is written into exported audio too.
- **Exportar** la canción o un patrón a WAV (16, 24 o 32 bits), FLAC (16 o 24) o MP3 (320, 192 o 128 kbps), más deprisa que en tiempo real. Con «Compartir» se manda a otra aplicación (WhatsApp, correo…) si el aparato lo permite. Una barra dice cuánto falta, y se puede cancelar en cualquier momento.
  > **Export** the song or a pattern to WAV (16, 24 or 32-bit), FLAC (16 or 24-bit) or MP3 (320, 192 or 128 kbps), faster than real time. "Share" sends it to another app (WhatsApp, email…) if the device allows it. A bar shows how much is left, and you can cancel at any point.
  - Mide la **sonoridad** (LUFS) y el pico real de lo exportado y, si quieres, lo lleva a un nivel: −9 para bailar, −14 para plataformas, −16 para pódcast o −23 para televisión, sin pasar de −1 dBTP. Si el limitador de la salida ha tenido que trabajar, te lo dice.
    > It measures the **loudness** (LUFS) and true peak of the export and, if you like, takes it to a target: −9 for clubs, −14 for streaming, −16 for podcasts or −23 for broadcast, never above −1 dBTP. If the output limiter had to step in, it tells you.
- **Fotos y vídeos**: suéltalos en el playlist (o «+» › Vídeo › Foto o vídeo) y se montan como los demás clips: moverlos, cortarlos, silenciarlos. Con fundidos, movimiento de cámara, encaje, escala, posición, opacidad, brillo, contraste, saturación, desenfoque y filtros. Si el vídeo tiene sonido, va en su propio canal, con sus efectos. Se guardan dentro del proyecto y salen en el vídeo exportado.
  > **Photos and videos**: drop them on the playlist (or "+" › Video › Photo or video) and edit them like any clip: move, cut, mute. With fades, camera motion, fit, scale, position, opacity, brightness, contrast, saturation, blur and filters. If the video has sound, it goes to its own channel, with its effects. They are stored inside the project and show in the exported video.
- **Karaoke**: un canal de vídeo con la letra de la canción, que se va iluminando, con la línea siguiente debajo y cuenta atrás tras los silencios. Se escribe o se pega, y se coloca pulsando un botón al ritmo, línea a línea o palabra a palabra. Abre y guarda `.lrc`, y sale en el vídeo exportado. Si eliges qué canal lleva la melodía, «Puntuar» escucha el micro y te da una nota de 0 a 100, en la octava en la que cantes.
  > **Karaoke**: a video channel with the song's lyrics, lighting up as they are sung, with the next line below and a countdown after each break. Write or paste them, then place them by pressing a button in time, line by line or word by word. It opens and saves `.lrc`, and shows in the exported video. Choose which channel carries the melody and "Score" listens to the mic and rates you from 0 to 100, in whichever octave you sing.
- **Bailarín**: otro canal de vídeo, con un muñeco que baila. Cada nota es un paso (rebote, balanceo, palmas, brazos arriba, disco, robot, twist, patadas, salto, giro, ola de brazos, marcha, salsa, shuffle, cabeceo y reverencia) que dura lo que la nota, al compás; varios a la vez se juntan. Las notas de sitio lo llevan deslizándose a la izquierda, al centro o a la derecha. Encima de otros canales de vídeo, se pinta sobre ellos. Se elige su personaje: maniquí, anime, flamenca, disco, hip hop, bailarina, robot o rockero.
  > **Dancer**: another video channel, with a dancing figure. Each note is a move (groove, sway, clap, arms up, disco, robot, twist, kicks, jump, spin, arm wave, march, salsa, shuffle, headbang and bow) lasting as long as the note, in time; several at once combine. Place notes slide it to the left, center or right. Placed after other video channels, it is drawn over them. Pick its character: mannequin, anime, flamenco, disco, hip hop, ballerina, robot or rocker.
- **Exportar vídeo**: con canales de vídeo, el formato «Vídeo WebM» saca lo que pinta el visor, en 1280 × 720 o 1920 × 1080 a 30 imágenes por segundo, con el audio en Opus o solo la imagen. Lo codifica el propio navegador (Chromium, Firefox y Safari actuales).
  > **Export video**: with video channels, the "WebM video" format renders what the viewer draws, at 1280 × 720 or 1920 × 1080 and 30 frames per second, with Opus audio or picture only. The browser itself encodes it (current Chromium, Firefox and Safari).
- **Archivos MIDI** (`.mid`): abrir uno, o soltarlo en la página, monta una canción con un canal por pista, o por pieza en la batería, el sonido que más se le parece, y su tempo, sus compases y su expresión. Al exportar, el formato «MIDI (solo las notas)» guarda lo que tocan los canales, con su swing, sus arpegios, su volumen y su instrumento: el que traía el archivo o el más parecido.
  > **MIDI files** (`.mid`): opening one, or dropping it on the page, builds a song with one channel per track, or per piece for drums, the closest matching sound, and its tempo, time signatures and expression. When exporting, the "MIDI (notes only)" format saves what the channels play, with their swing, arpeggios, volume and instrument: the one the file had, or the closest.
- **Pistas sueltas** (stems): un archivo por pista del mixer, todos igual de largos, juntos en un `.zip`. Cada una suena como en la mezcla: la que se agacha con el bombo lo sigue haciendo, y las que callan no salen.
  > **Stems**: one file per mixer track, all the same length, together in a `.zip`. Each one sounds as it does in the mix: a track ducked by the kick still ducks, and silent tracks are left out.
- **Navegador de archivos**: tus carpetas de sonidos, instrumentos (SF2 y SFZ) y canciones. Pulsa para escuchar, arrastra para cargar. El último sonido y la canción abierta quedan marcados.
  > **File browser**: your folders of sounds, instruments (SF2 and SFZ) and songs. Click to preview, drag to load. The last sound and the open song stay highlighted.
  - **Buscar** en todas las carpetas a la vez, por palabras sueltas, y marcar **preferidos** con una estrella. Se pueden soltar varios sonidos de golpe.
    > **Search** every folder at once, by loose words, and star your **favorites**. You can drop several sounds in one go.
- **Veintisiete canciones de fábrica**: clásicos arreglados como electrónica (Beethoven en house y hardcore, Grieg en makina, Pachelbel en trance, Bach en hardstyle, Satie en chillout con guitarra española) y cuatro propias: acid techno, lo-fi con guitarra eléctrica, downtempo con guitarra acústica y synthwave con guitarras saturadas. Las guitarras son del Guitar Synth. Y ocho cortas para oír lo demás: FM, percusión con moduladores, granular, un piano de muchas muestras, una voz grabada que canta en inglés y tres con vídeo (luces, bailarines y karaoke), que abren solas el visor. Y nueve de pista, enteras: house, tribal house, techno, tribal techno, hard trance y cuatro de makina (melódica, de rayadas, ácida y de los noventa).
  > **Twenty-seven demo songs**: classics rearranged as electronic music (Beethoven as house and hardcore, Grieg as makina, Pachelbel as trance, Bach as hardstyle, Satie as chillout with nylon guitar) and four originals: acid techno, lo-fi with electric guitar, downtempo with acoustic guitar and synthwave with distorted guitars. The guitars come from the Guitar Synth. Plus eight short ones to hear the rest: FM, drum synthesis with modulators, granular, a multisampled piano, a recorded voice singing in English and three with video (lights, dancers and karaoke) that open the viewer on their own. And nine full club tracks: house, tribal house, techno, tribal techno, hard trance and four makina ones (melodic, hoover, acid and nineties).
- **Plantillas** para empezar: house, techno, makina, reggaeton, trap, lo-fi, acústico con voz (cuatro acordes rasgueados para cantar encima), rock (batería, bajo y guitarra, y una pista con amplificador para enchufar la tuya) y 8 bits (los pulsos, el triángulo y el ruido de una consola antigua), con sus canales, su mezcla y un ritmo. Y pódcast: dos voces ya tratadas y una música que baja cuando se habla. Salen en la bienvenida la primera vez (y en Configuración › Ayuda), y en «Nuevo desde una plantilla…».
  > **Templates** to start from: house, techno, makina, reggaeton, trap, lo-fi, acoustic with vocals (four strummed chords to sing over), rock (drums, bass and guitar, plus an amped track to plug yours into) and 8-bit (the pulses, triangle and noise of an old console), each with its channels, mix and a beat. And podcast: two processed voices and music that ducks while they speak. They show up on the first-run welcome (also in Settings › Help), and under "New from a template…".

### Interfaz
> Interface

- **Consola**: reproducir, parar, reloj, nivel, volumen general, espectro y carga del audio, con su gráfica del último minuto al pulsarla.
  > **Console**: play, stop, clock, output meter, main volume, spectrum and audio load, with a graph of the last minute when you click it.
- **Ventanas**: se mueven y se minimizan; el playlist, el piano roll y el mixer, además, cambian de tamaño y se maximizan al espacio de trabajo (botón del título o doble clic).
  > **Windows**: they move and minimize; the playlist, piano roll and mixer also resize and maximize to the workspace (title button or double-click).
- El proyecto **recuerda las ventanas abiertas**, con su sitio, su tamaño y su pestaña, y si estabas en modo canción: al abrirlo, o al recargar la página, todo vuelve donde estaba. En el móvil sale la de delante, y las demás esperan en una tira encima de las pestañas.
  > The project **remembers the open windows**, with their place, size and tab, and whether you were in song mode: when you open it, or reload the page, everything is back in place. On a phone the front one shows, and the others wait in a strip above the tabs.
- **Canales de vídeo**: «Añadir canal → Vídeo → Visualizador» crea un canal que no suena: cada nota es una acción (desde C5: onda, barras y círculo, que se quedan hasta la siguiente escena; destello, título del proyecto, fundido y sacudida, que duran lo que la nota). En el piano roll, las teclas y las notas dicen su acción. «Ver el vídeo» (en su ventana o su menú) abre el visor, que pinta con lo que suena y se puede maximizar o poner a pantalla completa (con su botón o con doble clic), para un proyector o una tele; varios canales de vídeo se pintan uno encima de otro, en el orden del rack.
  > **Video channels**: "Add channel → Video → Visualizer" creates a silent channel where each note is an action (from C5: wave, bars and ring, which stay until the next scene; flash, project title, fade and shake, which last as long as the note). In the piano roll, keys and notes show their action. "Show the video" (in its window or menu) opens the viewer, which draws along with the sound and can be maximized or shown full screen (with its button or a double click), for a projector or a TV; several video channels are layered in rack order.
- **Visualizador y rótulos**: el visualizador tiene seis escenas (onda, barras, círculo, espejo, estrellas y túnel). «Rótulos» pone en el vídeo los campos de la información del proyecto, cada uno con su nota; junto a una nota de desplazar, rebotar, acercar u ondular, se mueve mientras se ve.
  > **Visualizer and captions**: the visualizer has six scenes (wave, bars, ring, mirror, stars and tunnel). "Captions" puts the project info fields in the video, each with its own note; together with a scroll, bounce, zoom or ripple note, it moves while it shows.
- **Temas**: Ciruela, Imprenta y Petróleo, o los tuyos, con colores e imágenes. Mandos circulares, de arco o de barra.
  > **Themes**: Plum, Print and Petrol, or your own, with colors and images. Round, arc or bar knobs.
- **Pantallas táctiles**: desplazar con un dedo, zoom con dos, y en el móvil una cosa cada vez, con pestañas abajo. En una tableta apaisada hay ventanas, como en el ordenador, con los botones y los mandos del tamaño de un dedo.
  > **Touch screens**: scroll with one finger, zoom with two, and on phones one view at a time, with tabs at the bottom. On a tablet held sideways you get windows, as on a computer, with finger-sized buttons and knobs.
- **11 idiomas**: español, inglés, catalán, gallego, euskera, francés, italiano, portugués, chino, japonés y coreano.
  > **11 languages**: Spanish, English, Catalan, Galician, Basque, French, Italian, Portuguese, Chinese, Japanese and Korean.
- **Asistente de IA**: con el servidor MCP de mudio, un asistente puede componer en la canción abierta mientras la escuchas.
  > **AI assistant**: with mudio's MCP server, an assistant can compose in the open song while you listen.
- **Sin conexión e instalable**: tras abrirlo una vez, mudio funciona sin internet. En Chrome y Edge se puede instalar (Configuración › Acerca de) y abrir los `.mudio` y `.mid` con doble clic; en Safari, con «Añadir al Dock» o, en iPhone y iPad, «Añadir a pantalla de inicio». Cuando hay una versión nueva, avisa y cambias cuando quieras. En el móvil, la pantalla no se apaga mientras suena.
  > **Offline and installable**: after opening it once, mudio works without internet. In Chrome and Edge you can install it (Settings › About) and open `.mudio` and `.mid` files with a double click; in Safari, with "Add to Dock" or, on iPhone and iPad, "Add to Home Screen". When there is a new version it tells you, and you switch when you like. On phones, the screen stays on while it plays.
- **Sin ratón y con lector de pantalla**: las ventanas se abren con el foco dentro, los pasos y las pistas del mixer se recorren con las flechas, y el piano roll y el playlist dicen en voz alta dónde está el cursor y qué hay ahí.
  > **No mouse, and with a screen reader**: windows open with the focus inside, steps and mixer tracks are reached with the arrow keys, and the piano roll and playlist announce where the cursor is and what is there.

### Por dentro
> Under the hood

- Motor de audio propio en Rust, compilado a WebAssembly, en el hilo de audio del navegador (AudioWorklet). Sin librerías de audio de terceros.
  > Its own audio engine in Rust, compiled to WebAssembly, running on the browser's audio thread (AudioWorklet). No third-party audio libraries.
- Canales, mixer y efectos suenan en un solo nodo de audio: latencia baja, aunque la página esté ocupada.
  > Channels, mixer and effects all run in a single audio node: low latency, even when the page is busy.

## Atajos de teclado
> Keyboard shortcuts

| Para | Teclas |
|---|---|
| Reproducir o parar · pausar | `Espacio` · `Ctrl` + `Espacio` |
| Modo patrón o canción | `L` |
| Navegador · rack · piano roll · mixer · JAM | `Alt` + `F8` · `F6` · `F7` · `F9` · `F10` |
| Graph editor | `Ctrl` + `K` |
| Playlist · exportar | `F8` · `Ctrl` + `E` |
| Patrón anterior · siguiente · nuevo | `-` · `+` · `F4` |
| Deshacer · rehacer | `Ctrl` + `Z` · `Ctrl` + `Y` |
| Abrir · guardar · guardar como | `Ctrl` + `O` · `Ctrl` + `S` · `Ctrl` + `Mayús` + `S` |
| Grabar · metrónomo | `Alt` + `R` · `Ctrl` + `M` |
| Recuperar lo tocado sin grabar | `Alt` + `Mayús` + `R` |
| Ver todos los atajos | `?` |
| Ir a la ventana siguiente o al rack · menú de lo que tiene el foco | `Ctrl` + `F6` · `Mayús` + `F10` |
| En el rack: de paso en paso · de canal en canal | `←` `→` · `↑` `↓` |
| Tocar el canal elegido | `Z` … `M` y `Q` … `U`, como un teclado de piano |
| En la rejilla (piano roll y playlist): moverse · poner o elegir | `←` `↑` `→` `↓` · `Enter` |
| Mover lo elegido en el tiempo · alargarlo o acortarlo | `Shift` + `←` `→` · `Alt` + `←` `→` |

> | To | Keys |
> |---|---|
> | Play or stop · pause | `Space` · `Ctrl` + `Space` |
> | Pattern or song mode | `L` |
> | Browser · rack · piano roll · mixer · JAM | `Alt` + `F8` · `F6` · `F7` · `F9` · `F10` |
> | Graph editor | `Ctrl` + `K` |
> | Playlist · export | `F8` · `Ctrl` + `E` |
> | Previous · next · new pattern | `-` · `+` · `F4` |
> | Undo · redo | `Ctrl` + `Z` · `Ctrl` + `Y` |
> | Open · save · save as | `Ctrl` + `O` · `Ctrl` + `S` · `Ctrl` + `Shift` + `S` |
> | Record · metronome | `Alt` + `R` · `Ctrl` + `M` |
> | Recover what you played without recording | `Alt` + `Shift` + `R` |
> | See every shortcut | `?` |
> | Go to the next window or the rack · menu of the focused item | `Ctrl` + `F6` · `Shift` + `F10` |
> | In the rack: step by step · channel by channel | `←` `→` · `↑` `↓` |
> | Play the selected channel | `Z` … `M` and `Q` … `U`, laid out like a piano |
> | On the grid (piano roll and playlist): move around · add or select | `←` `↑` `→` `↓` · `Enter` |
> | Move the selection in time · lengthen or shorten it | `Shift` + `←` `→` · `Alt` + `←` `→` |

## Tocar y grabar con MIDI
> Playing and recording with MIDI

1. En **Configuración → Teclados y equipos MIDI**, pulsa «Conectar» (cable) o «Buscar…» (Bluetooth). El navegador pide permiso la primera vez, y solo deja usar MIDI en `https` o `localhost`.
   > In **Settings → MIDI keyboards and gear**, press "Connect" (USB) or "Search…" (Bluetooth). The browser asks for permission the first time, and only allows MIDI on `https` or `localhost`.
2. Elige un canal en el rack: es el que toca el teclado.
   > Pick a channel in the rack: that's what the keyboard plays.
3. Pulsa grabar y elige qué se graba: notas y mandos, solo notas o solo mandos. En modo canción, las notas van a un patrón nuevo, donde tocaste.
   > Press record and choose what to record: notes and knobs, notes only or knobs only. In song mode, notes go to a new pattern, where you played them.

| Para | Cómo |
|---|---|
| Reproducir o parar | `Espacio` |
| Reproducir o pausar | `Ctrl` + `Espacio` |
| Empezar o terminar de grabar | `Alt` + `R` |
| Metrónomo | `Ctrl` + `M` |
| Retocar los mandos grabados | «Ver los eventos grabados», en el panel de grabar, y dibujar encima |
| Enlazar un mando o un botón con uno del teclado | «Enlazar mandos», en Configuración: toca el de mudio y mueve o pulsa el otro |
| Tocar un sintetizador externo | Añadir canal → «Equipo MIDI», y elegir la salida, el canal y el programa |
| Ver un vídeo de la música | Añadir canal → «Visualizador», escribir sus acciones en el piano roll y «Ver el vídeo» |
| Que el equipo siga el tempo | «Mandar el tempo a los equipos», en Configuración |

> | To | How |
> |---|---|
> | Play or stop | `Space` |
> | Play or pause | `Ctrl` + `Space` |
> | Start or stop recording | `Alt` + `R` |
> | Metronome | `Ctrl` + `M` |
> | Edit recorded knob moves | "Show recorded events", in the record panel, and draw over them |
> | Link a knob or button to one on the keyboard | "Link knobs", in Settings: touch mudio's and move or press the other one |
> | Play an external synth | Add channel → "MIDI device", then pick the output, channel and program |
> | Watch the music as a video | Add channel → "Visualizer", write its actions in the piano roll and "Watch the video" |
> | Make the device follow the tempo | "Send the tempo to the devices", in Settings |

## Usar mudio con un asistente de IA (MCP)
> Using mudio with an AI assistant (MCP)

mudio trae un servidor [MCP](https://modelcontextprotocol.io) para que un asistente de IA use el proyecto abierto en el navegador: ver qué hay, añadir canales y presets, escribir notas, crear patrones, ordenar el playlist, cambiar tempo, swing y volumen, tocar y parar, deshacer y exportar. Lo oyes al momento, y Ctrl+Z deshace cada cambio.
> mudio ships an [MCP](https://modelcontextprotocol.io) server so an AI assistant can work on the project open in your browser: inspect it, add channels and presets, write notes, create patterns, arrange the playlist, change tempo, swing and volume, play and stop, undo and export. You hear it right away, and Ctrl+Z undoes each change.

1. Añade el servidor a tu asistente. Hace falta Node.js 22.18 o posterior; la orden es `node mcp/server.ts`, desde la carpeta de mudio. En los asistentes que se configuran con JSON:
   > Add the server to your assistant. It needs Node.js 22.18 or later; the command is `node mcp/server.ts`, from the mudio folder. For assistants configured with JSON:

   ```json
   {
     "mcpServers": {
       "mudio": { "command": "node", "args": ["/ruta/a/mudio/mcp/server.ts"] }
     }
   }
   ```
2. En mudio, en **Configuración › Asistente de IA (MCP)**, marca «Conectar con el servidor MCP de mudio». Cuando ponga «Conectado», pídele cosas, como «haz un bajo acid de cuatro compases en la menor».
   > In mudio, under **Settings › AI assistant (MCP)**, tick "Connect to the mudio MCP server". Once it says "Connected", ask away, for example "make a four-bar acid bassline in A minor".

El servidor solo escucha en tu equipo (`127.0.0.1`, puerto 7377; otro con `--port`, y el mismo en Configuración) y solo acepta páginas de `localhost`. Si abres mudio desde otra dirección, añádela con `--origin` o en `MUDIO_ORIGINS`. Con la opción apagada, mudio no se conecta a nada.
> The server only listens on your machine (`127.0.0.1`, port 7377; change it with `--port` and set the same one in Settings) and only accepts `localhost` pages. If you open mudio from another address, add it with `--origin` or in `MUDIO_ORIGINS`. With the option off, mudio connects to nothing.

## Archivos y versiones
> Files and versions

Proyectos (`.mudio`), entornos (`.mdenv`), temas (`.mdtheme`), presets (`.mdpreset`) y pistas de mixer (`.mdmixer`) son ZIP que empiezan por `manifest.json`, sin comprimir. Los antiguos `.wstudio`, `.wsenv` y `.wstheme` se abren igual.
> Projects (`.mudio`), environments (`.mdenv`), themes (`.mdtheme`), presets (`.mdpreset`) and mixer tracks (`.mdmixer`) are ZIP files starting with an uncompressed `manifest.json`. Older `.wstudio`, `.wsenv` and `.wstheme` files still open.

| Dato | Qué dice |
|---|---|
| `format` | Qué es: un proyecto, un entorno, un tema, un preset o pistas de mixer |
| `version` | Versión del formato con que se guardó |
| `compatible` | Versión más antigua del formato que puede leerlo |
| `app` | Versión de mudio que lo guardó |
| `compression` | Compresión elegida al guardar (Deflate, Zstandard o ninguna); no depende de la versión |
| `agreement` | Cuándo y en qué idioma se aceptaron las condiciones de uso. Los temas no lo llevan |
| `info` | En un proyecto: título, autor y género, si los tiene |

> | Field | Meaning |
> |---|---|
> | `format` | What it is: a project, an environment, a theme, a preset or mixer tracks |
> | `version` | Format version it was saved with |
> | `compatible` | Oldest format version that can read it |
> | `app` | mudio version that saved it |
> | `compression` | Compression chosen when saving (Deflate, Zstandard or none); independent of the version |
> | `agreement` | When and in which language the terms of use were accepted. Themes don't carry it |
> | `info` | In a project: title, artist and genre, if set |

- **Archivo antiguo:** se convierte al abrirlo, pasando por cada versión intermedia.
  > **Older file:** converted on open, step by step through every version in between.
- **Más nuevo, pero compatible:** se abre y avisa de que puede faltar algo.
  > **Newer but compatible:** opens, with a warning that something may be missing.
- **Más nuevo e incompatible:** no se abre, y pide actualizar mudio.
  > **Newer and incompatible:** doesn't open, and asks you to update mudio.

Cada pieza del ZIP lleva el identificador estándar de su compresión: se puede añadir otra sin cambiar la versión del formato.
> Each ZIP entry carries the standard id of its compression, so new ones can be added without changing the format version.

## Hacer un tema
> Making a theme

En Configuración, exporta el tema que más se parezca a lo que buscas. Es un ZIP: descomprímelo, edita `theme.json`, vuelve a comprimir los archivos (no la carpeta) e impórtalo. Uno con el mismo nombre sustituye al anterior.
> In Settings, export the theme closest to what you want. It's a ZIP: unzip it, edit `theme.json`, zip the files again (not the folder) and import it. A theme with the same name replaces the old one.

| Dato | Valores |
|---|---|
| `name` | El nombre que se verá en la lista |
| `scheme` | `dark` o `light` |
| `colors` | Los colores de la interfaz, siempre como `#rrggbb` |
| `channels`, `patterns` | Cinco colores para los canales y los patrones que no tengan uno propio |
| `steps` | Forma de los pasos: `pills`, `dots` o `bars` |
| `radius`, `controlRadius` | Esquinas de las ventanas y de los controles, de 0 a 32 píxeles |
| `font` | `outfit`, `archivo`, `barlow` o `system` |
| `images` | Imágenes, si las hay |

> | Field | Values |
> |---|---|
> | `name` | Name shown in the list |
> | `scheme` | `dark` or `light` |
> | `colors` | Interface colors, always as `#rrggbb` |
> | `channels`, `patterns` | Five colors for channels and patterns without their own |
> | `steps` | Step shape: `pills`, `dots` or `bars` |
> | `radius`, `controlRadius` | Corner radius of windows and controls, 0 to 32 pixels |
> | `font` | `outfit`, `archivo`, `barlow` or `system` |
> | `images` | Images, if any |

Las imágenes pueden ser PNG, JPEG, GIF o WebP, de hasta 10 MB, y van dentro del ZIP:
> Images can be PNG, JPEG, GIF or WebP, up to 10 MB, inside the ZIP:

```json
"images": {
  "background": { "file": "images/fondo.jpg", "fit": "cover" },
  "panel": { "file": "images/madera.png", "fit": "tile" }
}
```

- **Sitios:** `background` (fondo), `bar` (barra de arriba), `panel` (ventanas), `step` y `stepOn` (paso apagado y encendido) y `knob` (mandos circulares).
  > **Slots:** `background`, `bar` (top bar), `panel` (windows), `step` and `stepOn` (step off and on) and `knob` (round knobs).
- **Ajuste (`fit`):** `cover` llena el sitio, `tile` repite la imagen y `stretch` la estira.
  > **Fit:** `cover` fills the slot, `tile` repeats the image and `stretch` stretches it.

Un tema solo contiene datos: no puede ejecutar código ni conectarse a internet.
> A theme is only data: it can't run code or connect to the internet.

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

### Aplicación de escritorio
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
#### Plugins VST 3
> VST 3 plugins

Solo en Windows.
> Windows only.

- En la configuración, «Buscar plugins» mira en las carpetas donde los dejan los instaladores y en las que añadas. Cada uno se abre aparte: si alguno falla, se dice cuál y se sigue con los demás.
  > In the settings, "Find plugins" looks in the folders installers use and in any you add. Each one is opened on its own: if one fails, you are told which and the rest go on.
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

#### Los tres sistemas
> The three systems

- Probada en Windows, en Linux (Ubuntu 24.04), donde salen un `.deb`, un `.rpm` y un AppImage, y en macOS (26, con Apple Silicon), donde sale un `.dmg` que vale también para Intel, desde macOS 13.3. En Linux y macOS suena por la página. El AppImage tarda unos segundos más la primera vez.
  > Tested on Windows, on Linux (Ubuntu 24.04), where you get a `.deb`, an `.rpm` and an AppImage, and on macOS (26, on Apple Silicon), where you get a `.dmg` that works on Intel too, from macOS 13.3 on. On Linux and macOS, sound goes through the page. The AppImage takes a few seconds longer the first time.
- El `.dmg` no lleva la firma de una cuenta de desarrollador de Apple, así que la primera vez macOS no deja abrir mudio: se permite en Ajustes del Sistema › Privacidad y seguridad › «Abrir igualmente».
  > The `.dmg` is not signed with an Apple developer account, so the first time macOS will not open mudio: allow it in System Settings › Privacy & Security › "Open Anyway".
- Los equipos MIDI funcionan en los tres. En Windows los da la ventana; en macOS y Linux, mudio habla directamente con el sistema (CoreMIDI y ALSA), también con los que ponen otros programas y, en macOS, con los de Bluetooth que tenga emparejados.
  > MIDI gear works on all three. On Windows the window provides it; on macOS and Linux, mudio talks straight to the system (CoreMIDI and ALSA), including the ports other programs open and, on macOS, the Bluetooth gear it has paired.
- En `Actions` › `desktop` se hacen los instaladores en GitHub, a mano: los de los tres sistemas o los de uno.
  > `Actions` › `desktop` builds the installers on GitHub, run by hand: for all three systems or just one.
- `pnpm test:desktop` la compila y la prueba de verdad (solo en Windows): abrir un proyecto, tocarlo, guardarlo y cerrarla.
  > `pnpm test:desktop` builds it and tests the real thing (Windows only): opening a project, playing it, saving it and closing the app.

### Aplicación de Android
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

## Tests
> Tests

```sh
pnpm exec playwright install chromium firefox   # solo la primera vez / first time only
pnpm test
```

- Para probar el MIDI no hace falta ningún equipo: `tests/midi/fake-midi.ts` simula uno, por cable y por Bluetooth.
  > Testing MIDI needs no hardware: `tests/midi/fake-midi.ts` simulates a USB and Bluetooth device.
- Las pruebas que tocan en tiempo real (grabar y los equipos MIDI) van solas y al final: con la máquina cargada, el audio se queda atrás.
  > Tests that play in real time (recording and MIDI gear) run alone and last: on a busy machine, audio falls behind.
- `pnpm test:safari` pasa las del navegador en el motor de Safari, que es también el de la aplicación en macOS y Linux. Hace falta uno de esos dos sistemas (en Windows ese motor no tiene sonido) y `pnpm exec playwright install webkit`.
  > `pnpm test:safari` runs the browser tests on Safari's engine, which the macOS and Linux apps use too. It needs one of those two systems (on Windows that engine has no sound) and `pnpm exec playwright install webkit`.
- `/bench.html` es una página de desarrollo que compara motores de audio; `pnpm bench` hace las mismas medidas desde la consola.
  > `/bench.html` is a development page that compares audio engines; `pnpm bench` runs the same measurements from the command line.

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
