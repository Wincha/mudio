import { expect, test } from '@playwright/test';

test('el multibanda enseña cada banda en su caja, y cabe en un móvil', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot-name').first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Compresor multibanda' }).click();
  const win = page.getByRole('dialog', { name: 'Compresor multibanda', exact: true });
  for (const name of ['Graves', 'Medios', 'Agudos']) await expect(win.getByRole('group', { name, exact: true }).getByRole('slider')).toHaveCount(7);
  // El umbral de cada banda es el suyo.
  const threshold = (name: string) => win.getByRole('group', { name, exact: true }).getByRole('slider', { name: 'Umbral', exact: true });
  const before = await threshold('Medios').getAttribute('aria-valuetext');
  await threshold('Graves').press('ArrowUp');
  await expect(threshold('Graves')).not.toHaveAttribute('aria-valuetext', before!);
  await expect(threshold('Medios')).toHaveAttribute('aria-valuetext', before!);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(win).toBeVisible();
  await expect.poll(() => win.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => (e as HTMLElement).checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
});
