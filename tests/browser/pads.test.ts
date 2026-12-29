import { expect, test, type Page } from '@playwright/test';
import { installFakeMidi } from '../midi/fake-midi.ts';
import { saved } from './stored.ts';

const hit = (page: Page, ...notes: number[]) => page.evaluate((notes) => {
  const { fakeMidi } = window as unknown as { fakeMidi: { play(name: string, ...data: number[]): void } };
  for (const n of notes) {
    fakeMidi.play('Batería', 0x99, n, 110);
    fakeMidi.play('Batería', 0x89, n, 0);
  }
}, notes);
const grip = (page: Page, note: number) => page.evaluate((note) => {
  const { fakeMidi } = window as unknown as { fakeMidi: { play(name: string, ...data: number[]): void } };
  for (const v of [127, 0]) fakeMidi.play('Batería', 0xa9, note, v);
}, note);
const pads = (page: Page) => page.getByRole('dialog', { name: 'Pads y batería' });
const row = (page: Page, name: string) => pads(page).locator('.pads-row').filter({ has: page.getByRole('button', { name, exact: true }) });

async function open(page: Page) {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Batería');`);
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await page.getByRole('dialog', { name: 'Configuración' }).getByRole('button', { name: 'Conectar' }).click();
  await expect(page.getByRole('dialog', { name: 'Configuración' }).locator('.midi-device')).toHaveCount(1);
  await page.keyboard.press('Escape');
}
const menu = async (page: Page, channel: number) => {
  await page.locator('.channel').nth(channel).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Tocar con un pad o una batería…' }).or(page.getByRole('menuitemcheckbox', { name: 'Tocar con un pad o una batería…' })).click();
};

test('una batería toca cada canal con su parche: se golpea para elegirlo, se reparte por General MIDI y se graba en pasos', async ({ page }) => {
  await open(page);
  await menu(page, 3);
  await expect(pads(page)).toContainText('Snare');
  await hit(page, 31);
  await expect(row(page, 'Snare').locator('.pads-note')).toHaveText([/31/]);
  // El mismo parche, para otro canal: deja el de antes.
  await pads(page).getByRole('button', { name: 'Clap', exact: true }).click();
  await hit(page, 31);
  await expect(row(page, 'Snare').locator('.pads-note')).toHaveCount(0);
  await expect(row(page, 'Clap').locator('.pads-note')).toHaveText([/31/]);
  await page.locator('#undo').click();
  await expect(row(page, 'Snare').locator('.pads-note')).toHaveText([/31/]);
  await pads(page).getByRole('button', { name: 'Repartir según General MIDI' }).click();
  await expect(row(page, 'Snare').locator('.pads-note')).toHaveText([/37/, /38/, /40/]);
  await expect(row(page, 'Kick').locator('.pads-note')).toHaveText([/35/, /36/]);
  await page.screenshot({ path: test.info().outputPath('pads.png') });
  await pads(page).getByRole('button', { name: 'Cerrar' }).click();

  // Al volver siguen ahí, y también el permiso.
  await saved(page);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  // Tocado sin grabar, se recupera: un paso en cada canal, aunque el elegido sea otro.
  await page.locator('.channel').nth(1).locator('.name').click();
  await hit(page, 36, 38, 42);
  await expect.poll(async () => Number(await page.getByRole('meter').first().getAttribute('aria-valuenow')), { intervals: [20] }).toBeGreaterThan(-40);
  await page.keyboard.press('Alt+Shift+R');
  for (const [channel, steps] of [[0, 1], [1, 0], [2, 1], [3, 1]]) {
    await expect(page.locator('.channel').nth(channel).locator('.step[aria-pressed=true]')).toHaveCount(steps);
  }
});

test('agarrar un plato lo apaga, y se puede volver a golpear', async ({ page }) => {
  await open(page);
  // Diez segundos sonando.
  const rate = 8000;
  const buffer = Buffer.alloc(44 + rate * 20);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + rate * 20, 4);
  buffer.write('WAVEfmt ', 8);
  [[16, 4], [1, 2], [1, 2], [rate, 4], [rate * 2, 4], [2, 2], [16, 2]].reduce((at, [value, bytes]) => buffer.writeUIntLE(value, at, bytes), 16);
  buffer.write('data', 36);
  buffer.writeUInt32LE(rate * 20, 40);
  for (let i = 0; i < rate * 10; i++) buffer.writeInt16LE(Math.round(9000 * Math.sin(i / 3)), 44 + i * 2);
  await page.locator('.channel').nth(3).locator('.name').click();
  await page.locator('.window input[type=file]').first().setInputFiles({ name: 'plato.wav', mimeType: 'audio/wav', buffer });
  await expect(page.locator('.channel').nth(3).locator('.name')).toHaveText('plato');
  await menu(page, 3);
  await hit(page, 49);
  await pads(page).getByRole('button', { name: 'Cerrar' }).click();
  // El elegido es otro: suena por su parche.
  await page.locator('.channel').nth(1).locator('.name').click();
  const level = async () => Number(await page.getByRole('meter').first().getAttribute('aria-valuenow'));
  for (let i = 0; i < 2; i++) {
    await hit(page, 49);
    await page.waitForTimeout(1000);
    expect(await level()).toBeGreaterThan(-40);
    await grip(page, 49);
    await expect.poll(level, { timeout: 4000 }).toBeLessThan(-50);
  }
});
