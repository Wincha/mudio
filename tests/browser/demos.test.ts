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
    'Última paradaCity pop', 'CircuitoElectro', 'NieblaAmbient', 'Domingo en casaPiano', 'El faro (en inglés)Folk', 'Luces · vídeoTechno',
    'Pista de baile · vídeoDisco', 'Canta conmigo · vídeoPop',
    'TerrazaHouse', 'Tambores de nocheTribal house', 'SótanoTechno', 'RitualTribal techno', 'AutopistaMakina', 'RayadaMakina', 'CorrosivaMakina', 'Domingo por la tardeMakina', 'Nave industrialHard trance',
  ]);

  // Con cambios sin guardar, pregunta antes, como al abrir un archivo.
  await page.locator('.channel').first().locator('.step').nth(5).click();
  await songs(page).getByRole('button', { name: /^Oda a la alegría/ }).click();
  await page.getByRole('button', { name: 'Descartar' }).click();

  await expect(page).toHaveTitle('mudio · Oda a la alegría (Beethoven)');
  expect(await names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Bass', 'Keys', 'Lead']);
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.clip')).toHaveCount(62);
  // Recién abierta no hay nada que deshacer ni que guardar: otra se abre sin preguntar.
  await songs(page).getByRole('button', { name: /^Ácido/ }).click();
  await expect(page).toHaveTitle('mudio · Ácido (original de mudio)');
  expect(await names(page)).toEqual(['Kick', 'Clap', 'Hat', '303', 'Pad']);
  await expect(page.locator('.clip')).toHaveCount(21);

  // Suena: el reloj avanza en modo canción.
  const clock = page.locator('.clock');
  const before = await clock.textContent();
  await page.keyboard.press('Space');
  await expect(clock).not.toHaveText(before!);
  await page.keyboard.press('Space');
});

test('las de vídeo abren el visor con la canción, y en un móvil queda delante', async ({ page }) => {
  if (process.env.SHOT) test.setTimeout(60000);
  const branch = () => songs(page).getByRole('button', { name: 'Canciones de fábrica' });
  await branch().click();
  await songs(page).getByRole('button', { name: /^Pista de baile/ }).click();
  const video = page.getByRole('dialog', { name: 'Vídeo', exact: true });
  await expect(video).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Playlist', exact: true })).toBeVisible();
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');
  const canvas = video.locator('canvas');
  const paint = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const first = await paint();
  await expect.poll(paint).not.toBe(first);
  if (process.env.SHOT) { await page.waitForTimeout(9000); await page.screenshot({ path: process.env.SHOT }); }
  await page.keyboard.press('Space');

  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator('#tab-browser').click();
  if (!(await songs(page).getByRole('button', { name: /^Canta conmigo/ }).isVisible())) await branch().click();
  await songs(page).getByRole('button', { name: /^Canta conmigo/ }).click();
  await expect(page).toHaveTitle(/Canta conmigo/);
  await expect(video).toBeVisible();
  if (process.env.SHOT) { await page.locator('#play').click(); await page.waitForTimeout(12000); await page.screenshot({ path: process.env.SHOT.replace('.png', '-movil.png') }); }
});

test('«El faro» baja su voz grabada, la pone en el playlist y no falta nada', async ({ page }) => {
  await songs(page).getByRole('button', { name: 'Canciones de fábrica' }).click();
  const file = page.waitForResponse((r) => /lighthouse.*\.flac/.test(r.url()));
  await songs(page).getByRole('button', { name: /^El faro/ }).click();
  expect((await file).ok()).toBe(true);
  await expect(page).toHaveTitle(/El faro/);
  expect((await names(page))[0]).toBe('Voice');
  await expect(page.locator('.clip')).toHaveCount(14);
  await expect(page.locator('.channel.missing')).toHaveCount(0);
  // Lo que se decodifica suena, y dura lo que dice.
  const heard = await page.evaluate(async (url) => {
    const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await (await fetch(url)).arrayBuffer());
    return [audio.duration, audio.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0)];
  }, (await file).url());
  expect(heard[0]).toBeCloseTo(45.488, 1);
  expect(heard[1]).toBeGreaterThan(0.5);
});
