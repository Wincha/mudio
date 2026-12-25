import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('lo que suena se graba a un wav, tal como se oye, hasta que se para', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  for (const i of [0, 4, 8, 12]) await page.locator('.channel').first().locator('.step').nth(i).click();
  await page.locator('#record').click();
  await page.getByRole('button', { name: 'Grabar lo que suena a un archivo' }).click();
  await expect(page.locator('#record')).toHaveClass(/taping/);
  await page.locator('#play').click();
  // El tiempo a la vista es el de lo grabado: el sonido puede tardar en arrancar.
  const row = page.locator('.job', { hasText: 'Grabando a un archivo' });
  await expect(row.locator('time')).toHaveText(/^0:0[2-9]$/);
  await page.locator('#stop').click();
  // Sigue aunque se pare la música, y se dice cómo guardarlo.
  await expect(row.getByRole('button', { name: 'Parar y guardar' })).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator('#record').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Parar y guardar lo que suena' }).click();
  const file = await readFile(await (await download).path());
  await expect(page.locator('#hint')).toContainText('Guardado');
  await expect(page.locator('#record')).not.toHaveClass(/taping/);
  await expect(row).toHaveCount(0);
  expect(file.toString('latin1', 0, 4)).toBe('RIFF');
  expect([file.readUInt16LE(22), file.readUInt16LE(34)]).toEqual([2, 24]);
  const [rate, data] = [file.readUInt32LE(24), file.readUInt32LE(40)];
  expect(data).toBeLessThanOrEqual(file.length - 44);
  const seconds = data / 6 / rate;
  expect(seconds).toBeGreaterThanOrEqual(2);
  expect(seconds).toBeLessThan(8);
  let peak = 0;
  for (let at = 44; at + 3 <= 44 + data; at += 3) peak = Math.max(peak, Math.abs(file.readIntLE(at, 3)));
  expect(peak / 8388607).toBeGreaterThan(0.1);
  expect(peak / 8388607).toBeLessThanOrEqual(1);
});
