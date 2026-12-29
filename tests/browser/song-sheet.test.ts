import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('la letra sale con los acordes encima, se transporta con cejilla, y se guarda', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Karaoke', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Letra y acordes' });
  const text = sheet.locator('pre');
  await page.locator('.lyrics').getByRole('button', { name: 'Con acordes…' }).click();
  await expect(sheet).toContainText('Todavía no hay letra ni acordes');
  await expect(text).toBeHidden();
  await expect(sheet.getByRole('button', { name: 'Copiar' })).toBeDisabled();

  // Lo que se escribe se ve al momento. Por colocar, sin acordes.
  await page.locator('.lyrics').getByRole('textbox').fill('Hola a todo el mundo');
  await expect(text).toContainText('Hola a todo el mundo');
  await expect(sheet).toContainText('Las líneas sin marcar van al final');
  await sheet.getByRole('button', { name: 'Cerrar' }).click();
  // A 130 BPM, el compás dura 1,846 s.
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.lyrics').getByRole('button', { name: 'Abrir .lrc…' }).click();
  await (await chooser).setFiles({ name: 'l.lrc', mimeType: 'text/plain', buffer: Buffer.from('[00:00.00]Hola a todo el mundo\n[00:01.85]Segunda\n') });

  await page.getByRole('button', { name: 'Playlist' }).click();
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  const lanes = (await playlist.locator('.lanes').boundingBox())!;
  const ruler = (await playlist.locator('.ruler').boundingBox())!;
  const menu = () => page.mouse.click(lanes.x + 2, ruler.y + 8, { button: 'right' });
  await menu();
  await page.getByRole('menuitem', { name: 'Progresión de acordes…' }).click();
  await page.getByRole('menuitem', { name: /^Pop/ }).click();
  await page.getByRole('menuitem', { name: 'A', exact: true }).click();
  await menu();
  await page.getByRole('menuitem', { name: 'Hoja con letra y acordes…' }).click();
  await expect(text).toHaveText(/130 BPM\s+A\nHola a todo el mundo\nE/);
  await expect(text).toHaveText(/F#m/);

  await sheet.getByRole('button', { name: 'Cejilla' }).click();
  await page.getByRole('menu').getByText('2', { exact: true }).click();
  await expect(text).toHaveText(/130 BPM · Cejilla 2\s+G\nHola a todo el mundo\nD/);
  await sheet.getByRole('button', { name: 'Transportar' }).click();
  await page.getByRole('menu').getByText('+2', { exact: true }).click();
  await expect(text).toHaveText(/\n\s*A\nHola/);

  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'Guardar ChordPro…' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.cho$/);
  const cho = await readFile(await file.path(), 'utf8');
  expect(cho).toContain('{tempo: 130}\n{capo: 2}');
  expect(cho).toContain('[A]Hola a todo el mundo\n[E][F#m]Segunda [D]');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
