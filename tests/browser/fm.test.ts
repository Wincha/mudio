import { expect, test } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('el FM: se elige el algoritmo por su dibujo, sus presets suenan distintos, y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'FM Synth', exact: true }).click();
  const row = page.locator('.channel').nth(4);
  for (const step of [0, 4, 8, 12]) await row.locator('.step').nth(step).click();
  await row.locator('.name').click();
  const win = page.getByRole('dialog', { name: 'FM Synth', exact: true });
  const algorithms = win.getByRole('radiogroup', { name: 'Algoritmo' });
  await expect(algorithms.getByRole('radio')).toHaveCount(8);
  await expect(algorithms.getByRole('radio', { checked: true })).toHaveAccessibleName('4 › 3 · 2 › 1');
  await expect(win.locator('.synth-group.heard h3')).toHaveText(['Operador 1', 'Operador 3']);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await algorithms.getByRole('radio', { checked: true }).press('ArrowRight');
  await expect(algorithms.getByRole('radio', { checked: true })).toHaveAccessibleName('4 › 3 · 4 › 2 · 4 › 1');
  await expect(algorithms.getByRole('radio', { checked: true })).toBeFocused();
  await expect(win.locator('.synth-group.heard h3')).toHaveText(['Operador 1', 'Operador 2', 'Operador 3']);

  await page.locator('#play').click();
  await expect.poll(async () => Number(await page.getByRole('meter').getAttribute('aria-valuenow'))).toBeGreaterThan(-40);
  await page.locator('#stop').click();
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(5);
  await row.locator('.name').click();
  await expect(algorithms.getByRole('radio', { checked: true })).toHaveAccessibleName('4 › 3 · 4 › 2 · 4 › 1');
});

test('los mandos del FM caben en un móvil', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'FM Synth', exact: true }).click();
  await page.locator('.channel .name').nth(4).click();
  const win = page.getByRole('dialog', { name: 'FM Synth', exact: true });
  await expect(win.getByRole('radiogroup')).toBeVisible();
  if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 });
  for (const name of ['Operadores', 'Unísono, LFO y notas']) {
    await win.getByRole('tab', { name, exact: true }).click();
    await expect.poll(() => win.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => (e as HTMLElement).checkVisibility() && !e.closest('.piano') && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
  }
});
