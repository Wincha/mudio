import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { openZip } from '../../src/core/zip.ts';
import { test as withFiles } from './files.ts';
import { saved } from './stored.ts';

test.beforeEach(async ({ page }) => {
  // Sin el selector nativo, que un test no puede manejar, se guarda como descarga.
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await open(page);
});

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
}

const row = (page: Page, i: number) => page.locator('.channel').nth(i);
const step = (page: Page, i: number, label: number) =>
  row(page, i).getByRole('button', { name: `Paso ${label}`, exact: true });
const names = (page: Page) => page.locator('.channel .name').allTextContents();
const on = (page: Page, i: number) => row(page, i).locator('.step').evaluateAll((s) =>
  s.flatMap((b, k) => (b.getAttribute('aria-pressed') === 'true' ? [k + 1] : [])));
const volume = (page: Page, i: number) => row(page, i).getByRole('slider', { name: 'Volumen' });

async function channelMenu(page: Page, i: number, item: string) {
  await row(page, i).locator('.name').click({ button: 'right' });
  await page.getByRole('menu').getByText(item, { exact: true }).click();
}

async function loadSine(page: Page, i: number) {
  const chooser = page.waitForEvent('filechooser');
  await channelMenu(page, i, 'Cargar sample…');
  await (await chooser).setFiles('tests/fixtures/sine.wav');
  await expect(row(page, i).locator('.name')).toHaveText('sine');
}

test('deshacer y rehacer, un gesto cada vez', async ({ page }) => {
  const undo = page.getByRole('button', { name: 'Deshacer' });
  const redo = page.getByRole('button', { name: 'Rehacer' });
  await expect(undo).toBeDisabled();
  await step(page, 0, 1).click();
  await step(page, 0, 5).click();
  // Arrastrar un mando es un solo cambio, aunque pase por muchos valores.
  const box = (await volume(page, 0).boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 8, box.y + 70, { steps: 8 });
  await page.mouse.up();
  await expect(volume(page, 0)).not.toHaveAttribute('aria-valuenow', '78');
  await page.keyboard.press('Control+z');
  await expect(volume(page, 0)).toHaveAttribute('aria-valuenow', '78');
  expect(await on(page, 0)).toEqual([1, 5]);
  await undo.click();
  expect(await on(page, 0)).toEqual([1]);
  await page.keyboard.press('Control+y');
  await expect.poll(() => on(page, 0)).toEqual([1, 5]);
  await page.keyboard.press('Control+Shift+Z');
  await expect(volume(page, 0)).not.toHaveAttribute('aria-valuenow', '78');
  await expect(redo).toBeDisabled();
});

test('deshacer recupera un canal eliminado, con sus notas en todos los patrones, y un sample cambiado', async ({ page }) => {
  await loadSine(page, 1);
  await step(page, 1, 3).click();
  await page.getByRole('button', { name: 'Patrón nuevo' }).click();
  await step(page, 1, 7).click();
  await channelMenu(page, 1, 'Eliminar…');
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  expect(await names(page)).toEqual(['Kick', 'Hat', 'Snare']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => names(page)).toEqual(['Kick', 'sine', 'Hat', 'Snare']);
  expect(await on(page, 1)).toEqual([7]);
  await page.getByRole('button', { name: 'Patrón anterior' }).click();
  expect(await on(page, 1)).toEqual([3]);
  // Sigue sonando y se puede editar.
  await step(page, 1, 4).click();
  expect(await on(page, 1)).toEqual([3, 4]);
  for (let i = 0; i < 5; i++) await page.keyboard.press('Control+z');
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  await expect(page.locator('#pattern')).toHaveText('Patrón 1');
  await page.keyboard.press('Control+y');
  await expect.poll(() => names(page)).toEqual(['Kick', 'sine', 'Hat', 'Snare']);
});

