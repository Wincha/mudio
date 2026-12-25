import { expect, test, type Page } from '@playwright/test';

const notes = (page: Page) => page.locator('.roll .note').evaluateAll((all) => all.map((n) => (n as HTMLElement).dataset.note).join(' '));
const generator = (page: Page) => page.getByRole('dialog', { name: /^Generador de melodías/ });

async function open(page: Page) {
  await page.keyboard.press('F7');
  await page.getByRole('button', { name: 'Generar una melodía' }).click();
  await expect(generator(page)).toBeVisible();
}

test('el generador escribe una melodía en el piano roll, cambia con la semilla, y cancelar la quita', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await open(page);
  await expect.poll(() => notes(page)).not.toBe('');
  const first = await notes(page);
  // Menor natural de do, de C5 a C7.
  for (const note of first.split(' ').map(Number)) {
    expect([0, 2, 3, 5, 7, 8, 10]).toContain(note % 12);
    expect(note).toBeGreaterThanOrEqual(60);
    expect(note).toBeLessThanOrEqual(84);
  }
  await generator(page).getByRole('button', { name: 'Semilla siguiente' }).first().click();
  await expect.poll(() => notes(page)).not.toBe(first);
  await generator(page).getByRole('button', { name: 'Semilla anterior' }).first().click();
  await expect.poll(() => notes(page)).toBe(first);

  await generator(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(generator(page)).toBeHidden();
  await expect.poll(() => notes(page)).toBe('');

  // Cerrarlo tampoco la deja: solo aceptar.
  await page.getByRole('button', { name: 'Generar una melodía' }).click();
  await expect.poll(() => notes(page)).not.toBe('');
  await generator(page).getByRole('button', { name: 'Cerrar' }).click();
  await expect.poll(() => notes(page)).toBe('');
});

test('aceptar deja la melodía, y todo lo que se movió en el generador se deshace de una vez', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await open(page);
  const dialog = generator(page);
  await dialog.getByRole('slider', { name: 'Población' }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
  await dialog.getByRole('slider', { name: 'Acordes' }).focus();
  await page.keyboard.press('ArrowUp');
  await dialog.getByRole('button', { name: 'Aceptar' }).click();
  await expect(dialog).toBeHidden();
  const kept = await notes(page);
  expect(kept.split(' ').length).toBeGreaterThan(4);
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+z');
  await expect.poll(() => notes(page)).toBe('');
  await page.keyboard.press('Control+y');
  await expect.poll(() => notes(page)).toBe(kept);
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`el generador cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await page.locator('#tabs').getByRole('button', { name: 'Notas' }).click();
    await page.getByRole('button', { name: 'Generar una melodía' }).click();
    const dialog = generator(page);
    for (const name of ['Octava', 'Escala', 'Población', 'Acentos', 'Velocidad', 'Restablecer', 'Aceptar']) {
      const control = dialog.getByText(name, { exact: true }).first();
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
      const box = (await control.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    expect(await dialog.locator('.tab-melody').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
}
