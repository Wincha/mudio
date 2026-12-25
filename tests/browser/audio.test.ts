import { expect, test, type Page } from '@playwright/test';

const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });
const audio = (page: Page) => settings(page).locator('.audio');
const pick = async (page: Page, select: string, option: string) => {
  await audio(page).getByRole('button', { name: select }).click();
  await page.getByRole('menu').getByText(option, { exact: true }).click();
};

/** Una tarjeta además de la del sistema, que solo dice su nombre con permiso para el micrófono. */
const fakeCards = (page: Page, gone = false) => page.addInitScript((gone) => {
  const w = window as unknown as { sinks: string[]; micClosed: number; asked: unknown[] };
  Object.assign(w, { sinks: [], micClosed: 0, asked: [] });
  let allowed = localStorage.getItem('permiso') === 'sí';
  Object.assign(AudioContext.prototype, {
    async setSinkId(id: string) {
      if (gone) throw new DOMException('no está', 'NotFoundError');
      w.sinks.push(id);
    },
  });
  // Entero: WebKit olvida lo que se le cambie al suyo.
  Object.defineProperty(navigator, 'mediaDevices', { value: Object.assign(new EventTarget(), {
    enumerateDevices: async () => [
      { kind: 'audioinput', deviceId: 'micro', label: 'Micrófono' },
      ...(allowed ? [{ deviceId: 'default', label: 'Por defecto' }, { deviceId: 'abc', label: 'Interfaz USB' }] : [{ deviceId: '', label: '' }])
        .map((d) => ({ kind: 'audiooutput', ...d })),
    ],
    async getUserMedia(constraints?: MediaStreamConstraints) {
      w.asked.push(constraints?.audio);
      allowed = true;
      localStorage.setItem('permiso', 'sí');
      return { getTracks: () => [{ stop: () => { w.micClosed++; } }] };
    },
  }) });
}, gone);
const open = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
};

for (const [name, userAgent, want] of [
  ['un ordenador', undefined, 'interactive'],
  ['un móvil', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36', 0.04],
] as const) {
  test.describe(() => {
    if (userAgent) test.use({ userAgent });
    test(`el búfer automático de ${name}`, async ({ page }) => {
      await page.addInitScript(() => {
        const Real = AudioContext;
        window.AudioContext = class extends Real {
          constructor(options?: AudioContextOptions) {
            super(options);
            Object.assign(window, { hinted: options?.latencyHint });
          }
        };
      });
      await open(page);
      expect(await page.evaluate('hinted')).toBe(want);
    });
  });
}

test('la tarjeta de sonido se elige al momento y se recuerda', async ({ page }) => {
  await fakeCards(page);
  await open(page);
  expect(await page.evaluate('sinks')).toEqual([]);
  await page.locator('#settings').click();
  await audio(page).getByRole('button', { name: 'Buscar tarjetas…' }).click();
  // El micrófono no se queda abierto.
  await expect.poll(() => page.evaluate('micClosed')).toBe(1);
  await expect(audio(page).getByRole('button', { name: 'Buscar tarjetas…' })).toBeHidden();
  await pick(page, 'Tarjeta de sonido', 'Interfaz USB');
  await expect.poll(() => page.evaluate('sinks')).toEqual(['abc']);
  await page.waitForTimeout(500);
  await open(page);
  await expect.poll(() => page.evaluate('sinks')).toEqual(['abc']);
  await page.locator('#settings').click();
  await expect(audio(page).getByRole('button', { name: 'Tarjeta de sonido' })).toContainText('Interfaz USB');
  await pick(page, 'Tarjeta de sonido', 'La del sistema');
  await expect.poll(() => page.evaluate('sinks')).toEqual(['abc', '']);
});

test('la entrada de audio se elige, se recuerda y es la que abren las pistas que la escuchan', async ({ page }) => {
  await fakeCards(page);
  await open(page);
  await page.locator('#settings').click();
  await expect(audio(page).getByRole('button', { name: 'Entrada' })).toContainText('La del sistema');
  await pick(page, 'Entrada', 'Micrófono');
  await page.waitForTimeout(500);
  await open(page);
  await page.locator('#settings').click();
  await expect(audio(page).getByRole('button', { name: 'Entrada' })).toContainText('Micrófono');
  // Mientras ninguna pista la escucha, no se abre.
  expect(await page.evaluate('asked')).toEqual([]);
  await page.locator('#settings').click();
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slots').getByRole('button', { name: 'Entrada' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Estéreo' }).click();
  await expect.poll(() => page.evaluate('asked')).toEqual([expect.objectContaining({ deviceId: { exact: 'micro' }, echoCancellation: false })]);
});

