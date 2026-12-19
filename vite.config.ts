import { defineConfig } from 'vitest/config';

// Aislamiento de origen: habilita SharedArrayBuffer y relojes de más precisión.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  server: { headers },
  preview: { headers },
  worker: { format: 'es' },
  build: { target: 'es2023', rollupOptions: { input: ['index.html', 'bench.html'] } },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
