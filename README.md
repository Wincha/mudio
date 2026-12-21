# mudio: DAW online y de código abierto para crear música en el navegador

**Un estudio de música digital en una página web: gratis, sin cuenta y sin instalar nada.**

mudio (**mu**sic + stu**dio**) es un **DAW** (*digital audio workstation*, estación de trabajo de audio digital) para **hacer beats, ritmos y canciones** desde el ordenador, la tablet o el móvil. Reúne un **secuenciador por pasos**, un **sampler**, un **piano roll** y una **playlist** para montar la canción: cargas tus sonidos, programas ritmos, escribes melodías o las grabas tocando un **teclado MIDI**, y ordenas los patrones en una línea de tiempo hasta tener el tema entero. Los proyectos se guardan en tu ordenador, en un archivo, y nada de lo que haces se sube a ningún servidor.

Está pensado para responder como un programa de escritorio: el sonido lo genera un motor propio escrito en Rust y compilado a WebAssembly, que funciona en el hilo de audio del navegador, separado de la interfaz. Todo suena dentro de un solo nodo de audio: los canales, el mixer y los efectos. Así la latencia es baja y el sonido no depende de lo ocupada que esté la página.

> **In English:** mudio is a free, open-source **online DAW** (digital audio workstation) and **beat maker** that runs in your browser: step sequencer, sampler, synths, piano roll, playlist, MIDI keyboards (USB and Bluetooth), live recording and automation, with a low-latency audio engine written in Rust and WebAssembly (Web Audio API, AudioWorklet). No account, no install. The interface is available in 11 languages.

> En desarrollo. Ya se pueden componer, tocar y grabar con un teclado MIDI, guardar y exportar canciones con samples, sintetizadores y efectos.

