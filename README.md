# mudio

**Un estudio de música en el navegador, sin instalar nada.**

mudio (**mu**sic + stu**dio**) es un programa para crear música: cargas tus sonidos, programas ritmos por pasos, escribes melodías en el piano roll y ordenas los patrones en una línea de tiempo hasta tener la canción entera. Los proyectos se guardan en tu ordenador, en un archivo, y nada de lo que haces se sube a ningún servidor.

Está pensado para responder como un programa de escritorio: el sonido lo genera un motor propio escrito en Rust y compilado a WebAssembly, que funciona en el hilo de audio del navegador, separado de la interfaz. Así la latencia es baja y el sonido no depende de lo ocupada que esté la página.

> En desarrollo. Ya se pueden componer y guardar canciones con samples; todavía no hay mixer, efectos, sintetizadores ni exportación a audio.

## Qué hace ya
- **Rack de canales** con sampler (wav, ogg, mp3 y flac), pasos, volumen, panorama, tono y envolvente.
- **Patrones** de hasta 512 pasos, **piano roll**, **graph editor** y **playlist** con modo canción.
- **Medidor de nivel** y limitador en la salida general.
- **Proyectos** en un solo archivo `.wstudio`, con deshacer y rehacer. Es un ZIP normal, con la canción y sus sonidos dentro, comprimido con Deflate, Zstandard o nada, a elegir. Lo último que haces se guarda solo en el navegador.
- **Entorno** aparte, con la configuración y las carpetas de sonidos. Si a un proyecto le falta un sample, se abre igual y pregunta dónde buscarlo.
- **11 idiomas**: español, inglés, catalán, gallego, euskera, francés, italiano, portugués, chino, japonés y coreano.

## Archivos y versiones
Los proyectos (`.wstudio`) y los entornos (`.wsenv`) son ZIP que empiezan por `manifest.json`, siempre sin comprimir:

| Dato | Qué dice |
|---|---|
| `format` | Si es un proyecto o un entorno |
| `version` | Versión del formato con que se guardó |
| `compatible` | Versión más antigua del formato que puede leerlo |
| `app` | Versión de mudio que lo guardó |
| `compression` | Compresión elegida al guardar; no depende de la versión |
| `agreement` | Cuándo y en qué idioma se aceptaron las condiciones de uso |

- **Archivo antiguo:** se convierte al abrirlo, pasando por cada versión intermedia.
- **Archivo más nuevo, pero compatible:** se abre y avisa de que puede faltar algo.
- **Archivo más nuevo e incompatible:** no se abre, y pide actualizar mudio.

Cada pieza del ZIP lleva además el identificador estándar de su compresión, que es el que se usa al leerla. Por eso se puede añadir otra sin cambiar la versión del formato.

## Navegadores
Funciona en Chrome, Edge y Firefox. Guardar encima del mismo archivo y recordar las carpetas de sonidos solo es posible en Chrome y Edge; en Firefox, cada guardado es una descarga y las carpetas se vuelven a elegir al recargar.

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

`/bench.html` es una página de desarrollo: compara los motores de audio y ofrece sus piezas a los tests. `pnpm bench` hace las mismas medidas desde la consola.

## Tu música es tuya
La licencia de mudio cubre el programa, no lo que creas con él. Puedes publicar y vender tus canciones sin pagar ni citar a nadie.

Los sonidos incluidos (Kick, Clap, Hat y Snare) se pueden usar libremente en cualquier obra, también comercial, sin condiciones. Los que cargues tú conservan su propia licencia: comprueba que puedes usarlos.

## Licencia
Copyright © 2026 Dj'Wincha y quienes contribuyan a mudio.

mudio es software libre, con licencia [GNU AGPL, versión 3](LICENSE) (`AGPL-3.0-only`). Puedes usarlo, modificarlo y distribuirlo, también con fines comerciales. Si lo distribuyes, o publicas una versión modificada, aunque sea como página web, tienes que ofrecer su código con esta misma licencia.

## Sin garantía ni responsabilidad
mudio se ofrece **tal cual, sin garantía de ningún tipo**. En la medida en que lo permita la ley, sus autores y quienes contribuyan **no se hacen responsables de ningún daño** derivado de usarlo o de no poder usarlo, como la pérdida de proyectos o de datos, daños en equipos o en la audición, pérdidas económicas o reclamaciones por los sonidos que use cada persona. Lo usas bajo tu responsabilidad: guarda copias de tus proyectos y cuida el volumen. Los términos completos están en los apartados 15, 16 y 17 de la [licencia](LICENSE).

La primera vez, la aplicación pide aceptar estas condiciones. La fecha y la versión aceptadas se guardan en el navegador y en los proyectos y entornos que guardes; no se envían a ningún servidor.
