import { expect, test } from '@playwright/test';

test('la percusión: sus presets por clases, suena, y sus pestañas caben en un móvil', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Drum Synth', exact: true }).click();
  const row = page.locator('.channel').nth(4);
  for (const step of [0, 4, 8, 12]) await row.locator('.step').nth(step).click();
  await row.locator('.name').click();
  const win = page.getByRole('dialog', { name: 'Drum Synth', exact: true });
  await expect(win.getByRole('group', { name: 'Cuerpo', exact: true })).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await win.getByRole('button', { name: 'Preset siguiente' }).click();
  await expect(win).toContainText('Caja 808');
  await page.locator('#play').click();
  await expect.poll(async () => Number(await page.getByRole('meter').getAttribute('aria-valuenow'))).toBeGreaterThan(-40);
  await page.locator('#stop').click();

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(win).toBeVisible();
  for (const name of ['Cuerpo y ruido', 'Metal, saturación y salida']) {
    await win.getByRole('tab', { name, exact: true }).click();
    await expect.poll(() => win.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => (e as HTMLElement).checkVisibility() && !e.closest('.piano') && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
  }
});