## Qué hace ya
- **Rack de canales** con sampler (wav, ogg, mp3 y flac), pasos, volumen, balance y tono. Cada sonido tiene un filtro con resonancia, y una envolvente y un LFO, que puede seguir el compás, para el volumen, el balance, el tono, el corte y la resonancia. Las envolventes tienen tensión, para curvar el ataque, la caída y el final, y sus tiempos pueden ir en segundos o al compás, siguiendo el tempo. Un bucle, hacia delante o de ida y vuelta y con fundido, alarga el sonido mientras dura la nota; si el wav trae sus puntos de bucle, quedan puestos. El **antichasquido** elige cómo se suavizan la entrada y la salida de cada nota: solo el final (el golpe queda intacto), un golpe apenas suavizado, o rampas de 20, 100 o 200 ms para pads y fundidos cruzados, y si el final sigue sonando un poco más allá del fin del fragmento mientras se apaga. La **zona de teclas**, que se elige arrastrando en la regla del teclado del canal, limita las notas en las que suena: con dos canales se reparte el teclado, un bajo abajo y un piano arriba. El **tono general**, junto al swing del rack, sube o baja en centésimas todos los canales que lo siguen; cada canal puede dejar de seguirlo, como una batería que no se quiere transportar. Con los grupos de corte, un canal calla a otros, como el charles cerrado al abierto, y cada canal puede limitar sus voces. El **swing** del rack retrasa el segundo paso de cada pareja; cada canal elige cuánto le llega, puede retrasar todas sus notas hasta un paso y ponerles una duración máxima. Cada canal tiene además un **arpegiador** (sube, baja, sube y baja o al azar, con su tiempo, su duración, hasta cuatro octavas y repeticiones), un **eco de notas** (hasta diez, con su caída, balance, tono y tiempo, y en ping-pong) y un seguimiento que mueve el balance según la velocidad o la altura de cada nota. Todo esto vale para lo que suena del patrón o de la canción, para lo exportado y para los equipos MIDI; lo que se toca en vivo con el teclado suena tal cual. Con el botón derecho en el nombre de un canal se carga, inserta, clona o borra, se cambia su instrumento por otro sin perder las notas, se lleva a una pista libre del mixer, se rellenan, rotan, copian y pegan sus pasos, y lo que tocan el arpegio y el eco se escribe en las notas. El **relleno avanzado** pone los pasos de una secuencia que se repite: uno de cada tantos, los golpes repartidos lo más igual posible (ritmos euclídeos), al azar con semilla o a mano, y desplazada; se oye mientras se ajusta.
- **3 Osc**: sintetizador de tres osciladores (seno, triángulo, sierra, pulso y ruido) con unísono de hasta 8 voces, filtro con resonancia, dos envolventes, LFO, modo de una nota con deslizamiento y 24 presets, con bajos al estilo de la 303. Las ondas se calculan una vez, sin aliasing audible.
- **Wave Synth**: sintetizador de tablas de ondas con dos osciladores de hasta 16 voces, 14 tablas y varias formas de deformarlas, subgrave, ruido, dos filtros, tres envolventes, cuatro LFO que se dibujan y siguen el compás, y cuatro macros. Para modular, se arrastra una fuente a un mando, también con el dedo, o se usa la matriz de 16 filas. Las tablas también se dibujan a mano o se sacan de un audio, y van dentro del proyecto y del preset. Trae 29 presets.
- **Kick Synth**: sintetizador de bombos con barrido de tono, que puede aguantar arriba antes de caer, clic, ruido, cola con una voz propia que entra después de la pegada, y dos etapas de saturación a cuatro veces la frecuencia de muestreo, tono propio para la cola y recorte final. Trae 48 presets: house, techno, makina, hardcore, uptempo, hardstyle, jumpstyle, drum & bass y cajas de ritmos (808, 909, 707, 606 y CR-78).
- **Efectos del sample**: **pogo** (dobla el tono al principio o al final), al revés, normalizar, recortar, fundidos, ganancia con saturación, graves y agudos, filtro, modulación en anillo, reverb y retardo estéreo. Se calculan una vez, fuera del hilo de audio, y al tocar no gastan.
- **Navegador de archivos**: tus carpetas de sonidos y de canciones en un panel. Pulsa un sonido para escucharlo, arrástralo a un canal para cambiar su sample o a otro sitio para añadir un canal. Arriba están los botones de nuevo, abrir, guardar y exportar. Entre las canciones vienen seis de fábrica, para oír lo que hace mudio nada más abrirlo: clásicos arreglados como electrónica (la Oda a la alegría en house, Para Elisa en hardcore, En la gruta del rey de la montaña en makina, el Canon de Pachelbel en trance y la Tocata en re menor de Bach en hardstyle) y un acid techno propio.
- **Patrones** de hasta 512 pasos, que duran hasta el compás de lo último que tienen o lo que se les fije (también 3, 5, 6 o 7 tiempos), **piano roll**, **graph editor** y **playlist** con modo canción. El piano roll enseña detrás las notas de los otros canales (se puede quitar) y tiene herramientas para lo elegido o todo: cuantizar (Ctrl+Q), legato (Ctrl+L), unir las notas seguidas (Ctrl+G), quitar solapes, duplicar detrás (Ctrl+B), flam, trocear a la rejilla, arpegiar a la rejilla, voltear en el tiempo o en altura, rasgueo hacia arriba o hacia abajo y diez acordes. En el playlist, además de dibujar (P), un clip se silencia (T) o se corta en dos (C), y cada pista lleva el nombre y el color que le pongas con el botón derecho. Los dos siguen la reproducción cuando se sale de lo que se ve; se puede quitar. Pulsando en su regla se elige dónde empieza a sonar: la canción en el playlist, el patrón en el piano roll.
- **Generador de melodías** en el piano roll: notas al azar en una de 17 escalas y modos, con su octava y rango, rejilla (también tresillos), cantidad de notas, duración y variación, salto máximo, contorno (sube, baja, arco o valle), acordes de la escala, notas iguales pegadas, tónica al empezar y al acabar, motivo que se repite, acentos y semilla. Otra sección cambia al azar la velocidad, el balance y el afinado, también de notas que ya había. Se oye mientras se ajusta, y aceptar es un solo paso de deshacer.
- **Mixer** de 125 pistas y Master, con volumen, balance, separación estéreo, fase, solo y nivel en cada una, y limitador en la salida general. Una pista se puede enviar a varias, cada una con su nivel: para agrupar una batería o compartir una reverb. Una pista, o el mixer entero, se exporta a un archivo y se importa en otra canción, también soltándolo: una pista va a la tira donde caiga.
- **Efectos de pista** en tiempo real, hasta 10 por pista y también en Master: **reverb** (que puede volver a contratiempo y cortarse tras cada golpe), **distorsión** de cuatro formas, **delay** al ritmo de la canción y **ecualizador** de tres bandas. Los que no suenan no gastan.
- **Presets** en el título de cada sintetizador y de cada efecto, ordenados por categorías. Los que guardes tú quedan en tu entorno y sirven en todos tus proyectos. Cualquiera se exporta a un archivo `.mdpreset`, también el de un canal de sample, que lleva su sonido dentro. Se abre desde cualquier canal o ranura, que pasa a ser el instrumento o el efecto del preset; también se puede soltar en el rack o abrir desde el navegador de archivos.
- **Consola** arriba, con reproducir y pausar, parar y volver al principio (en pantallas estrechas, reproducir para), el tiempo de la canción, que ha pasado o que queda, el nivel de la salida general con su pico, y en pantallas anchas el volumen general, un visualizador de espectro o de onda y la carga del audio. El reloj y el visualizador cambian de modo al pulsarlos o en la configuración. Sus botones abren o cierran el navegador (Alt+F8), el playlist, el rack (F6), el piano roll (F7) y el mixer (F9).
- **Proyectos** en un solo archivo `.mudio`, con deshacer y rehacer. Con el botón derecho en cualquiera de los dos (o manteniéndolo pulsado) sale la lista de pasos, con lo que cambió en cada uno y su hora, para volver a cualquiera. Los últimos que abres o guardas salen en «Recientes», en la cabecera del navegador de archivos, y ahí mismo, en «Información del proyecto…», le pones título, autor, género, comentarios y un enlace, todo opcional. El navegador enseña el género de cada canción de tus carpetas, y el título y el autor al pasar por encima. Es un ZIP normal, con la canción y sus sonidos dentro, comprimido con Deflate, Zstandard o nada, a elegir. Lo último que haces se guarda solo en el navegador. El proyecto recuerda también dónde dejaste el rack y cada ventana.
- **Exportar a audio**: la canción o un patrón, en WAV de 16, 24 o 32 bits o en FLAC de 16 o 24, que suena igual y ocupa menos. El archivo lleva dentro el título, el autor, el género y los comentarios del proyecto, si los tiene, para que los vean los reproductores. Se calcula con el mismo motor con el que suena, más deprisa que en tiempo real, y puede dejar acabar los sonidos, cortarlos o unir el final con el principio para hacer bucles.
- **Teclados MIDI** por cable y por Bluetooth: tocan el canal elegido, con su fuerza, el pedal de sostenido y la rueda de tono. Se enchufan y desenchufan en marcha, y uno de Bluetooth que se corta se vuelve a conectar solo.
- **Grabar lo que tocas**, con el teclado MIDI, el del ordenador o el de la pantalla, mientras suena un patrón o la canción entera. Hay metrónomo, cuenta atrás, ajuste a la rejilla y vueltas de hasta 16 compases. En el piano roll se elige qué suena de fondo: el metrónomo, el patrón o los dos. Lo grabado se deshace de una vez.
- **Grabar los mandos**: lo que gires mientras grabas (volumen, balance, tono, silencio, el filtro y los LFO de un sample, los ajustes de los sintetizadores, el swing, el retraso, el arpegiador y el eco de cada canal, el mezclador y sus efectos, y el volumen general y el swing de la canción) queda como eventos del patrón o de la canción. Al sonar, los mandos se mueven solos, y también en el archivo exportado. Cada uno se puede retocar o crear dibujándolo en la ventana de eventos.
- **Enlazar mandos**: se toca uno de mudio, se mueve uno del teclado MIDI y quedan unidos. Los enlaces van con el proyecto, y lo que se mueva así también se graba.
- **Tocar equipos externos**: un canal puede llevar un sintetizador o una caja de ritmos de verdad, con sus pasos, su piano roll y sus mandos. Si se elige, mudio también les manda el tempo, para que vayan a la vez. Lo que suena en el equipo no sale al exportar.
- **Temas**: tres incluidos (Ciruela, Imprenta y Petróleo) y los que importes, con sus colores e imágenes. Los mandos también se eligen: circulares, de arco o de barra. Un tema se importa también soltando su archivo en la página.
- **Pantallas táctiles**: un dedo desplaza el piano roll y el playlist sin tocar lo que hay, barras de desplazamiento anchas, tirador para estirar notas y clips, barra de duración y zoom con dos dedos. En móviles y tablets en vertical se ve una cosa cada vez, con pestañas abajo: archivos, rack, notas, playlist, mixer y ajustes.
- **Entorno** aparte, con la configuración, los temas y las carpetas de sonidos y canciones. También se elige ahí la tarjeta de sonido, la frecuencia de muestreo y el búfer. Su archivo se carga también soltándolo en la página. Si a un proyecto le falta un sample, se abre igual y pregunta dónde buscarlo.
- **Asistente de IA**: con el servidor MCP que trae mudio, un asistente de IA puede componer en la canción abierta mientras la escuchas (ver abajo).
- **11 idiomas**: español, inglés, catalán, gallego, euskera, francés, italiano, portugués, chino, japonés y coreano.

