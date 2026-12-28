import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { openZip, zip } from '../../src/core/zip.ts';

test.beforeEach(async ({ page }) => {
  // Sin los selectores nativos, que un test no puede manejar.
  await page.addInitScript(() => {
    for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x);
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });
const root = (page: Page) => page.locator('html');
const color = (page: Page, name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);
async function choose(page: Page, select: string, option: string) {
  await settings(page).getByRole('button', { name: select, exact: true }).click();
  await page.getByRole('menu').getByText(option, { exact: true }).click();
}
async function load(page: Page, name: string, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await settings(page).getByRole('button', { name: 'Importar tema…' }).click();
  expect(await (await chooser).element().getAttribute('accept')).toBe('.mdtheme,.wstheme');
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
}
/** Espera a que el navegador haya guardado ese dato del entorno. */
const saved = (page: Page, key: string, value: string) => expect.poll(() => page.evaluate((k) => new Promise((resolve) => {
  const open = indexedDB.open('web-studio');
  open.onsuccess = () => {
    const get = open.result.transaction('environment').objectStore('environment').get('current');
    get.onsuccess = () => {
      open.result.close();
      resolve(get.result?.[k]);
    };
  };
}), key)).toBe(value);

test('el tema y los mandos se eligen por separado, y se recuerdan', async ({ page }) => {
  await expect(root(page)).toHaveAttribute('data-steps', 'pills');
  await expect(root(page)).toHaveAttribute('data-knobs', 'dial');
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  await choose(page, 'Tema', 'Imprenta');
  await choose(page, 'Mandos', 'De arco');
  const check = async () => {
    await expect(root(page)).toHaveAttribute('data-steps', 'dots');
    await expect(root(page)).toHaveAttribute('data-knobs', 'arc');
    expect(await color(page, '--accent')).toBe('#1f46d8');
  };
  await check();
  // Cambiar de aspecto no toca la canción ni el historial.
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel').first().locator('.step').first()).toHaveAttribute('aria-pressed', 'false');
  await saved(page, 'knobs', 'arc');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await check();
});

test('un tema se exporta, se edita añadiendo una imagen y se importa', async ({ page }) => {
  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  await expect(settings(page).getByRole('button', { name: 'Eliminar', exact: true })).toBeDisabled();
  const download = page.waitForEvent('download');
  await settings(page).getByRole('button', { name: 'Exportar tema…' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Ciruela.mdtheme');

  const pieces = openZip(new Uint8Array(await readFile(await file.path())));
  const theme = JSON.parse(new TextDecoder().decode(await pieces.get('theme.json')!()));
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const pack = async (name: string, bytes: Uint8Array) => Buffer.from(await (await zip([
    { name: 'manifest.json', bytes: new Uint8Array(await pieces.get('manifest.json')!()) },
    { name: 'theme.json', bytes: new TextEncoder().encode(JSON.stringify({
      ...theme, name, colors: { ...theme.colors, accent: '#00ff88' }, images: { background: { file: 'fondo.png', fit: 'tile' } },
    })) },
    { name: 'fondo.png', bytes: new Uint8Array(bytes) },
  ])).arrayBuffer());

  await load(page, 'roto.mdtheme', await pack('Roto', new Uint8Array([1, 2, 3])));
  await expect(page.locator('#hint')).toContainText('fondo.png');
  expect(await color(page, '--accent')).toBe('#ff8f70');
  await load(page, 'nada.mdtheme', Buffer.from('nada'));
  await expect(page.locator('#hint')).toContainText('nada.mdtheme');

  const check = async () => {
    await expect.poll(() => color(page, '--accent')).toBe('#00ff88');
    expect(await page.locator('#workspace').evaluate((e) => getComputedStyle(e, '::before').backgroundImage)).toContain('blob:');
  };
  await load(page, 'mio.wstheme', await pack('Mi tema', image));
  await check();
  await saved(page, 'theme', 'my:Mi tema');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await check();

  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  await expect(settings(page).getByRole('button', { name: 'Tema', exact: true })).toHaveText('Mi tema');
  await settings(page).getByRole('button', { name: 'Eliminar', exact: true }).click();
  await page.locator('.popup').getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect.poll(() => color(page, '--accent')).toBe('#ff8f70');
});

test('al desplazar los pasos, una línea con su número separa los compases', async ({ page }) => {
  const line = page.locator('.channel').first().locator('.bar-line');
  const start = page.locator('.channel').first().locator('.steps-cell > .bar-number');
  await expect(line).toBeHidden();
  await expect(start).toHaveText('1');
  const next = page.getByRole('button', { name: 'Pasos siguientes' });
  /** La línea cae en el hueco entre esos dos pasos. */
  const between = async (before: number) => {
    const box = async (n: number) => (await page.locator('.channel').first().getByRole('button', { name: `Paso ${n}`, exact: true }).boundingBox())!;
    const [a, b, l] = [await box(before), await box(before + 1), (await line.boundingBox())!];
    expect(l.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(l.x + l.width).toBeLessThanOrEqual(b.x);
  };
  for (const clicks of [1, 2]) {
    for (let i = 0; i < clicks; i++) await next.click();
    await expect(line).toBeVisible();
    await expect(line).toHaveText('2');
    await between(16);
  }
  await next.click();
  await expect(line).toBeHidden();
  await expect(start).toHaveText('2');
  await next.click();
  await expect(line).toHaveText('3');
  await between(32);
});
