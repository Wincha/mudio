import { expect, test, type Page } from '@playwright/test';

/** Abre el mixer y pone un afinador en la primera ranura de la pista 1, la del canal elegido. */
async function addTuner(page: Page) {
  await page.locator('#open-mixer').click();
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Afinador', { exact: true }).click();
  return page.getByRole('dialog', { name: 'Afinador', exact: true });
}

test('el afinador del mixer enseña la nota de lo que pasa por su ranura y si está afinada', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  // Un La de 440 Hz en el canal del bombo, que va a la pista 1.
  await page.locator('.channel .name').first().click();
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles('tests/fixtures/sine.wav');
  await expect(page.getByRole('dialog', { name: 'sine' })).toBeVisible();
  const win = await addTuner(page);
  const note = win.locator('.tuner-note');
  await expect(note).toHaveText('—');
  // Deja pasar todo: no tiene mezcla.
  await expect(win.getByRole('slider', { name: 'Mezcla' })).toHaveCount(0);
  await expect(win.getByRole('slider', { name: 'Margen' })).toBeVisible();
  await expect(win.getByRole('slider', { name: 'Afinación' })).toHaveAttribute('aria-valuenow', '440');
  await page.keyboard.down('KeyZ');
  await expect(note).toHaveText('A5');
  await expect(win.locator('.tuner')).toHaveClass(/in-tune/);
  const offset = win.getByRole('meter', { name: 'Desvío' });
  // Recién pulsada, media ventana es silencio: la aguja tarda un instante en asentarse.
  await expect.poll(async () => Math.abs(Number(await offset.getAttribute('aria-valuenow')))).toBeLessThan(1);
  await expect(win.locator('.tuner-reading')).toHaveText(/^440\.\d Hz · ±0 ct$/);
  await page.keyboard.up('KeyZ');
  // Calla, y al rato deja de enseñarla.
  await expect(note).toHaveText('—', { timeout: 10_000 });
});

test('sin permiso para el micro, el afinador lo dice y vuelve a la pista', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'));
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const win = await addTuner(page);
  const mic = win.getByRole('button', { name: 'Micro' });
  await mic.click();
  await expect(win.locator('.tuner-status')).toHaveText(/^Sin micro/);
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
  await expect(win.locator('.tuner-status')).toBeHidden();
});
