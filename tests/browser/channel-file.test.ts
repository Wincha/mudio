import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { test } from './files.ts';
import { reload, saved } from './stored.ts';

const names = (page: Page) => page.locator('.channel .name').allTextContents();
const entry = (page: Page, name: string) => page.locator('.browser .entry', { hasText: name });
const menu = async (page: Page, channel: number, item: string) => {
  await page.locator('.channel .name').nth(channel).click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};
const loudest = (page: Page) => page.evaluate('heard');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Lo que se manda a sonar suelto: lo más alto de cada cosa.
    const heard: number[] = [];
    Object.assign(window, { heard });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      heard.push(this.buffer!.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0));
      return start.apply(this, args);
    };
    for (const picker of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, picker);
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

/** Un canal nuevo de 3 Osc, renombrado, guardado en un archivo dentro de una carpeta del usuario, que se abre en el navegador. */
async function savedChannel(page: Page): Promise<void> {
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.keyboard.press('Escape');
  await menu(page, 4, 'Renombrar y color…');
  await page.locator('.popup input[type=text]').fill('Mi bajo');
  await page.keyboard.press('Enter');
  await expect.poll(() => names(page)).toContain('Mi bajo');
  const download = page.waitForEvent('download');
  await menu(page, 4, 'Exportar canal…');
  const file = await download;
  expect(file.suggestedFilename()).toBe('Mi bajo.mdchannel');
  await page.evaluate(async (bytes) => {
    const root = await navigator.storage.getDirectory();
    const sounds = await root.getDirectoryHandle('Mis sonidos', { create: true });
    const inside = await sounds.getDirectoryHandle('Canales', { create: true });
    const out = await (await inside.getFileHandle('Mi bajo.mdchannel', { create: true })).createWritable();
    await out.write(new Uint8Array(bytes));
    await out.close();
    Object.assign(window, { showDirectoryPicker: async () => sounds });
  }, [...await readFile(await file.path())]);
  await page.locator('#open-browser').click();
  await page.locator('.browser').getByRole('button', { name: 'Añadir carpeta…' }).first().click();
  await entry(page, 'Canales').click();
}

test('un canal exportado sale en el navegador con lo que es debajo, se escucha y se pone entero', async ({ page }) => {
  await savedChannel(page);
  const row = entry(page, 'Mi bajo.mdchannel');
  await expect(row.locator('.entry-kind')).toHaveText('3 Osc');
  const [name, kind] = [await row.locator('.entry-name').boundingBox(), await row.locator('.entry-kind').boundingBox()];
  expect(kind!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 2);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  // Se oye sin tocar la canción.
  await row.click();
  await expect.poll(async () => (await loudest(page) as number[]).length).toBe(1);
  expect((await loudest(page) as number[])[0]).toBeGreaterThan(0.02);
  expect(await names(page)).toHaveLength(5);

  // Uno nuevo, y sobre otro: conserva sus pasos.
  await page.locator('.channel').first().locator('.step').nth(2).click();
  await row.dragTo(page.locator('#rack-title'));
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare', 'Mi bajo', 'Mi bajo']);
  await row.dragTo(page.locator('.channel').first());
  await expect.poll(() => names(page)).toEqual(['Mi bajo', 'Clap', 'Hat', 'Snare', 'Mi bajo', 'Mi bajo']);
  await expect(page.locator('.channel').first().locator('.step').nth(2)).toHaveAttribute('aria-pressed', 'true');
  await saved(page);
  await reload(page);
  await expect.poll(() => names(page)).toEqual(['Mi bajo', 'Clap', 'Hat', 'Snare', 'Mi bajo', 'Mi bajo']);
});

test('un canal se exporta a sample: pregunta si a un archivo o a un canal nuevo', async ({ page }) => {
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.keyboard.press('Escape');
  await menu(page, 4, 'Exportar a sample…');
  const box = page.getByRole('dialog', { name: /como sample/ });
  await box.getByRole('combobox', { name: 'Nota' }).selectOption('48');
  await box.getByRole('spinbutton').fill('0.5');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-sample.png') });
  await box.getByRole('button', { name: 'A un canal nuevo' }).click();
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare', '3 Osc', '3 Osc']);
  // Un solo paso para quitarlo.
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(5);

  await menu(page, 4, 'Exportar a sample…');
  await box.getByRole('spinbutton').fill('0.5');
  const download = page.waitForEvent('download');
  await box.getByRole('button', { name: 'A un archivo' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('3 Osc.wav');
  const wav = await readFile(await file.path());
  expect(wav.toString('latin1', 0, 4)).toBe('RIFF');
  // Medio segundo largo, en 24 bits, con la nota apuntada y con sonido.
  expect(wav.length).toBeGreaterThan(44100 * 0.4 * 3);
  const smpl = wav.indexOf('smpl', 0, 'latin1');
  expect(wav.readUInt32LE(smpl + 8 + 12)).toBe(60);
  let top = 0;
  for (let i = 44; i + 3 <= smpl; i += 3) top = Math.max(top, Math.abs(wav.readIntLE(i, 3)));
  expect(top / 2 ** 23).toBeGreaterThan(0.02);
});

test('lo de fábrica del navegador también se exporta a sample', async ({ page }) => {
  await page.locator('#open-browser').click();
  await entry(page, 'Instrumentos de fábrica').click();
  await entry(page, 'Bajos').click();
  const first = page.locator('.browser .entry[draggable=true]').first();
  await first.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Exportar a sample…' }).click();
  await page.getByRole('dialog', { name: /como sample/ }).getByRole('button', { name: 'A un canal nuevo' }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
});

test('en una pantalla de 320 cabe la ventana de exportar a sample, y todo se puede pulsar', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await menu(page, 0, 'Exportar a sample…');
  const box = page.getByRole('dialog', { name: /como sample/ });
  for (const el of [box, ...await box.locator('button, select, input').all()]) {
    const { x, y, width, height } = (await el.boundingBox())!;
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(320);
    expect(y + height).toBeLessThanOrEqual(568);
    expect(height).toBeGreaterThanOrEqual(24);
  }
});
