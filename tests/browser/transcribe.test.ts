import { expect, test, type Page } from '@playwright/test';
import { saved } from './stored.ts';

/** Un wav de 16 bits con notas: MIDI, principio y duración, en segundos. */
function wav(notes: [number, number, number][], seconds: number): Buffer {
  const rate = 44100;
  const out = Buffer.alloc(44 + seconds * rate * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(out.length - 44, 40);
  for (const [note, start, length] of notes) for (let i = 0; i < length * rate; i++) {
    const at = 44 + 2 * (Math.round(start * rate) + i);
    const fade = Math.min(1, i / 200, (length * rate - i) / 400);
    out.writeInt16LE(out.readInt16LE(at) + Math.round(7000 * fade * Math.sin((2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * i) / rate)), at);
  }
  return out;
}
async function load(page: Page, buffer: Buffer): Promise<void> {
  await page.locator('.channel .name').first().click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  await (await chooser).setFiles({ name: 'voz.wav', mimeType: 'audio/wav', buffer });
  await expect(page.locator('.channel .name').first()).toHaveText('voz');
}
async function transcribe(page: Page, what: string): Promise<void> {
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pasar a notas…' }).click();
  await page.getByRole('menuitem', { name: what, exact: true }).click();
}
const notes = (page: Page) => page.locator('.roll .note').evaluateAll((all) => all.map((e) => {
  const { start, note } = (e as HTMLElement).dataset;
  return [Math.round(Number(start)), Number(note)];
}).sort((a, b) => a[0] - b[0] || a[1] - b[1]));

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('120');
  await page.locator('#bpm').press('Enter');
});

test('una melodía pasa a un canal nuevo que la toca, en un solo paso de deshacer', async ({ page }) => {
  // A 120, un paso son 0,125 s.
  await load(page, wav([[60, 0, 0.45], [64, 0.5, 0.45], [67, 1, 0.9]], 2));
  await transcribe(page, 'Una melodía, sin acordes');
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect(page.locator('.channel .name').last()).toHaveText('voz (notas)');
  await page.locator('#open-roll').click();
  await expect.poll(() => notes(page)).toEqual([[0, 60], [4, 64], [8, 67]]);
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('unos acordes', async ({ page }) => {
  await load(page, wav([57, 60, 64].map((n): [number, number, number] => [n, 0, 1.9]).concat([53, 57, 60].map((n) => [n, 2, 1.9])), 4));
  await transcribe(page, 'Acordes');
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('#open-roll').click();
  await expect.poll(async () => (await notes(page)).map(([start, note]) => [start, note % 12].join(':')).sort()).toEqual(['0:0', '0:4', '0:9', '16:0', '16:5', '16:9']);
});

test('una batería: cada pieza, a su canal, y las que no suenan no se crean', async ({ page }) => {
  await transcribe(page, 'Una batería');
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect(page.locator('.channel .name').last()).toHaveText('Bombo');
});

test('los acordes, a la regla del playlist donde está su clip', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const second = 60 / 130 * 4;
  await load(page, wav([[48, 0, second], [60, 0, second], [64, 0, second], [67, 0, second], [45, second, second], [60, second, second], [64, second, second], [69, second, second]], Math.ceil(second * 2)));
  await transcribe(page, 'Acordes, a la regla del playlist');
  await expect(page.locator('#hint')).toContainText('2 acordes en la regla');
  await page.locator('#open-playlist').click();
  await expect(page.locator('.marker[data-kind=chord]')).toHaveText(['C', 'Am']);
});
