import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const step = (page: Page, channel: number, i: number) => page.locator('.channel').nth(channel).locator('.step').nth(i);
const list = (page: Page) => page.getByRole('menu', { name: 'Historial' }).getByRole('menuitemcheckbox');
const current = (page: Page) => page.getByRole('menu', { name: 'Historial' }).getByRole('menuitemcheckbox', { checked: true });
/** Cada cambio, un paso: espera a que se haya anotado. */
async function change(page: Page, work: () => Promise<void>): Promise<void> {
  await work();
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
}

test('la lista del historial dice cada paso, con su hora, y salta a cualquiera', async ({ page }) => {
  await change(page, () => step(page, 0, 0).click());
  await change(page, () => step(page, 1, 4).click());
  await change(page, () => step(page, 2, 2).click());

  await page.locator('#undo').click({ button: 'right' });
  await expect(list(page)).toHaveCount(4);
  await expect(list(page).nth(0)).toContainText('Notas de Hat en Patrón 1');
  await expect(list(page).nth(1)).toContainText('Notas de Clap en Patrón 1');
  await expect(list(page).nth(2)).toContainText('Notas de Kick en Patrón 1');
  await expect(list(page).nth(3)).toContainText('Inicio');
  await expect(list(page).nth(0)).toContainText(/\d\d:\d\d:\d\d/);
  await expect(current(page)).toContainText('Hat');

  await list(page).nth(2).click();
  await expect(step(page, 0, 0)).toHaveAttribute('aria-pressed', 'true');
  await expect(step(page, 1, 4)).toHaveAttribute('aria-pressed', 'false');
  await expect(step(page, 2, 2)).toHaveAttribute('aria-pressed', 'false');

  // Desde rehacer, la misma lista; lo deshecho sigue ahí hasta que se cambie otra cosa.
  await page.locator('#redo').click({ button: 'right' });
  await expect(list(page)).toHaveCount(4);
  await expect(current(page)).toContainText('Kick');
  await list(page).nth(0).click();
  await expect(step(page, 2, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#redo')).toBeDisabled();

  await page.keyboard.press('Control+z');
  await expect(step(page, 2, 2)).toHaveAttribute('aria-pressed', 'false');
  await expect(step(page, 1, 4)).toHaveAttribute('aria-pressed', 'true');
});
