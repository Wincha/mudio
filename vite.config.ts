import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Aislamiento de origen: habilita SharedArrayBuffer y relojes de más precisión. Va en todo lo que se contesta, también en los
 * «no ha cambiado», que con la opción `headers` no lo llevan: ahí lo mira Safari antes de crear un trabajador.
 */
const isolate = ({ middlewares }: ViteDevServer | PreviewServer): void => {
  middlewares.use((_, response, next) => {
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    next();
  });
};

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

/** Le dice al service worker qué archivos tiene esta versión. El banco no es de la aplicación, las fuentes ya van en woff2 y las voces grabadas se guardan aparte, al usarlas. */
const offline: Plugin = {
  name: 'offline',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const files = ['/', ...readdirSync('public').map((f) => `/${f}`), ...Object.keys(bundle)
      .filter((f) => !/^(sw\.js|.*\.html|.*\.woff|.*\.mdvoice|assets\/bench-.*)$/.test(f)).map((f) => `/${f}`)].sort();
    const page = bundle['index.html'];
    const hash = createHash('sha256').update(files.join()).update(page?.type === 'asset' ? page.source : '').digest('hex').slice(0, 12);
    const worker = bundle['sw.js'];
    if (worker?.type !== 'chunk') throw new Error('Falta el service worker');
    worker.code = worker.code.replace('__FILES__', JSON.stringify({ version: hash, files }));
  },
};

export default defineConfig({
  plugins: [offline, { name: 'isolation', configureServer: isolate, configurePreviewServer: isolate }],
  define: { __VERSION__: JSON.stringify(version) },
  // Lo que escribe cargo al compilar: miles de archivos que no son de la página.
  server: { watch: { ignored: ['**/target/**'] } },
  worker: { format: 'es' },
  build: {
    target: 'es2023',
    rollupOptions: {
      input: { index: 'index.html', bench: 'bench.html', sw: 'src/service-worker.ts' },
      // El service worker manda sobre la carpeta en la que está, y siempre se llama igual.
      output: { entryFileNames: ({ name }) => (name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
  },
  // Uno por núcleo se estorban: tarda más, y las pruebas pesadas se pasan de tiempo.
  test: { include: ['tests/unit/**/*.test.ts'], maxWorkers: 8 },
});
