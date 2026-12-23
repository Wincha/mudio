import { expect, test, type Locator, type Page } from '@playwright/test';

async function openMixer(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
}
const outside = (win: Locator) => win.evaluate((el) =>
  [...el.querySelectorAll('*')].filter((e) => (e as HTMLElement).checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).length);

test('una cadena de masterizar pone sus efectos, y se deshace de una vez', async ({ page }) => {
  await openMixer(page);
  await page.locator('.strip').first().locator('.strip-name').click();
  await page.getByRole('button', { name: 'Cadenas…' }).click();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-menu.png') });
  await page.getByRole('menuitem', { name: 'Plataformas' }).click();
  const slots = page.locator('.slot-name');
  await expect(slots.nth(1)).toContainText('Ecualizador dinámico');
  await expect(slots.nth(5)).toContainText('Limitador');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.keyboard.press('Control+z');
  await expect(slots.nth(1)).not.toContainText('Ecualizador dinámico');
  await expect(slots.nth(5)).not.toContainText('Limitador');
});

test('los efectos de masterizar abren su ventana, y caben en un móvil', async ({ page }) => {
  await openMixer(page);
  await page.locator('.strip').first().locator('.strip-name').click();
  for (const [slot, name] of ['Excitador', 'Recortador', 'Cinta', 'Ecualizador dinámico'].entries()) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('.slot-name').nth(slot).click();
    await page.getByRole('menuitemcheckbox', { name, exact: true }).click();
    const win = page.getByRole('dialog', { name, exact: true });
    await expect(win.getByRole('slider').first()).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', `-${slot}.png`) });
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(win).toBeVisible();
    await expect.poll(() => outside(win)).toBe(0);
    await page.setViewportSize({ width: 1280, height: 720 });
    await win.getByRole('button', { name: 'Cerrar', exact: true }).click();
    if (!(await page.locator('.strip').first().isVisible())) await page.locator('#open-mixer').click();
  }
});
