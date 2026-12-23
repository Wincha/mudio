import { expect, test, type Page } from '@playwright/test';

const win = (page: Page) => page.getByRole('dialog', { name: 'Lanzador' });
const pad = (page: Page, name: string) => win(page).locator('.pad', { hasText: name });
const level = async (page: Page) => Number(await page.getByRole('meter').getAttribute('aria-valuenow'));

/** Dos patrones: el bombo en el primero, y la caja en el segundo. */
async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  const step = (channel: number, n: number) => page.locator('.channel').nth(channel).getByRole('button', { name: `Paso ${n}`, exact: true });
  await step(0, 1).click();
  await page.locator('#pattern-add').click();
  await step(3, 5).click();
  await page.locator('#open-playlist').click();
  await page.getByRole('button', { name: 'Lanzador', exact: true }).click();
  await expect(win(page)).toBeVisible();
}

test('los patrones entran y salen a compás, y lo tocado pasa al playlist en su propia disposición', async ({ page }) => {
  await open(page);
  await expect(win(page).locator('.pad')).toHaveCount(2);
  await expect(win(page).getByRole('button', { name: 'Pasar al playlist' })).toBeDisabled();
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => level(page)).toBeGreaterThan(-30);

  // El segundo espera a su compás, y suenan los dos.
  await pad(page, 'Patrón 2').click();
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', 'queued');
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', 'playing');
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'leaving');
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', '');
  await win(page).getByRole('button', { name: 'Callar todo' }).click();
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', '');
  await expect.poll(() => level(page)).toBeLessThan(-50);

  await win(page).getByRole('button', { name: 'Pasar al playlist' }).click();
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Disposición' })).toHaveText('En directo');
  const clips = await page.locator('.clip').evaluateAll((all) => all.map((e) => ({ track: Number((e as HTMLElement).dataset.track), start: Number((e as HTMLElement).dataset.start) })));
  const of = (track: number) => clips.filter((c) => c.track === track).map((c) => c.start).sort((a, b) => a - b);
  expect(of(0)[0]).toBe(0);
  expect(of(1)[0]).toBeGreaterThanOrEqual(16);
  expect([...of(0), ...of(1)].every((s) => s % 16 === 0)).toBe(true);
  // Cada vuelta, un clip.
  expect(of(1).length).toBeGreaterThanOrEqual(1);
});

test('mientras se lanza no se graba, parar lo calla todo, y reproducir vuelve a lo de siempre', async ({ page }) => {
  await open(page);
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  await page.keyboard.press('Alt+R');
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#stop').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', '');
  await page.locator('#play').click();
  await expect(page.locator('.step.now')).not.toHaveCount(0);
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', '');
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`el lanzador cabe en ${width} × ${height}`, async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await page.setViewportSize({ width, height });
    await page.locator('#tab-playlist').click();
    await page.getByRole('button', { name: 'Lanzador', exact: true }).click();
    for (const control of [pad(page, 'Patrón 1'), win(page).getByRole('button', { name: 'Callar todo' }), win(page).getByRole('button', { name: 'Pasar al playlist' })]) {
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
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  await page.screenshot({ path: process.env.SHOT });
});
