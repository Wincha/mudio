import { expect, test, type Page } from '@playwright/test';

const panel = (page: Page) => page.locator('.browser');
const songs = (page: Page) => panel(page).locator('section').nth(1);
const names = (page: Page) => page.locator('.channel .name').allTextContents();

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-browser').click();
});

test('las canciones de fábrica van primero entre las canciones y se abren en modo canción, con el playlist', async ({ page }) => {
  const branch = songs(page).getByRole('button', { name: 'Canciones de fábrica' });
  // Antes que las carpetas del usuario y que el botón de añadir una.
  await expect(songs(page).locator('.entry').first()).toHaveText('Canciones de fábrica');
  await branch.click();
  await expect(branch).toHaveAttribute('aria-expanded', 'true');
  // Cada una con su estilo al lado.
  await expect(songs(page).locator('.branch-inside .entry')).toHaveText([
    'Oda a la alegría (Beethoven)House', 'Para Elisa (Beethoven)Hardcore', 'En la gruta del rey de la montaña (Grieg)Makina',
    'Canon en re (Pachelbel)Trance', 'Tocata y fuga en re menor (Bach)Hardstyle', 'Ácido (original de mudio)Acid techno',
    'Gymnopédie nº 1 (Satie)Chillout', 'Tarde de lluvia (original de mudio)Lo-fi', 'Atardecer (original de mudio)Downtempo',
    'Neón (original de mudio)Synthwave',
  ]);

  // Con cambios sin guardar, pregunta antes, como al abrir un archivo.
  await page.locator('.channel').first().locator('.step').nth(5).click();
  await songs(page).getByRole('button', { name: /^Oda a la alegría/ }).click();
  await page.getByRole('button', { name: 'Descartar' }).click();

  await expect(page).toHaveTitle('mudio · Oda a la alegría (Beethoven)');
  expect(await names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Bass', 'Keys', 'Lead']);
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.clip')).toHaveCount(4);
  // Recién abierta no hay nada que deshacer ni que guardar: otra se abre sin preguntar.
  await songs(page).getByRole('button', { name: /^Ácido/ }).click();
  await expect(page).toHaveTitle('mudio · Ácido (original de mudio)');
  expect(await names(page)).toEqual(['Kick', 'Clap', 'Hat', '303', 'Pad']);
  await expect(page.locator('.clip')).toHaveCount(6);

  // Suena: el reloj avanza en modo canción.
  const clock = page.locator('.clock');
  const before = await clock.textContent();
  await page.keyboard.press('Space');
  await expect(clock).not.toHaveText(before!);
  await page.keyboard.press('Space');
});
