import { defineConfig } from '@playwright/test';

/** La aplicación de escritorio de verdad, ya compilada. Solo en Windows, donde su página se puede llevar desde fuera. */
export default defineConfig({
  testDir: 'tests/desktop',
  workers: 1,
  reporter: 'list',
  timeout: 60_000,
  use: { actionTimeout: 5_000 },
});
