import { expect, test, type Page } from '@playwright/test';
import { wav } from '../sound/wav.ts';
import { reload, saved } from './stored.ts';

const loudness = async (page: Page) => Number(await page.getByRole('meter').getAttribute('aria-valuenow'));

test('un sample pasa a granular sin perderse, se le elige el sitio, suena, se cambia por otro y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const row = page.locator('.channel').nth(3);
  await row.locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Reemplazar/ }).click();
  await page.getByRole('menuitem', { name: 'Granular', exact: true }).click();
  await expect(row.locator('.name')).toHaveText('Snare');
  await expect(row).not.toHaveClass(/empty/);
  for (const step of [0, 3, 6, 9]) await row.locator('.step').nth(step).click();
  const win = page.getByRole('dialog', { name: 'Snare', exact: true });
  const view = win.locator('.grain-view');
  await expect(view.locator('path')).toHaveCount(1);
  // Al poner los pasos, el rack se ha quedado delante.
  await win.locator('.window-title').click({ position: { x: 600, y: 10 } });
  await view.click({ position: { x: 100, y: 20 } });
  await expect(win.getByRole('slider', { name: 'Posición' })).not.toHaveAttribute('aria-valuetext', '0 %');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator('#play').click();
  await expect.poll(() => loudness(page)).toBeGreaterThan(-45);
  await page.locator('#stop').click();

  const chooser = page.waitForEvent('filechooser');
  await win.getByRole('button', { name: 'Cargar archivo…' }).click();
  await (await chooser).setFiles({ name: 'otro.wav', mimeType: 'audio/wav', buffer: wav(440) });
  await expect(row.locator('.name')).toHaveText('otro');
  const position = await page.getByRole('dialog', { name: 'otro', exact: true }).getByRole('slider', { name: 'Posición' }).getAttribute('aria-valuetext');
  expect(position).not.toBe('0 %');
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(row.locator('.name')).toHaveText('otro');
  await row.locator('.name').click();
  await expect(page.getByRole('dialog', { name: 'otro', exact: true }).locator('.grain-view path')).toHaveCount(1);
});
