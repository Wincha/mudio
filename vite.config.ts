import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Aislamiento de origen: habilita SharedArrayBuffer y relojes de más precisión.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  define: { __VERSION__: JSON.stringify(version) },
  server: { headers },
  preview: { headers },
  worker: { format: 'es' },
  build: { target: 'es2023', rollupOptions: { input: ['index.html', 'bench.html'] } },
  // Uno por núcleo se estorban: tarda más, y las pruebas pesadas se pasan de tiempo.
  test: { include: ['tests/unit/**/*.test.ts'], maxWorkers: 8 },
});
