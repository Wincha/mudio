import { expect, test } from '@playwright/test';

test('al reproducir, el cabezal del playlist no va hacia atrás aunque el reloj del audio baile', async ({ page }) => {
  // Como en algunos equipos: lo que tarda en oírse cambia un poco de un momento a otro.
  await page.addInitScript(() => {
    // Cada 50 ms, 40 ms más o menos.
    const jitter = () => (Math.floor(performance.now() / 50) % 2) * 0.04;
    Object.defineProperty(AudioContext.prototype, 'outputLatency', { get: jitter });
    const stamp = AudioContext.prototype.getOutputTimestamp;
    AudioContext.prototype.getOutputTimestamp = function () {
      const s = stamp.call(this);
      return { contextTime: (s.contextTime ?? 0) - jitter(), performanceTime: s.performanceTime };
    };
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().getByRole('button', { name: 'Paso 1', exact: true }).click();
  await page.getByRole('button', { name: 'Playlist' }).click();
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  const lanes = playlist.locator('.lanes');
  const box = (await lanes.boundingBox())!;
  const row = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--row')));
  await page.mouse.click(box.x + 4, box.y + row / 2);
  await expect(playlist.locator('.clip')).toHaveCount(1);
  await page.getByRole('button', { name: 'Modo canción' }).click();
  await page.keyboard.press('Space');
  // Dónde está el cabezal en cada fotograma, durante un segundo y medio.
  const steps = await playlist.locator('.playhead').evaluate((head) => new Promise<number[]>((done) => {
    const seen: number[] = [];
    const from = performance.now();
    const look = () => {
      seen.push(Number((head as HTMLElement).dataset.step));
      if (performance.now() - from < 1500) requestAnimationFrame(look);
      else done(seen);
    };
    look();
  }));
  await page.keyboard.press('Space');
  expect(Math.max(...steps)).toBeGreaterThan(4);
  // Solo vuelve atrás al dar la vuelta, al final de la canción (16 pasos).
  const back = steps.flatMap((s, i) => (i > 0 && s < steps[i - 1] && !(steps[i - 1] > 14 && s < 2) ? [[steps[i - 1], s]] : []));
  expect(back).toEqual([]);
});
