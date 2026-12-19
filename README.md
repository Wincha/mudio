# mudio

**mudio** = **mu**sic + stu**dio**. Un estudio de música que funciona en el navegador.

El audio se calcula en Rust, compilado a WebAssembly, dentro de un AudioWorklet: lo que suena no depende de lo ocupada que esté la página. La interfaz es TypeScript, sin framework.

## Qué hace ya
- **Rack de canales** con sampler (wav, ogg, mp3 y flac), pasos, volumen, panorama, tono y envolvente.
- **Patrones** de hasta 512 pasos, **piano roll**, **graph editor** y **playlist** con modo canción.
- **Medidor de nivel** y limitador en la salida general.
- **Proyectos** en un archivo, con deshacer y rehacer. Lo último que haces se guarda solo en el navegador.
- **Entorno** aparte, con la configuración y las carpetas de sonidos. Si a un proyecto le falta un sample, se abre igual y pregunta dónde buscarlo.
- **11 idiomas**: español, inglés, catalán, gallego, euskera, francés, italiano, portugués, chino, japonés y coreano.

Está en desarrollo: todavía no hay mixer, efectos ni sintetizadores.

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
