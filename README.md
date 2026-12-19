# mudio

**Un estudio de música en el navegador, sin instalar nada.**

mudio (**mu**sic + stu**dio**) es un programa para crear música: cargas tus sonidos, programas ritmos por pasos, escribes melodías en el piano roll y ordenas los patrones en una línea de tiempo hasta tener la canción entera. Los proyectos se guardan en tu ordenador, en un archivo, y nada de lo que haces se sube a ningún servidor.

Está pensado para responder como un programa de escritorio: el sonido lo genera un motor propio escrito en Rust y compilado a WebAssembly, que funciona en el hilo de audio del navegador, separado de la interfaz. Así la latencia es baja y el sonido no depende de lo ocupada que esté la página.

> En desarrollo. Ya se pueden componer y guardar canciones con samples; todavía no hay mixer, efectos, sintetizadores ni exportación a audio.

## Qué hace ya
- **Rack de canales** con sampler (wav, ogg, mp3 y flac), pasos, volumen, panorama, tono y envolvente.
- **Patrones** de hasta 512 pasos, **piano roll**, **graph editor** y **playlist** con modo canción.
- **Medidor de nivel** y limitador en la salida general.
- **Proyectos** en un archivo, con deshacer y rehacer. Lo último que haces se guarda solo en el navegador.
- **Entorno** aparte, con la configuración y las carpetas de sonidos. Si a un proyecto le falta un sample, se abre igual y pregunta dónde buscarlo.
- **11 idiomas**: español, inglés, catalán, gallego, euskera, francés, italiano, portugués, chino, japonés y coreano.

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