test('en un iPhone, la página dice que lo suyo es música, y que también graba mientras hay un micro abierto', async ({ page }) => {
  await page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const mic = new AudioContext().createMediaStreamDestination().stream;
    Object.defineProperty(navigator, 'mediaDevices', { value: Object.assign(new EventTarget(), { getUserMedia: async () => mic, enumerateDevices: async () => [] }) });
    Object.defineProperty(navigator, 'audioSession', { value: { set type(type: string) { if (said.at(-1) !== type) said.push(type); } } });
  });
  await open(page);
  expect(await page.evaluate('said')).toEqual(['playback']);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  const input = page.locator('.slots').getByRole('button', { name: 'Entrada' });
  await input.click();
  await page.getByRole('menuitemcheckbox', { name: 'Estéreo' }).click();
  await expect.poll(() => page.evaluate('said')).toEqual(['playback', 'play-and-record']);
  await input.click();
  await page.getByRole('menuitemcheckbox', { name: 'Ninguna' }).click();
  await expect.poll(() => page.evaluate('said')).toEqual(['playback', 'play-and-record', 'playback']);
});

test('si la tarjeta ya no está, avisa y suena por la del sistema', async ({ page }) => {
  await fakeCards(page);
  await open(page);
  await page.locator('#settings').click();
  await audio(page).getByRole('button', { name: 'Buscar tarjetas…' }).click();
  await pick(page, 'Tarjeta de sonido', 'Interfaz USB');
  await page.waitForTimeout(500);
  await fakeCards(page, true);
  await open(page);
  await expect(page.locator('#hint')).toContainText('No se pudo usar Interfaz USB');
});

test('sin forma de elegir tarjeta, lo dice', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(AudioContext.prototype, 'setSinkId'); });
  await open(page);
  await page.locator('#settings').click();
  await expect(audio(page)).toContainText('Este navegador no deja elegirla');
  await expect(audio(page).getByRole('button', { name: 'Tarjeta de sonido' })).toBeHidden();
});

test('la frecuencia y el búfer se aplican al recargar, sin perder el proyecto', async ({ page }) => {
  await open(page);
  await page.locator('.channel').first().locator('.step').nth(3).click();
  await page.locator('#settings').click();
  const apply = audio(page).getByRole('button', { name: 'Aplicar y recargar' });
  await expect(apply).toBeHidden();
  await pick(page, 'Frecuencia de muestreo', '96 kHz');
  await pick(page, 'Búfer', '80 ms');
  await expect(apply).toBeVisible();
  // Volver a lo que hay no pide recargar.
  await pick(page, 'Búfer', 'Automático');
  await pick(page, 'Frecuencia de muestreo', 'Automático');
  await expect(apply).toBeHidden();
  await pick(page, 'Frecuencia de muestreo', '96 kHz');
  await Promise.all([page.waitForEvent('load'), apply.click()]);
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(page.locator('.channel').first().locator('.step').nth(3)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings').click();
  await expect(audio(page)).toContainText('Ahora: 96 kHz');
  await expect(apply).toBeHidden();
  // Sigue sonando a esa frecuencia.
  await page.keyboard.press('Space');
  await expect(page.locator('.meter-max')).not.toHaveText('-∞');
});
