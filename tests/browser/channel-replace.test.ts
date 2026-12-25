import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const row = (page: Page, i: number) => page.locator('.channel').nth(i);
const names = (page: Page) => page.locator('.channel .name').allTextContents();
const on = async (page: Page, i: number) =>
  (await row(page, i).locator('.step').evaluateAll((s) => s.map((b) => b.getAttribute('aria-pressed') === 'true')))
    .flatMap((v, k) => (v ? [k] : []));
const menu = async (page: Page, i: number) => {
  await row(page, i).locator('.name').click({ button: 'right' });
  return page.getByRole('menu');
};
const fill = async (page: Page) => {
  await (await menu(page, 0)).getByText('Rellenar cada 4 pasos', { exact: true }).click();
  await expect.poll(() => on(page, 0)).toEqual([0, 4, 8, 12]);
};

test('«Reemplazar instrumento» cambia lo que suena, conserva las notas y la pista, y se deshace de una vez', async ({ page }) => {
  await fill(page);
  const steps = await on(page, 0);
  const track = await row(page, 0).locator('.track').textContent();
  await (await menu(page, 0)).getByText('Reemplazar instrumento…', { exact: true }).click();
  await expect(page.getByRole('menu')).toContainText('Reemplazar por');
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await expect.poll(async () => (await names(page))[0]).toBe('3 Osc');
  await expect(page.getByRole('dialog', { name: '3 Osc', exact: true })).toBeVisible();
  expect(await on(page, 0)).toEqual(steps);
  await expect(row(page, 0).locator('.track')).toHaveText(track!);
  await expect(row(page, 0)).not.toHaveClass(/empty/);

  await page.waitForTimeout(700);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await names(page))[0]).toBe('Kick');

  await (await menu(page, 0)).getByText('Reemplazar instrumento…', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Equipo MIDI', exact: true }).click();
  await expect(row(page, 0).getByRole('button', { name: 'Equipo MIDI', exact: true })).toBeVisible();
  await (await menu(page, 0)).getByText('Reemplazar instrumento…', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sample', exact: true }).click();
  await expect.poll(async () => (await names(page))[0]).toBe('Sample');
  await expect(row(page, 0)).toHaveClass(/empty/);
  expect(await on(page, 0)).toEqual(steps);
  // Y así se queda al recargar.
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect.poll(async () => (await names(page))[0]).toBe('Sample');
  await expect(row(page, 0)).toHaveClass(/empty/);
});

test('«Asignar a una pista nueva del mixer» la lleva a una libre, con el nombre del canal', async ({ page }) => {
  const used = await page.locator('.channel .track').allTextContents();
  await (await menu(page, 1)).getByText('Asignar a una pista nueva del mixer', { exact: true }).click();
  const track = await row(page, 1).locator('.track').textContent();
  expect(used).not.toContain(track);
  await page.keyboard.press('F9');
  const name = (await names(page))[1];
  await expect(page.locator('.strip').nth(Number(track))).toContainText(name);
});

test('«Fijar arpegio y eco en las notas» escribe lo que suena y los apaga', async ({ page }) => {
  await expect((await menu(page, 0)).getByRole('menuitem', { name: 'Fijar arpegio y eco en las notas' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await fill(page);
  const steps = await on(page, 0);
  await row(page, 0).locator('.name').click();
  const win = page.getByRole('dialog', { name: 'Kick', exact: true });
  await win.getByRole('tab', { name: 'Varios' }).click();
  const echoes = win.getByRole('slider', { name: 'Cuántos ecos' });
  await echoes.focus();
  await page.keyboard.press('ArrowUp');
  await expect(echoes).toHaveAttribute('aria-valuenow', '1');

  await (await menu(page, 0)).getByText('Fijar arpegio y eco en las notas', { exact: true }).click();
  await expect(echoes).toHaveAttribute('aria-valuenow', '0');
  // Cada paso tiene ahora su eco, tres pasos después.
  const echoed = [...new Set([...steps, ...steps.map((s) => (s + 3) % 16)])].sort((a, b) => a - b);
  await expect.poll(() => on(page, 0)).toEqual(echoed);
});