## Tocar y grabar con MIDI
1. En **Configuración → Teclados y equipos MIDI**, pulsa «Conectar» para los de cable o «Buscar…» para los de Bluetooth. El navegador pide permiso la primera vez, y solo deja usar MIDI si la dirección empieza por `https` o es `localhost`.
2. Elige un canal en el rack: es el que toca el teclado.
3. Pulsa el botón de grabar y elige **qué se graba**: notas y mandos, solo notas o solo mandos. En modo patrón se graba en el patrón; en modo canción, las notas van a un patrón nuevo, colocado donde tocaste, y los mandos a la canción.

| Para | Cómo |
|---|---|
| Reproducir o parar | `Espacio` |
| Reproducir o pausar | `Ctrl` + `Espacio` |
| Empezar o terminar de grabar | `Alt` + `R` |
| Metrónomo | `Ctrl` + `M` |
| Retocar los mandos grabados | «Ver los eventos grabados», en el panel de grabar, y dibujar encima |
| Mover un mando de mudio con uno del teclado | «Enlazar mandos», en Configuración: toca el de mudio y mueve el otro |
| Tocar un sintetizador externo | Añadir canal → «Equipo MIDI», y elegir la salida, el canal y el programa |
| Que el equipo siga el tempo | «Mandar el tempo a los equipos», en Configuración |

