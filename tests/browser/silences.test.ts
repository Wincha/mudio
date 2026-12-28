import { expect, test, type Page } from '@playwright/test';
import { saved } from './stored.ts';

const RATE = 22050;
/** Diez segundos con un poco de ruido, y se habla de 1 a 3 y de 6 a 8. */
function wav(): Buffer {
  const pcm = Buffer.alloc(10 * RATE * 2);
  for (let i = 0; i < 10 * RATE; i++) {
    const s = i / RATE;
    const x = 0.001 * Math.sin(i * 1.7) + ((s >= 1 && s < 3) || (s >= 6 && s < 8) ? 0.3 * Math.sin(i * 0.1) : 0);
    pcm.writeInt16LE(Math.round(x * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
const first = (page: Page) => page.locator('.channel').first().locator('.name');
const pick = async (page: Page, name: string) => {
  await first(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name }).click();
};
const clips = (page: Page) => page.locator('.playlist .clip');

test('quita las pausas de una grabación, y cancelar las devuelve', async ({ page }) => {
  await page.goto('/');
  await first(page).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Quitar silencios…' })).toBeDisabled();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  await (await chooser).setFiles({ name: 'voz.wav', mimeType: 'audio/wav', buffer: wav() });
  await expect(first(page)).toHaveText('voz');
  await pick(page, 'Poner en el playlist');
  await expect(clips(page)).toHaveCount(1);

  await pick(page, 'Quitar silencios…');
  const window = page.locator('.window', { hasText: 'Cerrar los huecos' });
  await expect(window.getByRole('status')).toHaveText(/Pausas quitadas: 1 \(0:05\)/);
  await expect(clips(page)).toHaveCount(2);
  await window.getByRole('button', { name: 'Cancelar' }).click();
  await expect(clips(page)).toHaveCount(1);

  await pick(page, 'Quitar silencios…');
  await window.getByRole('button', { name: 'Aceptar' }).click();
  await expect(window).toHaveCount(0);
  await expect(clips(page)).toHaveCount(2);
  await saved(page);
  // Un solo paso del historial.
  await page.keyboard.press('Control+z');
  await expect(clips(page)).toHaveCount(1);
});

test('la plantilla de pódcast abre el playlist, en modo canción', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#open-browser').click();
  await page.locator('.file-bar').getByRole('button', { name: 'Nuevo desde una plantilla…' }).click();
  await page.getByRole('menuitem', { name: 'Pódcast' }).click();
  await expect(first(page)).toHaveText('Voice');
  await expect(page.locator('.playlist')).toBeVisible();
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
});
