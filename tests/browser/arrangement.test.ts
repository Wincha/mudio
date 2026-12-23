import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });
const picker = (page: Page) => playlist(page).getByRole('button', { name: 'Disposición', exact: true });
const pick = async (page: Page, item: string, role: 'menuitem' | 'menuitemcheckbox' = 'menuitem') => {
  await picker(page).click();
  await page.getByRole(role, { name: item, exact: true }).click();
};

test('la canción tiene varias disposiciones: se crean, se copian, se cambian, se deshacen y vuelven al recargar', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().locator('.step').first().click();
  await page.getByRole('button', { name: 'Playlist' }).click();
  await expect(picker(page)).toHaveText('Disposición 1');
  const lanes = (await playlist(page).locator('.lanes').boundingBox())!;
  const clips = playlist(page).locator('.clip');
  await page.mouse.click(lanes.x + 5, lanes.y + 10);
  await expect(clips).toHaveCount(1);

  await pick(page, 'Nueva, vacía');
  await expect(picker(page)).toHaveText('Disposición 2');
  await expect(clips).toHaveCount(0);
  await pick(page, 'Disposición 1', 'menuitemcheckbox');
  await expect(clips).toHaveCount(1);
  await pick(page, 'Duplicar esta');
  await page.mouse.click(lanes.x + 200, lanes.y + 10);
  await expect(clips).toHaveCount(2);
  await pick(page, 'Cambiar el nombre');
  await page.getByLabel('Nombre').fill('Larga');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(picker(page)).toHaveText('Larga');

  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Playlist' }).click();
  await expect(picker(page)).toHaveText('Larga');
  await expect(clips).toHaveCount(2);
  await pick(page, 'Disposición 1', 'menuitemcheckbox');
  await expect(clips).toHaveCount(1);
  await pick(page, 'Eliminar…');
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(picker(page)).toHaveText('Larga');
  await page.keyboard.press('Control+z');
  await expect(picker(page)).toHaveText('Disposición 1');

  // En el móvil, la barra sigue cabiendo.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('#tab-playlist').click();
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.timeline-tools *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
