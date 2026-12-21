import { expect, test, type Page } from '@playwright/test';

/** Cuánto se sale cada icono de las herramientas a la vista del centro de su botón, en píxeles. */
const offCenter = (page: Page) => page.locator('.tool').evaluateAll((all) => all
  .filter((b) => b.checkVisibility() && b.querySelector('svg'))
  .map((b) => {
    const [o, i] = [b.getBoundingClientRect(), b.querySelector('svg')!.getBoundingClientRect()];
    return Math.max(Math.abs(o.left + o.width / 2 - (i.left + i.width / 2)), Math.abs(o.top + o.height / 2 - (i.top + i.height / 2)));
  }));

for (const [name, size, open] of [
  ['escritorio', { width: 1280, height: 800 }, ['#open-roll', '#open-playlist']],
  ['móvil', { width: 360, height: 640 }, ['#tab-roll', '#tab-playlist']],
] as const) {
  test(`los iconos de las herramientas del piano roll y del playlist van centrados en su botón: ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    for (const button of open) {
      await page.locator(button).click();
      await expect(page.locator('.timeline-tools').last()).toBeVisible();
      const all = await offCenter(page);
      expect(all.length).toBeGreaterThan(3);
      expect(Math.max(...all), button).toBeLessThan(0.75);
    }
  });
}
