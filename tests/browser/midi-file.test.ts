import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { readMidiFile, writeMidiFile } from '../../src/core/midi/file.ts';

const song = Buffer.from(writeMidiFile({
  title: 'Prueba', tempos: [{ step: 0, bpm: 90 }], meters: [{ step: 0, beats: 4, unit: 4 }],
  parts: [
    { name: 'Piano', channel: 0, program: 0, notes: [{ start: 0, length: 4, note: 60, velocity: 100 }, { start: 16, length: 4, note: 67, velocity: 100 }] },
    { name: '', channel: 9, program: 0, notes: [{ start: 0, length: 1, note: 36, velocity: 100 }, { start: 4, length: 1, note: 38, velocity: 100 }] },
  ],
}));
const names = (page: Page) => page.locator('.channel .name').allTextContents();

test.beforeEach(async ({ page }) => {
  // Con el selector de siempre: el de Chromium no se puede contestar desde un test.
  await page.addInitScript(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker;
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('soltar un archivo MIDI lo abre como una canción, y exportarla en MIDI da las mismas notas', async ({ page }) => {
  await page.evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'prueba.mid'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, [...song]);
  await expect(page.locator('.channel')).toHaveCount(3);
  expect(await names(page)).toEqual(['Piano', 'Kick', 'Snare']);
  await expect(page.locator('#bpm')).toHaveValue('90');
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.playlist .clip')).toHaveCount(3);

  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  const win = page.getByRole('dialog', { name: /^Exportar/ });
  await win.getByRole('button', { name: 'Formato', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'MIDI (solo las notas)' }).click();
  await expect(win.getByRole('button', { name: 'Al final', exact: true })).toBeHidden();
  const download = page.waitForEvent('download');
  await win.locator('button.primary').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('prueba.mid');
  const back = readMidiFile(new Uint8Array(await readFile(await file.path())));
  expect(back.title).toBe('Prueba');
  expect(back.tempos[0].bpm).toBeCloseTo(90, 1);
  expect(back.parts.map((p) => p.notes.map((n) => [n.start, n.note]))).toEqual([[[0, 60], [16, 67]], [[0, 36]], [[4, 38]]]);
});

test('uno que no es MIDI lo dice y no toca lo que había', async ({ page }) => {
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['nada'], 'roto.mid'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('alert')).toContainText('«roto.mid» no es un archivo MIDI con notas');
  await expect(page.locator('.channel')).toHaveCount(4);
});
