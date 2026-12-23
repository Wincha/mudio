import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

const win = (page: Page) => page.getByRole('dialog', { name: 'Ecualizador paramétrico' });
const point = (page: Page, n: number) => win(page).locator('.parametric-point').nth(n - 1);
async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).click();
  await page.locator('.slot-name').first().click();
  await page.getByRole('menu').getByText('Ecualizador paramétrico', { exact: true }).click();
  await expect(win(page)).toBeVisible();
}

test('las bandas se arrastran, cambian de tipo con el botón derecho y se guardan', async ({ page }) => {
  await open(page);
  await expect(win(page).locator('.parametric-point')).toHaveCount(7);
  const box = (await point(page, 4).boundingBox())!;
  await page.mouse.move(box.x + 11, box.y + 11);
  await page.mouse.down();
  await page.mouse.move(box.x + 71, box.y - 39, { steps: 4 });
  await page.mouse.up();
  await expect(win(page).locator('.parametric-title')).toHaveText('Banda 4');
  await expect(point(page, 4)).toHaveAccessibleName(/Campana · 2\.\d+ kHz · \+10\.\d dB · Q 1\.00/);
  await point(page, 4).hover();
  await page.mouse.wheel(0, -100);
  await expect(point(page, 4)).toHaveAccessibleName(/Q 1\.19/);

  await point(page, 1).click({ button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: 'Quitar graves 24' }).click();
  await expect(point(page, 1)).toHaveAccessibleName(/Quitar graves 24 · 80 Hz/);
  // Sin ganancia que mover, su mando descansa.
  await expect(win(page).locator('.parametric-knobs .unused')).toHaveCount(1);
  await point(page, 4).dblclick();
  await expect(point(page, 4)).toHaveAccessibleName(/· 0\.0 dB/);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).click();
  await page.locator('.slot-name').first().click();
  await expect(point(page, 1)).toHaveAccessibleName(/Quitar graves 24/);
  if (process.env.SHOT) {
    await point(page, 4).press('ArrowUp');
    await page.screenshot({ path: process.env.SHOT });
  }
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await page.locator('#tab-mixer').click();
    await page.locator('.slot-name').first().click();
    await page.getByRole('menu').getByText('Ecualizador paramétrico', { exact: true }).click();
    for (const el of [win(page).locator('.parametric-plot'), win(page).locator('.parametric-knobs .control').last()]) {
      await el.scrollIntoViewIfNeeded();
      const box = (await el.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}
