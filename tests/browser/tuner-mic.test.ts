import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

// Con un micro de pega que da un La de 440 Hz.
test.skip(({ browserName }) => browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
test.use({
  launchOptions: {
    args: [
      '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${resolve('tests/fixtures/sine.wav')}`,
    ],
  },
});

test('el afinador escucha el micro, y su La es el del tono general', async ({ page }) => {
  await page.goto('/');
  await page.locator('#open-mixer').click();
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Afinador', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Afinador', exact: true });
  const note = win.locator('.tuner-note');
  await expect(note).toHaveText('—');
  await win.getByRole('button', { name: 'Micro' }).click();
  await expect(note).toHaveText('A5');
  await expect(win.locator('.tuner')).toHaveClass(/in-tune/);
  await expect(win.locator('.tuner-status')).toBeHidden();
  const a4 = win.getByRole('slider', { name: 'Afinación' });
  await expect(a4).toHaveAttribute('aria-valuenow', '440');
  // A 441 Hz, el tono general sube 4 centésimas y el mismo La queda 4 por debajo.
  await a4.press('ArrowUp');
  await expect(a4).toHaveAttribute('aria-valuenow', '441');
  const pitch = page.getByRole('slider', { name: 'Tono general' });
  await expect(pitch).toHaveAttribute('aria-valuenow', '4');
  await expect(win.locator('.tuner-reading')).toHaveText(/^440\.\d Hz · −4 ct$/);
  await expect(note).toHaveText('A5');
  // Y al revés: el tono general a cero (clic derecho) devuelve el La a 440.
  await pitch.click({ button: 'right' });
  await expect(a4).toHaveAttribute('aria-valuenow', '440');
  await expect(win.locator('.tuner-reading')).toHaveText(/^440\.\d Hz · ±0 ct$/);
  // Al soltar el micro vuelve a mirar la pista, que no suena.
  await win.getByRole('button', { name: 'Micro' }).click();
  await expect(note).toHaveText('—', { timeout: 10_000 });
});
