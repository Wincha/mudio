import { expect, test, type Locator, type Page } from '@playwright/test';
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

test('una canción sale como partitura, y se elige sin nada que no le toque', async ({ page }) => {
  await page.locator('.channel').first().getByRole('button', { name: 'Paso 1', exact: true }).click();
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  const win = page.getByRole('dialog', { name: /^Exportar/ });
  await expect(win).toBeVisible();
  await win.getByRole('button', { name: 'Qué', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: /patrón/i }).click();
  await win.getByRole('button', { name: 'Formato', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Partitura (MusicXML)' }).click();
  for (const name of ['Al final', 'Precisión']) await expect(win.getByRole('button', { name, exact: true })).toBeHidden();
  await expect(win).toContainText('programa de partituras');
  const download = page.waitForEvent('download');
  await win.locator('button.primary').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.musicxml$/);
  const doc = await readFile(await file.path(), 'utf8');
  expect(doc).toContain('<score-partwise version="4.0">');
  expect(doc.match(/<unpitched>/g)).toHaveLength(1);
});

test('una partitura con letra se abre como canción, y la canta una voz', async ({ page }) => {
  const doc = `<score-partwise><part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list><part id="P1"><measure number="1">
    <attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><lyric><syllabic>single</syllabic><text>sol</text></lyric></note></measure></part></score-partwise>`;
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.items.add(new File([text], 'coro.musicxml'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, doc);
  await expect(page.locator('.channel')).toHaveCount(1);
  expect(await names(page)).toEqual(['Soprano']);
  await expect(page.locator('.playlist .clip')).toHaveCount(1);
  await page.keyboard.press('Space');
  await expect.poll(async () => Number((await page.locator('.playlist .playhead').getAttribute('data-step')))).toBeGreaterThan(2);
  await page.keyboard.press('Space');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['nada'], 'rota.mxl'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('alert')).toContainText('«rota.mxl» no es una partitura');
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

/** Suelta ese archivo encima de algo. */
const dropOn = (target: Locator, bytes: Buffer) => target.evaluate((el, bytes) => {
  const data = new DataTransfer();
  data.items.add(new File([new Uint8Array(bytes)], 'prueba.mid'));
  el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
}, [...bytes]);
const notes = (page: Page) => page.locator('.roll .note').evaluateAll((all) => all.map((e) => Number((e as HTMLElement).dataset.start)).sort((a, b) => a - b));

test('soltado en un canal o en el piano roll, o desde su menú, sus notas entran ahí sin tocar lo demás', async ({ page }) => {
  await dropOn(page.locator('.channel').nth(1), song);
  // Trae dos partes: se elige.
  await expect(page.getByRole('menu')).toContainText('Piano');
  await page.getByRole('menuitem', { name: 'Piano' }).click();
  await expect(page.locator('#hint')).toContainText('«Clap»');
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(page.locator('#bpm')).toHaveValue('130');
  await page.keyboard.press('F7');
  await expect(page.locator('.roll')).toBeVisible();
  await expect.poll(() => notes(page)).toEqual([0, 16]);

  await dropOn(page.locator('.roll'), song);
  await page.getByRole('menuitem', { name: 'Todas juntas' }).click();
  await expect.poll(() => notes(page)).toEqual([0, 0, 4, 16]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => notes(page)).toEqual([0, 16]);

  await page.keyboard.press('F7');
  await page.locator('.channel').nth(2).locator('.name').click({ button: 'right' });
  const picking = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Notas de un archivo MIDI…' }).click();
  await (await picking).setFiles({ name: 'una.mid', mimeType: 'audio/midi', buffer: Buffer.from(writeMidiFile({ title: '', tempos: [], meters: [], parts: [{ name: '', channel: 0, program: 0, notes: [{ start: 2, length: 1, note: 60, velocity: 90 }] }] })) });
  await expect(page.locator('#hint')).toContainText('«Hat»');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('con una guitarra, se puede pedir la tablatura', async ({ page }) => {
  const save = async () => {
    const download = page.waitForEvent('download');
    await win.locator('button.primary').click();
    return readFile(await (await download).path(), 'utf8');
  };
  await page.locator('#add').click();
  await page.getByRole('menu').getByText('Guitar Synth').click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.keyboard.press('Escape');
  await page.locator('.channel').last().getByRole('button', { name: 'Paso 1', exact: true }).click();
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  const win = page.getByRole('dialog', { name: /^Exportar/ });
  await win.getByRole('button', { name: 'Qué', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: /patrón/i }).click();
  await expect(win.getByRole('button', { name: 'Tablatura', exact: true })).toBeHidden();
  await win.getByRole('button', { name: 'Formato', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Partitura (MusicXML)' }).click();
  expect(await save()).toContain('<sign>TAB</sign>');
  await win.getByRole('button', { name: 'Tablatura', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'DADGAD' }).click();
  await win.getByRole('button', { name: 'Cejilla', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: '3', exact: true }).click();
  expect(await save()).toMatch(/<staff-tuning line="6"><tuning-step>D<.*<capo>3<\/capo>/);
  await win.getByRole('button', { name: 'Tablatura', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'No', exact: true }).click();
  await expect(win.getByRole('button', { name: 'Cejilla', exact: true })).toBeHidden();
  expect(await save()).not.toContain('TAB');
});
