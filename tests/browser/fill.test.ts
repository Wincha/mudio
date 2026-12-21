import { expect, test, type Page } from '@playwright/test';

const row = (page: Page) => page.locator('.channel').first();
/** Los pasos encendidos del primer canal, contados desde 1. */
const on = (page: Page) => row(page).locator('.step[aria-pressed=true]')
  .evaluateAll((all) => all.map((e) => Number(e.getAttribute('aria-label')!.replace(/\D/g, ''))));
const fill = (page: Page) => page.getByRole('dialog', { name: /^Relleno avanzado/ });
async function openFill(page: Page) {
  await row(page).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Relleno avanzado…' }).click();
  await expect(fill(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('el relleno avanzado enciende los pasos al momento, se cambia a mano, «Cancelar» lo quita y «Aceptar» es un solo paso', async ({ page }) => {
  const before = await on(page);
  await openFill(page);
  // Cinco golpes en dieciséis pasos, repartidos.
  await expect.poll(() => on(page)).toEqual([1, 4, 7, 10, 13]);
  await fill(page).getByRole('button', { name: 'Modo', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Cada tantos pasos', exact: true }).click();
  await expect.poll(() => on(page)).toEqual([1, 5, 9, 13]);
  await expect(fill(page).getByRole('slider', { name: 'Golpes' })).toBeHidden();
  const every = fill(page).getByRole('slider', { name: 'Cada', exact: true });
  await every.focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => on(page)).toEqual([1, 4, 7, 10, 13, 16]);
  // Un paso de la secuencia, a mano.
  await fill(page).getByRole('button', { name: 'Paso 2', exact: true }).click();
  await expect.poll(() => on(page)).toEqual([1, 2, 4, 7, 10, 13, 16]);
  await expect(fill(page).getByRole('button', { name: 'Modo', exact: true })).toHaveText('A mano');
  await fill(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(fill(page)).toHaveCount(0);
  expect(await on(page)).toEqual(before);

  await openFill(page);
  await fill(page).getByRole('button', { name: 'Modo', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Euclídeo', exact: true }).click();
  const shift = fill(page).getByRole('slider', { name: 'Desplazar' });
  await shift.focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => on(page)).toEqual([2, 5, 8, 11, 14]);
  await fill(page).getByRole('button', { name: 'Aceptar' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.keyboard.press('Control+z');
  await expect.poll(() => on(page)).toEqual(before);
});

for (const [width, height] of [[320, 700], [700, 330], [568, 320]]) {
  test(`el relleno avanzado cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await openFill(page);
    const win = fill(page);
    for (const control of [win.getByRole('button', { name: 'Modo', exact: true }), win.getByRole('slider', { name: 'Longitud' }),
      win.getByRole('slider', { name: 'Desplazar' }), win.getByRole('button', { name: 'Paso 16', exact: true }), win.getByRole('button', { name: 'Aceptar' })]) {
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}
