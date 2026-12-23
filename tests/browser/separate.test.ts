import { expect, test, type Page } from '@playwright/test';
import { saved } from './stored.ts';

const RATE = 44100;
/** Una canción de 6 s en mono: una voz con vibrato, golpes de ruido y un bajo; o solo el bajo. */
function wav(all: boolean): Buffer {
  const frames = 6 * RATE;
  const out = Buffer.alloc(44 + frames * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(frames * 2, 40);
  const turn = 2 * Math.PI;
  let seed = 1;
  for (let i = 0; i < frames; i++) {
    const s = i / RATE;
    let x = 0.25 * Math.sin(turn * 65.4 * s);
    if (all) {
      const on = Math.max(0, Math.min(1, (s % 2) / 0.03, (1.5 - (s % 2)) / 0.03));
      const phase = turn * (330 * s + 0.22 * Math.sin(turn * 5.5 * s));
      for (let h = 1; h < 12; h++) x += on * 0.2 * Math.sin(phase * h) / h;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      x += Math.exp(-(s % 0.5) * 60) * (seed / 2 ** 31 - 1) * 0.4;
    }
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2);
  }
  return out;
}
const rows = (page: Page) => page.locator('.channel');
async function load(page: Page, all: boolean): Promise<void> {
  await rows(page).first().locator('.name').click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  await (await chooser).setFiles({ name: 'tema.wav', mimeType: 'audio/wav', buffer: wav(all) });
  await expect(rows(page).first().locator('.name')).toHaveText('tema');
}
async function separate(page: Page, what: string): Promise<void> {
  await rows(page).first().locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Separar pistas…' }).click();
  await page.getByRole('menuitem', { name: what, exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(rows(page)).toHaveCount(4);
});

test('una canción se separa en canales con su clip, por la pista de la original, y se deshace de una vez', async ({ page }) => {
  await load(page, true);
  await separate(page, 'Voz, batería, bajo y lo demás');
  await expect(rows(page)).toHaveCount(8);
  await expect(rows(page).locator('.name')).toHaveText(['tema', 'Clap', 'Hat', 'Snare', 'tema (voz)', 'tema (batería)', 'tema (bajo)', 'tema (lo demás)']);
  await expect(rows(page).first().locator('.led')).toHaveAttribute('aria-pressed', 'false');
  await expect(rows(page).nth(4).locator('.led')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.playlist .clip')).toHaveCount(4);
  await expect(page.locator('#hint')).toContainText('separado en 4 canales');
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).first().locator('.led')).toHaveAttribute('aria-pressed', 'true');
});

test('solo la voz: los canales nuevos tocan los pasos que tenía el original', async ({ page }) => {
  await load(page, true);
  await rows(page).first().getByRole('button', { name: 'Paso 3', exact: true }).click();
  await separate(page, 'La voz y lo demás');
  await expect(rows(page)).toHaveCount(6);
  for (const i of [4, 5]) await expect(rows(page).nth(i).getByRole('button', { name: 'Paso 3', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.playlist')).toHaveCount(0);
});

test('si no hay nada que separar, lo dice y no crea canales; en un instrumento no se puede', async ({ page }) => {
  await load(page, false);
  await separate(page, 'La voz y lo demás');
  await expect(page.locator('#hint')).toContainText('no se distingue nada');
  await expect(rows(page)).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc' }).click();
  await rows(page).nth(4).locator('.name').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Separar pistas…' })).toBeDisabled();
});
