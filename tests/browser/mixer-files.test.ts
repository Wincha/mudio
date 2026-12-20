import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const strip = (page: Page, i: number) => page.locator('.strip').nth(i);
const volume = (page: Page, i: number) => strip(page, i).getByRole('slider', { name: 'Volumen' });
const slot = (page: Page, i: number) => page.locator('.slot .slot-name').nth(i);
const files = (page: Page) => page.getByRole('button', { name: 'Importar y exportar' });
const item = (page: Page, name: string) => page.getByRole('menu').getByText(name, { exact: true });
type Upload = { name: string; mimeType: string; buffer: Buffer };

async function start(page: Page, mixer = '#open-mixer'): Promise<void> {
  await page.addInitScript(() => { for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator(mixer).click();
}
async function exported(page: Page, name: string): Promise<Upload> {
  const download = page.waitForEvent('download');
  await files(page).click();
  await item(page, name).click();
  const file = await download;
  return { name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer: await readFile(await file.path()) };
}
async function imported(page: Page, name: string, file: Upload, open = () => files(page).click()): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await item(page, name).click();
  await (await chooser).setFiles(file);
}

test('una pista se exporta y se importa en otra, y se puede deshacer', async ({ page }) => {
  await start(page);
  await strip(page, 2).locator('.strip-name').click();
  await volume(page, 2).press('ArrowDown');
  const level = (await volume(page, 2).getAttribute('aria-valuetext'))!;
  await slot(page, 1).click();
  await item(page, 'Reverb').click();
  await page.getByRole('dialog', { name: 'Reverb', exact: true }).getByRole('button', { name: 'Cerrar' }).click();
  const track = await exported(page, 'Exportar pista…');
  expect(track.name).toBe('Pista 2.mdmixer');

  // Desde el menú de otra pista, que es la que cambia aunque no sea la elegida.
  await imported(page, 'Importar pista…', track, () => strip(page, 7).locator('.strip-name').click({ button: 'right' }));
  await expect(volume(page, 7)).toHaveAttribute('aria-valuetext', level);
  await expect(page.locator('#hint')).toContainText('Pista 2.mdmixer');
  await strip(page, 7).locator('.strip-name').click();
  await expect(slot(page, 1)).toHaveText('Reverb');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.keyboard.press('Control+z');
  await expect(slot(page, 1)).toHaveText('2');
  await expect(volume(page, 2)).toHaveAttribute('aria-valuetext', level);
});

test('el mixer entero se lleva a otra canción, y cada archivo dice lo que trae', async ({ page }) => {
  await start(page);
  await volume(page, 3).press('ArrowDown');
  await volume(page, 5).press('ArrowUp');
  const [three, five] = await Promise.all([3, 5].map((i) => volume(page, i).getAttribute('aria-valuetext')));
  const all = await exported(page, 'Exportar mixer entero…');
  expect(all.name).toBe('Mixer.mdmixer');
  const one = await exported(page, 'Exportar pista…');
  await volume(page, 3).dblclick();
  await volume(page, 9).press('ArrowDown');
  await imported(page, 'Importar mixer entero…', all);
  await expect(volume(page, 3)).toHaveAttribute('aria-valuetext', three!);
  await expect(volume(page, 5)).toHaveAttribute('aria-valuetext', five!);
  await expect(volume(page, 9)).toHaveAttribute('aria-valuetext', /^100 %/);

  await imported(page, 'Importar pista…', all);
  await expect(page.locator('#hint')).toContainText('trae el mixer entero');
  await imported(page, 'Importar mixer entero…', one);
  await expect(page.locator('#hint')).toContainText('trae una sola pista');
  await imported(page, 'Importar pista…', { ...one, name: 'roto.mdmixer', buffer: Buffer.from('nada') });
  await expect(page.locator('#hint')).toContainText('roto.mdmixer');
  await expect(volume(page, 3)).toHaveAttribute('aria-valuetext', three!);
});

for (const [name, width, height] of [['vertical', 320, 568], ['apaisado', 740, 330]] as const) {
  test(`en una pantalla pequeña, el botón y su menú caben: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page, '#tab-mixer');
    await files(page).click();
    await expect(page.getByRole('menu')).toBeVisible();
    for (const el of [files(page), page.getByRole('menu')]) {
      const b = (await el.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      expect(b.y + b.height).toBeLessThanOrEqual(height);
    }
  });
}
