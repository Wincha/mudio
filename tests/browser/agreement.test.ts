import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { openZip } from '../../src/core/zip.ts';

test.use({ storageState: { cookies: [], origins: [] } });

const agreement = (page: Page) => page.getByRole('dialog', { name: 'Antes de empezar' });
/** Lo que el archivo descargado dice de sí mismo. */
const manifest = async (file: Download) => JSON.parse(new TextDecoder().decode(
  await openZip(new Uint8Array(await readFile(await file.path()))).get('manifest.json')!()));
const today = () => new Date().toISOString().slice(0, 10);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x);
    const w = window as unknown as { contexts: number };
    w.contexts = 0;
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        w.contexts++;
      }
    };
  });
  await page.goto('/');
});

test('sin aceptar el acuerdo no hay programa, ni quitando el aviso de la página', async ({ page }) => {
  await expect(agreement(page)).toBeVisible();
  await expect(agreement(page).getByRole('link')).toHaveAttribute('href', 'https://github.com/Wincha/mudio');
  // Ni las teclas lo cierran ni lo aceptan de paso.
  for (const key of ['Escape', 'Space', 'Enter', 'Control+o', 'F7']) await page.keyboard.press(key);
  await expect(agreement(page)).toBeVisible();
  await page.evaluate(() => {
    document.querySelector('.cover')!.remove();
    for (const el of document.querySelectorAll('[inert]')) el.removeAttribute('inert');
  });
  await page.locator('#open-browser').click();
  await page.locator('#open-roll').click();
  await page.locator('#play').click();
  await expect(page.locator('.channel, .window, .menu')).toHaveCount(0);
  expect(await page.evaluate('contexts')).toBe(0);
  await page.reload();
  await expect(agreement(page)).toBeVisible();
});

// La primera vez se monta todo, y son de las que arrancan a la vez que los demás navegadores.
test('se puede leer en otro idioma, y queda elegido', async ({ page }) => {
  await agreement(page).getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menu').getByText('English').click();
  await page.getByRole('button', { name: 'Accept and start' }).click();
  await expect(page.locator('.channel')).toHaveCount(4, { timeout: 15_000 });
  await page.reload();
  await expect(page.locator('#open-browser')).toHaveAttribute('aria-label', 'Browser');
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(page.locator('.cover')).toHaveCount(0);
});

test('al aceptar se entra, no se vuelve a preguntar, y la fecha va en los proyectos y entornos', async ({ page }) => {
  await page.getByRole('button', { name: 'Aceptar y empezar' }).click();
  await expect(page.locator('.channel')).toHaveCount(4, { timeout: 15_000 });
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(agreement(page)).toHaveCount(0);
  const expected = { version: 1, date: expect.stringContaining(today()), language: 'es' };

  let download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Enter');
  expect((await manifest(await download)).agreement).toEqual(expected);

  await page.getByRole('button', { name: 'Configuración' }).click();
  const settings = page.getByRole('dialog', { name: 'Configuración' });
  await page.locator('#settings-info').click();
  await expect(settings.getByText('Acuerdo aceptado')).toBeAttached();
  await expect(settings.getByRole('link', { name: 'mudio en GitHub' })).toHaveAttribute('href', 'https://github.com/Wincha/mudio');
  await page.locator('#settings-general').click();
  download = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Guardar entorno…' }).click();
  expect((await manifest(await download)).agreement).toEqual(expected);

  // El de otra persona no sustituye al propio.
  const chooser = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'Cargar entorno…' }).click();
  await (await chooser).setFiles({ name: 'x.wsenv', mimeType: 'text/plain', buffer: Buffer.from(JSON.stringify({
    kind: 'web-studio-environment', version: 1, embedSamples: false, agreement: { version: 1, date: '2020-01-01T00:00:00.000Z', language: 'fr' },
  })) });
  await page.locator('#settings-files').click();
  await expect(settings.getByRole('checkbox', { name: 'Incluir los samples' })).not.toBeChecked();
  await page.locator('#settings-general').click();
  download = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Guardar entorno…' }).click();
  expect((await manifest(await download)).agreement).toEqual(expected);
});

test('mientras no está el tema no se enseña nada a medio pintar', async ({ page }) => {
  let go = () => {};
  const loading = new Promise<void>((resolve) => { go = resolve; });
  await page.route((url) => /\.(ts|js)$/.test(url.pathname), async (route) => { await loading; await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#play')).toBeAttached();
  await expect(page.locator('#play')).toBeHidden();
  go();
  await expect(page.locator('#play')).toBeVisible();
});
