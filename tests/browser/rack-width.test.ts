import { expect, test } from '@playwright/test';
import { environmentHas } from './stored.ts';

test('el rack se ensancha arrastrando su borde, enseña más pasos y se recuerda', async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 800 });
  await page.goto('/');
  const row = page.locator('.channel').first();
  await expect(row.locator('.step')).toHaveCount(16);
  const edge = page.getByRole('slider', { name: 'Pasos a la vista' });
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 4 + 104 * 4, box.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect(row.locator('.step')).toHaveCount(32);
  await expect(edge).toHaveAttribute('aria-valuenow', '32');
  // Los pasos de más son de verdad, y el segundo compás lleva su línea y su número.
  await row.getByRole('button', { name: 'Paso 21', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Paso 21', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(row.locator('.bar-line')).toHaveCount(1);
  await expect(row.locator('.bar-line')).toHaveText('2');
  const line = (await row.locator('.bar-line').boundingBox())!;
  const step = (await row.getByRole('button', { name: 'Paso 17', exact: true }).boundingBox())!;
  expect(Math.abs(line.x + 5 - step.x)).toBeLessThan(5);
  // El graph editor, igual de ancho.
  await page.locator('#open-graph').click();
  await expect(page.locator('.graph-column')).toHaveCount(32);
  await environmentHas(page, '"rackSteps":32');
  await page.reload();
  await expect(row.locator('.step')).toHaveCount(32);
  await edge.focus();
  await page.keyboard.press('ArrowRight');
  await expect(row.locator('.step')).toHaveCount(36);
  await page.keyboard.press('Home');
  await expect(row.locator('.step')).toHaveCount(16);
});

test('en una pantalla pequeña se ve un compás, aunque el rack esté ancho', async ({ page }) => {
  await page.setViewportSize({ width: 2100, height: 800 });
  await page.goto('/');
  await page.getByRole('slider', { name: 'Pasos a la vista' }).focus();
  await page.keyboard.press('End');
  await expect(page.locator('.channel').first().locator('.step')).toHaveCount(64);
  // Con menos sitio, los que quepan, por tiempos enteros.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => { const n = await page.locator('.channel').first().locator('.step').count(); return n % 4 === 0 && n >= 16 && n < 64; }).toBe(true);
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(page.locator('.channel').first().locator('.step')).toHaveCount(16);
  await page.setViewportSize({ width: 2100, height: 800 });
  await expect(page.locator('.channel').first().locator('.step')).toHaveCount(64);
});