test('al recargar la página sigue todo, también los samples del usuario', async ({ page }) => {
  await loadSine(page, 0);
  await step(page, 0, 2).click();
  await page.locator('#bpm').fill('97');
  await page.getByRole('button', { name: 'Patrón nuevo' }).click();
  await volume(page, 2).focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await open(page);
  expect(await names(page)).toEqual(['sine', 'Clap', 'Hat', 'Snare']);
  await expect(page.locator('#bpm')).toHaveValue('97');
  await expect(page.locator('#pattern')).toHaveText('Patrón 2');
  await expect(volume(page, 2)).toHaveAttribute('aria-valuenow', '79');
  await page.getByRole('button', { name: 'Patrón anterior' }).click();
  expect(await on(page, 0)).toEqual([2]);
  await row(page, 0).locator('.name').click();
  await expect(page.locator('.window')).toContainText('1.00 s');
  await expect(page.getByRole('button', { name: 'Deshacer' })).toBeDisabled();
});

test('guarda el proyecto en un archivo, empieza uno nuevo y lo vuelve a abrir', async ({ page }) => {
  await loadSine(page, 3);
  await step(page, 3, 6).click();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nombre').fill('mi tema');
  await page.keyboard.press('Enter');
  const file = await download;
  expect(file.suggestedFilename()).toBe('mi tema.mudio');
  const path = await file.path();
  // Un ZIP con el sonido dentro, tal como era.
  const inside = openZip(new Uint8Array(await readFile(path)));
  expect(Buffer.from(await inside.get('samples/1 sine.wav')!()).equals(await readFile('tests/fixtures/sine.wav'))).toBe(true);
  await expect(page).toHaveTitle(/^mudio · mi tema/);

  // Guardado: nada que perder, así que no pregunta.
  await page.getByRole('button', { name: 'Navegador' }).click();
  const fileMenu = async (item: string) => {
    await page.locator('#browser').getByRole('button', { name: item, exact: true }).click();
  };
  await fileMenu('Nuevo');
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  expect(await on(page, 3)).toEqual([]);
  await step(page, 0, 1).click();
  await expect(page).toHaveTitle(/^•/);

  const chooser = page.waitForEvent('filechooser');
  await fileMenu('Abrir…');
  await (await chooser).setFiles(path);
  // Aquí sí hay cambios sin guardar.
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'sine']);
  expect(await on(page, 3)).toEqual([6]);
  expect(await on(page, 0)).toEqual([]);
});

test('abrir algo que no es un proyecto avisa y no toca nada', async ({ page }) => {
  await step(page, 0, 1).click();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles({ name: 'x.mudio', mimeType: 'application/octet-stream', buffer: Buffer.from('nada de nada, de verdad') });
  await expect(page.locator('#hint')).toContainText('x.mudio');
  expect(await on(page, 0)).toEqual([1]);
});

test('lo que se elige llega siempre: el selector está en la página mientras tanto, y después no queda', async ({ page }) => {
  await open(page);
  const inputs = () => page.locator('body > input[type=file]').count();
  const project = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  // Suelto, a Safari se le puede ir de la memoria antes de que avise.
  expect(await (await project).element().evaluate((el) => el.isConnected)).toBe(true);
  // Si no avisa de que se ha cancelado, lo quita el siguiente.
  await page.locator('.channel .name').first().click({ button: 'right' });
  const sample = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  expect(await (await sample).element().evaluate((el) => el.isConnected)).toBe(true);
  expect(await inputs()).toBe(1);
  await (await sample).setFiles('tests/fixtures/sine.wav');
  await expect(page.locator('.channel .name').first()).toHaveText('sine');
  expect(await inputs()).toBe(0);
});

