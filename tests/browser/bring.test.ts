import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

const names = (page: Page) => page.locator('.channel .name').allTextContents();
const box = (page: Page) => page.getByRole('dialog', { name: /^Canales de «/ });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('se traen canales de una canción de fábrica con sus notas y sus efectos, y se guardan', async ({ page }) => {
  await page.locator('#open-browser').click();
  await page.getByRole('button', { name: 'Canciones de fábrica' }).click();
  await page.getByRole('button', { name: /^Traer canales de Neón/ }).click();
  await expect(box(page).getByRole('button', { name: 'Traer', exact: true })).toBeDisabled();
  const some = box(page).locator('.bring-list .check');
  const [first, second] = [await some.nth(0).locator('span').textContent(), await some.nth(1).locator('span').textContent()];
  await some.nth(0).click();
  await some.nth(1).click();
  await box(page).getByRole('button', { name: 'Traer', exact: true }).click();
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare', first, second]);
  await expect(page.locator('#hint, .hint').filter({ hasText: 'canales nuevos, 2' }).first()).toBeVisible();
  // La canción sigue siendo la de antes: no tiene el nombre de la otra.
  await expect(page).not.toHaveTitle(/Neón/);
  await saved(page);
  await reload(page);
  await expect.poll(() => names(page)).toHaveLength(6);
});

test('un solo Ctrl+Z quita todo lo que ha venido', async ({ page }) => {
  await page.locator('#open-browser').click();
  await page.getByRole('button', { name: 'Canciones de fábrica' }).click();
  await page.getByRole('button', { name: /^Traer canales de Neón/ }).click();
  await box(page).getByRole('button', { name: 'Todos' }).click();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-pc.png') });
  await box(page).getByRole('button', { name: 'Traer', exact: true }).click();
  await expect.poll(async () => (await names(page)).length).toBeGreaterThan(6);
  await page.keyboard.press('Control+z');
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
});

test('desde el menú de añadir se elige el archivo, y su sample viene con él', async ({ page }) => {
  // Una canción con un sonido propio, guardada en un archivo.
  await page.evaluate(() => { Object.assign(window, { showSaveFilePicker: undefined, showOpenFilePicker: undefined }); });
  const wav = (await import('node:fs')).readFileSync('tests/fixtures/sine.wav').toString('base64');
  await page.evaluate((wav) => {
    const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'mi tono.wav', { type: 'audio/wav' }));
    document.getElementById('workspace')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, wav);
  await expect.poll(async () => (await names(page)).at(-1)).toBe('mi tono');
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Enter');
  const path = await (await download).path();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);

  await page.locator('#add').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'De otra canción…' }).click();
  await (await chooser).setFiles({ name: 'vieja.mudio', mimeType: 'application/octet-stream', buffer: (await import('node:fs')).readFileSync(path) });
  await box(page).getByRole('button', { name: /mi tono/ }).click();
  await box(page).getByRole('button', { name: 'Traer', exact: true }).click();
  await expect.poll(async () => (await names(page)).at(-1)).toBe('mi tono');
  await expect(page.locator('.channel.missing')).toHaveCount(0);
});

test.describe('en un móvil', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true });
  test('la ventana cabe entera y se llega a sus botones', async ({ page }) => {
    await page.keyboard.press('Alt+F8');
    await page.getByRole('button', { name: 'Canciones de fábrica' }).click();
    await page.getByRole('button', { name: /^Traer canales de Para Elisa/ }).click();
    const { x, y, width, height } = (await box(page).boundingBox())!;
    expect([x >= 0, y >= 0, x + width <= 320, y + height <= 568]).toEqual([true, true, true, true]);
    await expect(box(page).getByRole('button', { name: 'Traer', exact: true })).toBeInViewport({ ratio: 1 });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  });
});
