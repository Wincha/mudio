import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [
    { name: 'exactitud', testMatch: '*.test.ts', workers: 4 },
    // Las medidas en tiempo real van solas: otra carga en la máquina las falsearía.
    // Salida nula: el audio de WSL acumula hasta 1 s de retraso. La latencia real se mide en el navegador del usuario.
    {
      name: 'banco', testMatch: '*.bench.ts', workers: 1, fullyParallel: false,
      use: { launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output'] } },
    },
  ],
  webServer: { command: 'pnpm exec vite preview --port 4173 --strictPort', port: 4173, reuseExistingServer: false },
});