withFiles('con el selector nativo, guardar otra vez escribe en el mismo archivo, también tras recargar', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.asked = 0;
    // Un proyecto de antes se sigue guardando en su propio archivo.
    w.showSaveFilePicker = async (options: unknown) => {
      w.saveOptions = options;
      w.asked = (w.asked as number) + 1;
      return (await navigator.storage.getDirectory()).getFileHandle('tema.wstudio', { create: true });
    };
    w.showOpenFilePicker = async (options: unknown) => (w.options = options) && [await (await navigator.storage.getDirectory()).getFileHandle('tema.wstudio')];
  });
  await open(page);
  await step(page, 0, 1).click();
  await page.keyboard.press('Control+s');
  await expect(page).toHaveTitle(/^mudio · tema/);
  await expect(page.locator('#hint')).toHaveText('Guardado: tema.wstudio');
  expect(await page.evaluate('saveOptions')).toMatchObject({ suggestedName: 'Sin título.mudio', types: [{ accept: { 'application/x-web-studio': ['.mudio'] } }] });
  await step(page, 0, 2).click();
  await expect(page).toHaveTitle(/^• mudio · tema/);
  await page.keyboard.press('Control+s');
  await expect(page).toHaveTitle(/^mudio · tema/);
  expect(await page.evaluate('asked')).toBe(1);
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await open(page);
  await expect(page).toHaveTitle(/^mudio · tema/);
  await step(page, 0, 3).click();
  await page.keyboard.press('Control+s');
  await expect(page).toHaveTitle(/^mudio · tema/);
  expect(await page.evaluate('asked')).toBe(0);
  // Deshacer hasta otro estado que el guardado cuenta como cambio sin guardar.
  await page.keyboard.press('Control+z');
  await expect(page).toHaveTitle(/^• mudio · tema/);
  await page.keyboard.press('Control+y');
  await expect(page).toHaveTitle(/^mudio · tema/);
  await page.keyboard.press('Control+o');
  await expect(page.getByRole('button', { name: 'Deshacer' })).toBeDisabled();
  expect(await on(page, 0)).toEqual([1, 2, 3]);
  // Con un tipo genérico, Chrome ofrecería también .exe y .bin.
  const { types, excludeAcceptAllOption } = await page.evaluate('options') as
    { types: { accept: object }[]; excludeAcceptAllOption: boolean };
  expect(types.map((x) => x.accept)).toEqual([{ 'application/x-web-studio': ['.mudio', '.wstudio', '.mid', '.midi'] }]);
  expect(excludeAcceptAllOption).toBe(true);
});

test('una pausa a medio arrastre no parte el cambio, y deshacer no corta lo que suena', async ({ page }) => {
  await step(page, 0, 1).click();
  await page.keyboard.press('Space');
  const box = (await volume(page, 0).boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 8, box.y + 30, { steps: 3 });
  await page.waitForTimeout(700);
  await page.mouse.move(box.x + 8, box.y + 60, { steps: 3 });
  await page.keyboard.press('Control+z');
  await page.mouse.up();
  await expect(volume(page, 0)).not.toHaveAttribute('aria-valuenow', '78');
  await page.keyboard.press('Control+z');
  await expect(volume(page, 0)).toHaveAttribute('aria-valuenow', '78');
  expect(await on(page, 0)).toEqual([1]);
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
});

test('el proyecto guarda si suena la canción o el patrón, y el volumen general', async ({ page }) => {
  // Más estrecha, la consola no enseña el volumen general.
  await page.setViewportSize({ width: 1920, height: 900 });
  const [song, pattern] = [page.locator('#mode-song'), page.locator('#mode-pattern')];
  const main = page.getByRole('slider', { name: 'Volumen general' });
  await main.focus();
  await page.keyboard.press('ArrowDown');
  const quiet = (await main.getAttribute('aria-valuenow'))!;
  expect(quiet).not.toBe('100');
  await saved(page);
  // Al recargar sigue igual, aunque lo último que cambie sea el modo.
  await song.click();
  await saved(page);
  await page.reload();
  await expect(song).toHaveAttribute('aria-pressed', 'true');
  await expect(main).toHaveAttribute('aria-valuenow', quiet);
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nombre').fill('tema');
  await page.keyboard.press('Enter');
  const file = await (await download).path();
  await pattern.click();
  await main.focus();
  await page.keyboard.press('ArrowUp');
  // Y al abrir el archivo, como se guardó.
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles({ name: 'tema.mudio', mimeType: '', buffer: await readFile(file) });
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect(song).toHaveAttribute('aria-pressed', 'true');
  await expect(main).toHaveAttribute('aria-valuenow', quiet);
});
