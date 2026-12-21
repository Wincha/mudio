import { expect, test } from '@playwright/test';

test('el rack se cierra y se abre desde la consola y con F6', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const button = page.locator('#open-rack');
  const rack = page.locator('#rack');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toHaveAttribute('title', 'Abrir o cerrar el rack de canales (F6)');
  await button.click();
  await expect(rack).toBeHidden();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('F6');
  await expect(rack).toBeVisible();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('F6');
  await expect(rack).toBeHidden();
});

test('en el móvil el rack es una pestaña: no hay botón y siempre se ve', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(page.locator('#open-rack')).toBeHidden();
  await page.keyboard.press('F6');
  await expect(page.locator('#rack')).toBeVisible();
});
