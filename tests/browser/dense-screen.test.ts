import { expect, test } from '@playwright/test';

// La densidad de verdad, como en un móvil a toda su resolución: la que finge Playwright no pasa por los límites del navegador.
test.skip(({ browserName }) => browserName !== 'chromium', 'la densidad se le pide a Chromium al abrirlo');
test.use({
  launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=3.75'] },
  viewport: null, deviceScaleFactor: undefined,
});

test('en una pantalla muy densa, el cabezal sigue en su sitio por lejos que vaya la canción', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  expect(await page.evaluate(() => devicePixelRatio)).toBe(3.75);
  await page.getByRole('button', { name: 'Modo canción' }).click();
  await page.keyboard.press('F8');
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  // Se elige en la regla dónde empieza: ahí se pone el cabezal.
  for (const step of [10, 400, 900]) {
    await playlist.locator('.timeline').evaluate((scroll, step) => {
      const ruler = scroll.querySelector<HTMLElement>('.ruler')!;
      const x = step * Number(getComputedStyle(ruler).getPropertyValue('--px'));
      scroll.scrollLeft = x - 40;
      const { left, top } = ruler.getBoundingClientRect();
      const at = { bubbles: true, button: 0, pointerId: 1, clientX: left + x, clientY: top + 5 };
      for (const type of ['pointerdown', 'pointerup']) ruler.dispatchEvent(new PointerEvent(type, at));
    }, step);
    // Va al principio de su compás.
    await expect.poll(async () => Math.abs(Number(await playlist.locator('.playhead').getAttribute('data-step')) - step)).toBeLessThan(17);
    // Lo que diga el cabezal y donde se dibuja, lo mismo.
    const drawn = await playlist.locator('.playhead').evaluate((head) => {
      const lanes = head.closest<HTMLElement>('.lanes')!;
      return Math.abs(head.getBoundingClientRect().left + 1 - lanes.getBoundingClientRect().left
        - Number((head as HTMLElement).dataset.step) * Number(getComputedStyle(lanes).getPropertyValue('--px')));
    });
    expect(drawn).toBeLessThan(1.5);
  }
});