Por ahora el tempo no se graba como evento.

## Usar mudio con un asistente de IA (MCP)
mudio trae un servidor [MCP](https://modelcontextprotocol.io) para que un asistente de IA que lo admita use el proyecto abierto en el navegador. Puede ver qué hay, añadir canales de sample o de sintetizador con sus presets, escribir notas, crear patrones, ordenar el playlist, cambiar el tempo, el swing, el volumen y la información de la canción, poner el arpegiador y el eco de un canal, tocar y parar, deshacer y abrir la exportación. Lo oyes al momento, y cada cambio es un paso que Ctrl+Z deshace.

1. Añade el servidor a tu asistente. Hace falta Node.js 22.18 o posterior, y la orden es `node mcp/server.ts`, desde la carpeta de mudio. En los asistentes que se configuran con JSON:

   ```json
   {
     "mcpServers": {
       "mudio": { "command": "node", "args": ["/ruta/a/mudio/mcp/server.ts"] }
     }
   }
   ```
2. En mudio, en **Configuración › Asistente de IA (MCP)**, marca «Conectar con el servidor MCP de mudio». Cuando ponga «Conectado», pídele cosas al asistente, como «haz un bajo acid de cuatro compases en la menor».

El servidor solo escucha en tu equipo (`127.0.0.1`, puerto 7377; otro con `--port`, y el mismo en Configuración) y solo acepta las páginas de `localhost`. Si abres mudio desde otra dirección, añádela con `--origin` o en la variable `MUDIO_ORIGINS`. Con la opción apagada, mudio no se conecta a nada.

## Archivos y versiones
Los proyectos (`.mudio`), los entornos (`.mdenv`), los temas (`.mdtheme`), los presets (`.mdpreset`) y las pistas de mixer (`.mdmixer`) son ZIP que empiezan por `manifest.json`, siempre sin comprimir. Los guardados antes con `.wstudio`, `.wsenv` y `.wstheme` se abren igual.

| Dato | Qué dice |
|---|---|
| `format` | Qué es: un proyecto, un entorno, un tema, un preset o pistas de mixer |
| `version` | Versión del formato con que se guardó |
| `compatible` | Versión más antigua del formato que puede leerlo |
| `app` | Versión de mudio que lo guardó |
| `compression` | Compresión elegida al guardar; no depende de la versión |
| `agreement` | Cuándo y en qué idioma se aceptaron las condiciones de uso. Los temas no lo llevan |

- **Archivo antiguo:** se convierte al abrirlo, pasando por cada versión intermedia.
- **Archivo más nuevo, pero compatible:** se abre y avisa de que puede faltar algo.
- **Archivo más nuevo e incompatible:** no se abre, y pide actualizar mudio.

Cada pieza del ZIP lleva además el identificador estándar de su compresión, que es el que se usa al leerla. Por eso se puede añadir otra sin cambiar la versión del formato.

## Hacer un tema
En Configuración, exporta el tema que más se parezca a lo que buscas. Es un ZIP: descomprímelo, edita `theme.json`, vuelve a comprimir los archivos (no la carpeta que los contiene) e impórtalo. Si importas otro con el mismo nombre, lo sustituye.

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

Las imágenes pueden ser PNG, JPEG, GIF o WebP, de hasta 10 MB, y van dentro del ZIP:

```json
"images": {
  "background": { "file": "images/fondo.jpg", "fit": "cover" },
  "panel": { "file": "images/madera.png", "fit": "tile" }
}
```

- **Sitios:** `background` (fondo), `bar` (barra de arriba), `panel` (ventanas), `step` y `stepOn` (paso apagado y encendido) y `knob` (mandos circulares).
- **Ajuste (`fit`):** `cover` llena el sitio, `tile` la repite y `stretch` la estira.

Un tema solo contiene datos: no puede ejecutar código ni conectarse a internet.

## Navegadores
Funciona en Chrome, Edge y Firefox. Guardar encima del mismo archivo, recordar las carpetas y los proyectos recientes solo es posible en Chrome y Edge; en Firefox, cada guardado es una descarga y las carpetas se vuelven a elegir al recargar. Elegir la tarjeta de sonido también depende del navegador: donde no se puede, suena por la del sistema.

Los equipos MIDI por cable funcionan en Chrome, Edge y Firefox. Por Bluetooth, en Chrome y Edge, en PC y en Android. En iPhone y iPad ningún navegador deja usar MIDI.

## Ponerlo en marcha
Hacen falta [Node.js](https://nodejs.org), [pnpm](https://pnpm.io) y [Rust](https://rustup.rs).

```sh
pnpm install
pnpm dev     # http://localhost:5173
```

## Tests
```sh
pnpm exec playwright install chromium firefox   # solo la primera vez
pnpm test
```

Para probar el MIDI no hace falta ningún equipo: `tests/midi/fake-midi.ts` simula uno, por cable y por Bluetooth, que toca y apunta lo que recibe.

`/bench.html` es una página de desarrollo: compara los motores de audio y ofrece sus piezas a los tests. `pnpm bench` hace las mismas medidas desde la consola.

## Tu música es tuya
La licencia de mudio cubre el programa, no lo que creas con él. Puedes publicar y vender tus canciones sin pagar ni citar a nadie.

Los sonidos incluidos (Kick, Clap, Hat y Snare) se pueden usar libremente en cualquier obra, también comercial, sin condiciones. Las canciones de fábrica son obras de dominio público (Beethoven, Grieg, Pachelbel y Bach) arregladas para mudio, más una original; puedes usarlas como punto de partida para lo tuyo. Los sonidos que cargues tú conservan su propia licencia: comprueba que puedes usarlos.

## Licencia
Copyright © 2026 Dj'Wincha y quienes contribuyan a mudio.

mudio es software libre, con licencia [GNU AGPL, versión 3](LICENSE) (`AGPL-3.0-only`). Puedes usarlo, modificarlo y distribuirlo, también con fines comerciales. Si lo distribuyes, o publicas una versión modificada, aunque sea como página web, tienes que ofrecer su código con esta misma licencia.

Las letras incluidas, Outfit, Archivo y Barlow, tienen licencia [SIL Open Font License 1.1](https://openfontlicense.org).

## Sin garantía ni responsabilidad
mudio se ofrece **tal cual, sin garantía de ningún tipo**. En la medida en que lo permita la ley, sus autores y quienes contribuyan **no se hacen responsables de ningún daño** derivado de usarlo o de no poder usarlo, como la pérdida de proyectos o de datos, daños en equipos o en la audición, pérdidas económicas o reclamaciones por los sonidos que use cada persona. Lo usas bajo tu responsabilidad: guarda copias de tus proyectos y cuida el volumen. Los términos completos están en los apartados 15, 16 y 17 de la [licencia](LICENSE).

La primera vez, la aplicación pide aceptar estas condiciones. La fecha y la versión aceptadas se guardan en el navegador y en los proyectos y entornos que guardes; no se envían a ningún servidor.
