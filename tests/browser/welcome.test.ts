import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { environmentHas, MOD } from './stored.ts';

const names = (page: Page) => page.locator('.channel .name').allTextContents();
const shortcuts = (page: Page) => page.getByRole('dialog', { name: 'Atajos de teclado' });

test.describe('la primera vez', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('la bienvenida ofrece por dónde empezar, y no vuelve a salir', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Acept/ }).click();
    const welcome = page.getByRole('dialog', { name: 'Bienvenida a mudio' });
    await expect(welcome).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await welcome.getByRole('button', { name: 'Trap' }).click();
    await expect(welcome).toHaveCount(0);
    await expect.poll(() => names(page)).toEqual(['Kick', 'Snare', 'Hat', 'Bass', 'Bells', 'Pad']);
    await expect(page.locator('#bpm')).toHaveValue('140');
    await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
    await page.reload();
    await expect(page.locator('.channel')).toHaveCount(6);
    await expect(welcome).toHaveCount(0);
  });
  test('si se recarga sin elegir vuelve a salir, y cerrada se puede volver a abrir', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Acept/ }).click();
    const welcome = page.getByRole('dialog', { name: 'Bienvenida a mudio' });
    await expect(welcome).toBeVisible();
    await page.reload();
    await expect(welcome).toBeVisible();
    await welcome.getByRole('button', { name: 'Cerrar' }).click();
    await environmentHas(page, '"welcome":false');
    await page.reload();
    await expect(page.locator('.channel')).toHaveCount(4);
    await expect(welcome).toHaveCount(0);
    await page.locator('#settings').click();
    await page.getByRole('button', { name: 'Bienvenida a mudio' }).click();
    await expect(welcome).toBeVisible();
  });
  test('donde el navegador borra lo de las páginas que no se visitan, se avisa', async ({ page, browserName }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Acept/ }).click();
    const warning = page.getByText('siete días', { exact: false });
    const welcome = page.getByRole('dialog', { name: 'Bienvenida a mudio' });
    await expect(welcome).toBeVisible();
    if (browserName !== 'webkit') await expect(warning).toHaveCount(0);
    // Lo que distingue a Safari, y a los demás de un iPhone.
    await page.addInitScript(() => { Object.assign(window, { GestureEvent: class {} }); });
    await page.reload();
    await expect(welcome.getByText('siete días')).toBeVisible();
    await welcome.getByRole('button', { name: 'Cerrar' }).click();
    await page.locator('#settings').click();
    await expect(warning).toBeVisible();
  });
  test('abrir una canción también es elegir', async ({ page }) => {
    await page.addInitScript(() => { for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x); });
    await page.goto('/');
    await page.getByRole('button', { name: /^Acept/ }).click();
    const welcome = page.getByRole('dialog', { name: 'Bienvenida a mudio' });
    await expect(welcome).toBeVisible();
    const download = page.waitForEvent('download');
    await page.keyboard.press('Control+s');
    await page.keyboard.press('Enter');
    const file = await (await download).path();
    await expect(welcome).toBeVisible();
    const choosing = page.waitForEvent('filechooser');
    await page.keyboard.press('Control+o');
    await (await choosing).setFiles({ name: 'Mía.mudio', mimeType: 'application/zip', buffer: await readFile(file) });
    await expect(page).toHaveTitle('mudio · Mía');
    await expect(welcome).toHaveCount(0);
    await environmentHas(page, '"welcome":false');
  });
  test('desde ella se llega a las canciones de fábrica', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Acept/ }).click();
    await page.getByRole('dialog', { name: 'Bienvenida a mudio' }).getByRole('button', { name: 'Canciones de fábrica' }).click();
    await expect(page.locator('.browser').getByText('Oda a la alegría (Beethoven)')).toBeVisible();
  });
});

test('cada plantilla se abre con su ritmo y se oye', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-browser').click();
  for (const name of ['House', 'Techno', 'Makina', 'Reggaeton', 'Trap', 'Lo-fi', 'Acústico y voz']) {
    await page.locator('.file-bar').getByRole('button', { name: 'Nuevo desde una plantilla…' }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    await expect(page.locator('.channel')).not.toHaveCount(4);
    await expect(page.locator('#mode-pattern')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#play').click();
    await expect.poll(async () => Number(await page.getByRole('meter').getAttribute('aria-valuenow'))).toBeGreaterThan(-30);
    await page.locator('#stop').click();
  }
});

test('la ventana de atajos sale con «?», y los nuevos funcionan', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.keyboard.press('?');
  await expect(shortcuts(page)).toContainText(`${MOD}+Mayús+S`);
  await page.keyboard.press('?');
  await expect(shortcuts(page)).toHaveCount(0);
  await page.keyboard.press('F4');
  await expect(page.locator('#pattern')).toHaveText('Patrón 2');
  await page.keyboard.press('-');
  await expect(page.locator('#pattern')).toHaveText('Patrón 1');
  await page.keyboard.press('+');
  await expect(page.locator('#pattern')).toHaveText('Patrón 2');
  await page.keyboard.press('F8');
  await expect(page.getByRole('dialog', { name: 'Playlist' })).toBeVisible();
  await page.keyboard.press('Control+e');
  await expect(page.getByRole('dialog', { name: 'Exportar' })).toBeVisible();
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`los atajos caben en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await page.keyboard.press('?');
    for (const key of [shortcuts(page).locator('kbd').first(), shortcuts(page).locator('kbd').last()]) {
      await key.scrollIntoViewIfNeeded();
      const box = (await key.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}
