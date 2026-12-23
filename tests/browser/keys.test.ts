import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
};
const notes = (page: Page) => page.locator('.roll .note').evaluateAll((all) => all.map((n) => {
  const { start, length, note } = (n as HTMLElement).dataset;
  return [start, length, note].map(Number);
}));

test('el piano roll se usa entero con el teclado: poner, moverse, elegir, mover, alargar y borrar', async ({ page }) => {
  await open(page);
  await page.locator('.channel').first().locator('.step').nth(4).click();
  await page.locator('#open-roll').click();
  const lanes = page.locator('.roll .lanes');
  await lanes.focus();
  // La primera flecha va a lo que hay.
  await lanes.press('ArrowRight');
  const cursor = page.locator('.roll .grid-cursor');
  await expect(cursor).toBeVisible();
  await expect(cursor).toHaveAttribute('style', /--start: ?4;/);
  await lanes.press('ArrowRight');
  await lanes.press('ArrowUp');
  await lanes.press('Enter');
  await expect.poll(() => notes(page)).toEqual([[4, 0, 60], [5, 4, 61]]);
  await lanes.press('Shift+ArrowRight');
  await lanes.press('Alt+ArrowLeft');
  await expect.poll(() => notes(page)).toEqual([[4, 0, 60], [6, 3, 61]]);
  await lanes.press('Delete');
  await expect.poll(() => notes(page)).toEqual([[4, 0, 60]]);
  await lanes.press('ArrowDown');
  await lanes.press('ArrowLeft');
  await lanes.press('Enter');
  await expect(page.locator('.roll .note.chosen')).toHaveCount(1);
  await lanes.press('Escape');
  await expect(cursor).toBeHidden();
});

test('y el playlist', async ({ page }) => {
  await open(page);
  await page.locator('#open-playlist').click();
  const lanes = page.locator('.playlist .lanes');
  await lanes.focus();
  await lanes.press('ArrowRight');
  await lanes.press('Enter');
  await expect(page.locator('.playlist .clip')).toHaveCount(1);
  await lanes.press('PageDown');
  await lanes.press('Enter');
  await expect(page.locator('.playlist .clip')).toHaveCount(2);
});

test('separar pistas se puede cancelar, y no deja nada', async ({ page }) => {
  await open(page);
  // Un sonido largo, para que dé tiempo.
  const rate = 22050;
  const frames = rate * 60;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + frames * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(8000 * Math.sin(i * 0.05) + ((i * 7919) % 4000) - 2000), 44 + i * 2);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  await (await chooser).setFiles({ name: 'larga.wav', mimeType: 'audio/wav', buffer: wav });
  await expect(page.locator('.channel .name').first()).toHaveText('larga');
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Separar pistas…' }).click();
  await page.getByRole('menuitem').first().click();
  const job = page.locator('.job');
  await expect(job).toContainText('larga');
  await job.getByRole('button', { name: 'Cancelar' }).click();
  await expect(job).toHaveCount(0);
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(page.locator('.notice span')).toHaveCount(0);
});
