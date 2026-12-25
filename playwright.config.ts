import { defineConfig } from '@playwright/test';

/**
 * Lo que se toca en tiempo real y se mide al paso. Con la máquina cargada, el audio se queda atrás y las notas caen
 * antes en la canción (como las oiría quien toca), así que va solo, después de lo demás.
 */
const LIVE = ['recording.test.ts', 'device.test.ts', 'audio-record.test.ts', 'karaoke-score.test.ts', 'tape.test.ts'];
const chromium = { launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } };

const firefox = {
  timeout: 45_000, expect: { timeout: 15_000 },
  use: { browserName: 'firefox', actionTimeout: 10_000, launchOptions: { firefoxUserPrefs: { 'media.autoplay.default': 0 } } },
} as const;

/**
 * El motor de Safari, que es también el de la aplicación en macOS y Linux. En Windows no tiene sonido, así que no va en
 * `test:browser`: se lanza con `test:safari` en uno de los otros dos.
 */
const webkit = { timeout: 60_000, expect: { timeout: 15_000 }, use: { browserName: 'webkit', actionTimeout: 10_000 } } as const;

export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  reporter: 'list',
  timeout: 15_000,
  use: {
    actionTimeout: 3_000,
    // El idioma sale del navegador, y los tests buscan los controles por su nombre en español.
    locale: 'es-ES',
    // Cada prueba empieza de cero: guardar la aplicación entera en cada una no aporta nada. La que lo prueba lo permite.
    serviceWorkers: 'block',
    // Por número: «localhost» puede ser otra dirección, y en Windows Firefox pierde 2 s en probar la que no es.
    baseURL: 'http://127.0.0.1:4173',
    // Con el acuerdo de uso ya aceptado. Lo que pasa antes lo prueba agreement.test.ts.
    storageState: 'tests/fixtures/accepted.json',
  },
  projects: [
    // Seis a la vez: con más, las que codifican vídeo dejan a otras esperando de más.
    { name: 'exactitud', workers: 6, testMatch: '*.test.ts', testIgnore: LIVE, use: chromium },
    { name: 'tiempo real', testMatch: LIVE, dependencies: ['exactitud'], workers: 1, fullyParallel: false, use: chromium },
    {
      // Cada proceso tarda en arrancar, y a rachas mucho más: menos a la vez y con más plazo.
      name: 'firefox', testMatch: '*.test.ts', testIgnore: LIVE, workers: 4, ...firefox,
    },
    { name: 'firefox tiempo real', testMatch: LIVE, dependencies: ['firefox'], workers: 1, fullyParallel: false, ...firefox },
    { name: 'safari', testMatch: '*.test.ts', testIgnore: LIVE, workers: 3, ...webkit },
    { name: 'safari tiempo real', testMatch: LIVE, workers: 1, fullyParallel: false, ...webkit },
    // Las medidas en tiempo real van solas: otra carga en la máquina las falsearía.
    // Salida nula: el audio de WSL acumula hasta 1 s de retraso. La latencia real se mide en el navegador del usuario.
    {
      name: 'banco', testMatch: '*.bench.ts', workers: 1, fullyParallel: false,
      use: { launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output'] } },
    },
  ],
  webServer: { command: 'pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort', port: 4173, reuseExistingServer: false },
});
