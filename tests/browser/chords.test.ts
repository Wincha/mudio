import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });
const notes = (page: Page) => page.locator('.roll .note').evaluateAll((all) => all.map((e) => {
  const { start, note } = (e as HTMLElement).dataset;
  return [Number(start), Number(note)];
}).sort((a, b) => a[0] - b[0] || a[1] - b[1]));

test('los acordes de la canción se ponen en la regla, se ven en el piano roll y guían lo que se escribe', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Playlist' }).click();
  const lanes = (await playlist(page).locator('.lanes').boundingBox())!;
  const ruler = (await playlist(page).locator('.ruler').boundingBox())!;
  const chords = playlist(page).locator('.marker[data-kind=chord]');

  // Uno que no es un acorde se dice, y no se pone.
  await page.mouse.click(lanes.x + 2, ruler.y + 8, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Añadir acorde…' }).click();
  await page.getByLabel('Nombre').fill('Zeta');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(page.getByRole('alert')).toContainText('no es un acorde');
  await expect(chords).toHaveCount(0);
  await expect(page.getByLabel('Nombre')).toHaveValue('Zeta');
  await page.keyboard.press('Escape');

  await page.mouse.click(lanes.x + 2, ruler.y + 8, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Progresión de acordes…' }).click();
  await page.getByRole('menuitem', { name: /^Pop/ }).click();
  await page.getByRole('menuitem', { name: 'A', exact: true }).click();
  await expect(chords).toHaveText(['A', 'E', 'F#m', 'D']);

  // El patrón dura un compás: solo ve el primero.
  await page.keyboard.press('F7');
  const spans = page.locator('.roll .chord-span');
  await expect(spans).toHaveText(['A']);
  await page.getByRole('button', { name: 'Herramientas' }).last().click();
  await page.getByRole('menuitem', { name: 'Escribirlos como notas' }).click();
  const written = await notes(page);
  expect(written).toHaveLength(3);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // La, Do sostenido y Mi, en la inversión que sea.
  expect(written.map(([, n]) => n % 12).sort((a, b) => a - b)).toEqual([1, 4, 9]);

  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Playlist' }).click();
  await expect(chords).toHaveCount(4);
});

test('el generador de melodías sigue los acordes, si se quiere', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Playlist' }).click();
  const lanes = (await playlist(page).locator('.lanes').boundingBox())!;
  const ruler = (await playlist(page).locator('.ruler').boundingBox())!;
  await page.mouse.click(lanes.x + 2, ruler.y + 8, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Añadir acorde…' }).click();
  await page.getByLabel('Nombre').fill('F#m');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await page.keyboard.press('F7');
  await page.getByRole('button', { name: 'Generar una melodía' }).click();
  const follow = page.getByRole('button', { name: 'Seguir los acordes' });
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  const strong = async () => (await notes(page)).filter(([start]) => start % 4 === 0).map(([, n]) => [6, 9, 1].includes(n % 12));
  expect(await strong()).not.toContain(false);
  await follow.click();
  // En Do menor, que es la escala de fábrica, el primer tiempo es un Do.
  await expect.poll(strong).toContain(false);
});
