import { expect, test, type Page } from '@playwright/test';
import { saved } from './stored.ts';

const session = (page: Page) => page.getByRole('dialog', { name: /^Músicos de sesión/ });
const row = (page: Page, name: string) => page.locator('.channel').filter({ has: page.getByText(name, { exact: true }) });
/** Los pasos encendidos de un canal, contados desde 1. */
const on = (page: Page, name: string) => row(page, name).locator('.step[aria-pressed=true]')
  .evaluateAll((all) => all.map((e) => Number(e.getAttribute('aria-label')!.replace(/\D/g, ''))));
const player = (page: Page, name: string) => session(page).getByRole('button', { name, exact: true });
async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#pattern').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Músicos de sesión…' }).click();
  await expect(session(page)).toBeVisible();
}

test('los músicos tocan en los canales que ya hay, se traen los que faltan, y «Cancelar» lo deja como estaba', async ({ page }) => {
  await open(page);
  await expect(player(page, 'Bombo')).toHaveText('Kick');
  await expect(player(page, 'Palmas')).toHaveText('Clap');
  await expect(player(page, 'Caja')).toHaveText('Snare');
  await expect(player(page, 'Charles')).toHaveText('Hat');
  await expect(player(page, 'Bajo')).toHaveText('Nadie');
  await expect.poll(() => on(page, 'Kick')).toEqual(expect.arrayContaining([1, 5, 9, 13]));

  await session(page).getByRole('button', { name: 'Traer a los que faltan' }).click();
  await expect(page.locator('.channel')).toHaveCount(8);
  await expect(player(page, 'Bajo')).toHaveText('Bajo');
  await expect(player(page, 'Acordes')).toHaveText('Acordes');
  await expect(player(page, 'Charles abierto')).toHaveText('Charles abierto');
  // El bajo y los acordes duran: no se ven los pasos, sino un resumen de sus notas.
  for (const name of ['Bajo', 'Acordes']) await expect(row(page, name).locator('.step').first()).toBeHidden();
  await expect.poll(() => on(page, 'Charles abierto')).toEqual([3, 7, 11, 15]);

  await session(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(session(page)).toHaveCount(0);
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect.poll(() => on(page, 'Kick')).toEqual([]);
});

test('también se les llama desde «+», que es donde se busca quien toque', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Añadir canal' }).click();
  await page.getByRole('menuitem', { name: 'Músicos de sesión…' }).click();
  await expect(session(page)).toBeVisible();
  await expect.poll(() => on(page, 'Kick')).toEqual(expect.arrayContaining([1, 5, 9, 13]));
});

test('cambia el estilo, se quita a uno, y aceptar es un solo paso del historial que se guarda', async ({ page }) => {
  await open(page);
  await player(page, 'Estilo').click();
  await page.getByRole('menuitemcheckbox', { name: 'Reggaeton' }).click();
  await expect(session(page)).toContainText('94 BPM');
  await expect.poll(() => on(page, 'Snare')).toEqual([4, 7, 12, 15]);
  await player(page, 'Bajo').click();
  await page.getByRole('menuitemcheckbox', { name: 'Canal nuevo' }).click();
  await expect(player(page, 'Bajo')).toHaveText('Bajo');
  // Quien se va recupera lo suyo.
  await player(page, 'Charles').click();
  await page.getByRole('menuitemcheckbox', { name: 'Nadie' }).click();
  await expect.poll(() => on(page, 'Hat')).toEqual([]);
  await session(page).getByRole('button', { name: 'Aceptar' }).click();

  await saved(page);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect.poll(() => on(page, 'Snare')).toEqual([4, 7, 12, 15]);
});

test('lo que ya está escrito no se toca por abrir a los músicos, y cerrar con la equis lo devuelve', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  for (const step of [1, 6]) await row(page, 'Kick').locator('.step').nth(step).click();
  await page.locator('#pattern').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Músicos de sesión…' }).click();
  await expect(session(page)).toContainText('sigue igual');
  expect(await on(page, 'Kick')).toEqual([2, 7]);
  await expect(session(page).getByRole('slider', { name: 'Compases' })).toHaveAttribute('aria-valuenow', '1');

  await player(page, 'Estilo').click();
  await page.getByRole('menuitemcheckbox', { name: 'Techno' }).click();
  await expect.poll(() => on(page, 'Kick')).toEqual(expect.arrayContaining([1, 5, 9, 13]));
  await expect(session(page)).not.toContainText('sigue igual');
  await session(page).getByRole('button', { name: 'Cerrar' }).click();
  await expect.poll(() => on(page, 'Kick')).toEqual([2, 7]);
});

test('aceptar es un solo paso de deshacer', async ({ page }) => {
  await open(page);
  await session(page).getByRole('button', { name: 'Traer a los que faltan' }).click();
  await expect(player(page, 'Acordes')).toHaveText('Acordes');
  await session(page).getByRole('button', { name: 'Aceptar' }).click();
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect.poll(() => on(page, 'Kick')).toEqual([]);
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`los músicos caben en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    for (const control of [player(page, 'Estilo'), player(page, 'Bajo'), player(page, 'Acordes'), session(page).getByRole('slider', { name: 'Semilla' }),
      session(page).getByRole('button', { name: 'Traer a los que faltan' }), session(page).getByRole('button', { name: 'Aceptar' })]) {
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}

test('foto', async ({ page }) => {
  test.skip(!process.env.SHOT, 'Solo a mano');
  await open(page);
  await session(page).getByRole('button', { name: 'Traer a los que faltan' }).click();
  await expect(player(page, 'Acordes')).toHaveText('Acordes');
  await page.screenshot({ path: process.env.SHOT });
});
