import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/** Alguien que canta un do sin parar, una octava por debajo del C5 de los pasos, con algún armónico. */
const VOICE = join(tmpdir(), 'mudio-do.wav');
{
  const frames = 48000 * 2;
  const b = Buffer.alloc(44 + frames * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(96000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * 2, 40);
  // 131 vueltas justas por segundo: al repetirse no salta. Es el C4 de la aplicación (130,8 Hz).
  for (let i = 0; i < frames; i++) {
    const w = 2 * Math.PI * 131 * i / 48000;
    b.writeInt16LE(Math.round(9000 * Math.sin(w) + 4000 * Math.sin(2 * w)), 44 + i * 2);
  }
  writeFileSync(VOICE, b);
}

test.skip(({ browserName }) => browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
test.use({
  launchOptions: {
    args: [
      '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${VOICE}`,
    ],
  },
});

test('el karaoke puntúa lo que se canta contra la melodía de un canal, aunque esté silenciado', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const kick = page.locator('.channel').first();
  for (const step of [0, 1, 2, 3, 4, 5, 6, 7]) await kick.locator('.step').nth(step).click();
  await kick.locator('.led').click();
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Karaoke', exact: true }).click();
  await page.locator('.channel .name').nth(4).click();
  await page.locator('.tab-visual').getByRole('button', { name: 'Melodía' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Kick' }).click();
  await page.getByRole('button', { name: 'Ver el vídeo' }).click();
  const score = page.getByRole('button', { name: 'Puntuar' });
  await expect(score).toBeVisible();
  await score.click();
  await expect(score).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(500);
  await page.keyboard.press('Space');
  await expect.poll(async () => Number(await score.getAttribute('data-score'))).toBeGreaterThan(85);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // Al dejar de puntuar se suelta el micro.
  await score.click();
  await expect(score).toHaveAttribute('aria-pressed', 'false');
});
