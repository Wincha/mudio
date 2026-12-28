import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { openZip, zip } from '../../src/core/zip.ts';
import { openDialog } from './stored.ts';

test.beforeEach(async ({ page }) => {
  // Con alguien siempre a la escucha, Playwright no deja de capturar el selector entre un archivo y el siguiente.
  page.on('filechooser', () => {});
  await page.addInitScript(() => { for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });
const names = (page: Page) => page.locator('.channel .name').allTextContents();

async function save(page: Page, act: () => Promise<void>) {
  const download = page.waitForEvent('download');
  await act();
  return new Uint8Array(await readFile(await (await download).path()));
}
async function saveProject(page: Page) {
  return save(page, async () => {
    await page.keyboard.press('Control+Shift+S');
    await page.keyboard.press('Enter');
  });
}
async function open(page: Page, buffer: Uint8Array) {
  await (await openDialog(page)).setFiles({ name: 'tema.wstudio', mimeType: 'application/zip', buffer: Buffer.from(buffer) });
}
async function loadSine(page: Page) {
  await page.locator('.channel .name').first().click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menu').getByText('Cargar sample…').click();
  await (await chooser).setFiles('tests/fixtures/sine.wav');
  await expect(page.locator('.channel .name').first()).toHaveText('sine');
}
/** El mismo archivo, con otro manifiesto. */
async function rewrite(file: Uint8Array<ArrayBuffer>, change: object): Promise<Uint8Array> {
  const files = await Promise.all([...openZip(file)].map(async ([name, read]) => ({ name, bytes: new Uint8Array(await read()) })));
  files[0].bytes = new TextEncoder().encode(JSON.stringify({ ...JSON.parse(new TextDecoder().decode(files[0].bytes)), ...change }));
  return new Uint8Array(await (await zip(files)).arrayBuffer());
}

test('la compresión se elige en la configuración, y todo se abre sin importar con cuál se guardó', async ({ page }) => {
  await loadSine(page);
  await page.locator('#settings').click();
  const saved: Uint8Array<ArrayBuffer>[] = [];
  for (const [label, name, method] of [['Zstandard', 'zstd', 93], ['Sin comprimir', 'store', 0], ['Deflate', 'deflate', 8]] as const) {
    await page.locator('#settings-files').click();
    await settings(page).getByRole('button', { name: 'Compresión' }).click();
    await page.getByRole('menu').getByText(label).click();
    const file = await saveProject(page);
    saved.push(file);
    expect(new TextDecoder().decode(file.slice(0, 600))).toContain(`"compression": "${name}"`);
    // El identificador estándar de cada una, en la pieza que sigue al manifiesto.
    const view = new DataView(file.buffer);
    const second = 30 + view.getUint32(18, true) + view.getUint16(26, true);
    expect(view.getUint16(second + 8, true)).toBe(method);
    await page.locator('#settings-general').click();
    const env = await save(page, () => settings(page).getByRole('button', { name: 'Guardar entorno…' }).click());
    expect(new TextDecoder().decode(env.slice(0, 600))).toContain(`"compression": "${name}"`);
  }
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('button', { name: 'Navegador' }).click();
  for (const file of saved) {
    await page.getByRole('button', { name: 'Nuevo', exact: true }).click();
    await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
    await open(page, file);
    await expect.poll(() => names(page)).toEqual(['sine', 'Clap', 'Hat', 'Snare']);
    await expect(page.locator('.channel.missing')).toHaveCount(0);
  }
});

test('un proyecto más nuevo se abre avisando si es compatible; si no, pide actualizar y no toca nada', async ({ page }) => {
  await loadSine(page);
  const file = await saveProject(page);
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Nuevo', exact: true }).click();
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  await open(page, await rewrite(file, { version: 99, compatible: 99, app: '9.8.7' }));
  await expect(page.locator('#hint')).toContainText('9.8.7');
  await expect(page.locator('#hint')).toContainText('Actualiza');
  expect(await names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  await open(page, await rewrite(file, { version: 99, compatible: 1, app: '9.8.7' }));
  await expect.poll(() => names(page)).toEqual(['sine', 'Clap', 'Hat', 'Snare']);
  await expect(page.locator('#hint')).toContainText('9.8.7');
});

test('la versión del programa está en «Información»', async ({ page }) => {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  await page.locator('#settings').click();
  await expect(settings(page).getByText(`mudio ${version}`)).toBeAttached();
});
