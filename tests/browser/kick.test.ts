import { expect, test } from '@playwright/test';

test('la frecuencia del bombo se lee con su nota, y se escribe con ella', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Kick Synth', exact: true }).click();
  await page.locator('.channel').nth(4).locator('.name').click();
  const win = page.locator('.window:has(.window-controls)');
  const freq = win.getByRole('group', { name: 'Tono', exact: true }).getByRole('slider', { name: 'Frecuencia', exact: true });
  await expect(freq).toHaveAttribute('aria-valuetext', '50 Hz · G2 +35');
  await freq.press('Enter');
  await page.keyboard.type('c2');
  await page.keyboard.press('Enter');
  await expect(freq).toHaveAttribute('aria-valuetext', '33 Hz · C2');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
