import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
});

const meter = (page: Page) => page.getByRole('meter');
const level = async (page: Page) => Number(await meter(page).getAttribute('aria-valuenow'));
const max = (page: Page) => page.locator('.meter-max');

test('el medidor sube con el sonido, baja al callar y recuerda el máximo hasta que se pulsa', async ({ page }) => {
  expect(await level(page)).toBe(-60);
  await expect(max(page)).toHaveText('−∞');
  await page.keyboard.press('KeyZ');
  await expect.poll(() => level(page), { intervals: [10] }).toBeGreaterThan(-20);
  await expect.poll(() => level(page)).toBe(-60);
  await expect(max(page)).toHaveText(/^−\d+\.\d$/);
  await expect(max(page)).not.toHaveClass(/over/);
  await max(page).click();
  await expect(max(page)).toHaveText('−∞');
});

test('avisa al pasar de 0 dB, cuando el limitador tiene que actuar', async ({ page }) => {
  for (let i = 0; i < 4; i++) {
    const volume = page.locator('.channel').nth(i).getByRole('slider', { name: 'Volumen' });
    await volume.focus();
    for (let k = 0; k < 22; k++) await page.keyboard.press('ArrowUp');
    await page.locator('.channel').nth(i).locator('.step').first().click();
  }
  await page.keyboard.press('Space');
  await expect(max(page)).toHaveClass(/over/);
  await expect(max(page)).toHaveText(/^\+\d+\.\d$/);
});

test('cada lado mide lo suyo', async ({ page }) => {
  await page.goto('/bench.html');
  const peaks = await page.evaluate(async () => {
    const ctx = new OfflineAudioContext(2, 4800, 48000);
    const master = await window.studio.createMaster(ctx);
    const seen: number[][] = [];
    // Al medir el nivel van la hora y los dos lados: es lo único que cuenta sin que se le pida más.
    master.link.onReport = (_, numbers) => { if (numbers.length === 3) seen.push([...numbers]); };
    const source = new ConstantSourceNode(ctx, { offset: 0.5 });
    source.connect(new StereoPannerNode(ctx, { pan: -1 })).connect(master);
    source.start();
    await ctx.startRendering();
    await new Promise((r) => setTimeout(r, 100));
    return seen;
  });
  expect(peaks.length).toBeGreaterThan(3);
  const [, left, right] = peaks[1];
  expect(left).toBeCloseTo(0.5, 2);
  expect(right).toBeCloseTo(0, 3);
});
