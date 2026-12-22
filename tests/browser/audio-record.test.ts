import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

test.use({
  launchOptions: async ({ browserName }, use) => use(browserName === 'chromium' ? {
    args: [
      '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${resolve('tests/fixtures/sine.wav')}`,
    ],
  } : { firefoxUserPrefs: { 'media.autoplay.default': 0 } }),
});

test('lo que entra llega entero, con el frame en el que entró', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { createMaster, Mixer } = window.studio;
    const ctx = new OfflineAudioContext(2, 12000, 48000);
    const master = await createMaster(ctx);
    const mixer = new Mixer(master);
    // Una rampa en el lado izquierdo: lo que vale cada muestra dice cuál es.
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: 12000, sampleRate: 48000 });
    buffer.getChannelData(0).forEach((_, i, x) => { x[i] = i / 16384; });
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(master, 0, 1);
    source.start();
    const got: { frame: number; sides: Float32Array[] }[] = [];
    const end = mixer.capture((chunk) => got.push(chunk));
    await mixer.flush();
    await ctx.startRendering();
    // Lo último llega al terminar. Un contexto acabado ya no contesta: basta con lo que mandó.
    void end();
    await new Promise((done) => setTimeout(done, 100));
    const right = got.every(({ frame, sides: [l, r] }) => l.every((x, i) => Math.abs(x * 16384 - (frame + i < 12000 ? frame + i : 0)) < 0.01) && r.every((x) => x === 0));
    const next = got.every((c, i) => i === 0 || c.frame === got[i - 1].frame + got[i - 1].sides[0].length);
    return { count: got.length, right, next, first: got[0].frame };
  });
  expect(r).toEqual({ count: expect.any(Number), right: true, next: true, first: 0 });
  expect(r.count).toBeGreaterThan(1);
});

const chooseInput = async (page: Page) => {
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(2).locator('.strip-name').click();
  await page.getByRole('button', { name: 'Entrada' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Lado izquierdo' }).click();
  await page.locator('#open-mixer').click();
};
const start = async (page: Page) => {
  await page.locator('#record').click();
  const panel = page.getByRole('dialog', { name: 'Grabar' });
  await panel.getByRole('button', { name: 'Audio de entrada' }).click();
  await panel.getByRole('checkbox', { name: /Cuenta atrás/ }).setChecked(false);
  await panel.getByRole('button', { name: 'Empezar a grabar' }).click();
};

test('sin ninguna pista con entrada se explica qué falta, y no graba', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await start(page);
  await expect(page.locator('#hint')).toContainText('Elige una entrada');
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'false');
});

test('grabar el micro deja un clip de audio en el playlist, en su canal y por su pista', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await chooseInput(page);
  await start(page);
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Space');
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect(page.locator('.channel .name').nth(4)).toHaveText('Grabación 1');
  await page.getByRole('button', { name: 'Playlist' }).click();
  const clip = page.getByRole('dialog', { name: 'Playlist' }).locator('.clip');
  await expect(clip).toHaveCount(1);
  const { start: from, length } = await clip.evaluate((e) => (e as HTMLElement).dataset);
  expect(Number(from)).toBe(0);
  // A 130 BPM, 1,5 s son 13 pasos.
  expect(Number(length)).toBeGreaterThan(9);
  expect(Number(length)).toBeLessThan(40);
  // El tono llena la onda: no es una raya.
  const box = await clip.locator('path').evaluate((p) => (p as SVGPathElement).getBBox().height);
  expect(box).toBeGreaterThan(0.1);
  // Se deshace de una vez.
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
});
