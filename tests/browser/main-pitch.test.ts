import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';

/** Una rampa que sube 1 por segundo, tocada en un paso con el tono general a `cents`: lo que vale a los 50 ms. */
const reached = (page: Page, cents: number, follows: boolean) =>
  page.evaluate(async ({ cents, follows }) => {
    const { Channel, createMaster, synthSample, Transport } = window.studio;
    const ctx = new OfflineAudioContext(2, 38400, 48000);
    const master = await createMaster(ctx);
    const transport = new Transport(ctx, 150);
    const c = await Channel.create(ctx, '', synthSample((i) => i / 48000, 1), master);
    c.volume = 1;
    c.mainPitch = cents;
    c.setParams({ mainPitch: follows });
    c.fineTune = 0;
    c.setStep(0, true);
    transport.play();
    c.follow(transport.segment);
    await c.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    return x[Math.round(transport.segment!.time * 48000) + 2400];
  }, { cents, follows });

test('el tono general mueve los canales que lo siguen, y no los demás', async ({ page }) => {
  await page.goto('/bench.html');
  expect(await reached(page, 0, true)).toBeCloseTo(0.05, 3);
  expect(await reached(page, 1200, true)).toBeCloseTo(0.1, 3);
  expect(await reached(page, -1200, true)).toBeCloseTo(0.025, 3);
  expect(await reached(page, 1200, false)).toBeCloseTo(0.05, 3);
});

test('el mando de la consola y el interruptor del canal se guardan', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const knob = page.getByRole('slider', { name: 'Tono general' });
  await knob.focus();
  await page.keyboard.press('ArrowUp');
  const value = await knob.getAttribute('aria-valuenow');
  expect(Number(value)).toBeGreaterThan(0);
  const name = page.locator('.channel').nth(1).locator('.name');
  await name.click();
  const win = page.getByRole('dialog', { name: 'Clap', exact: true });
  await win.getByRole('tab', { name: 'Envolvente' }).click();
  const follow = win.getByRole('button', { name: 'Tono general' });
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'false');

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(page.getByRole('slider', { name: 'Tono general' })).toHaveAttribute('aria-valuenow', value!);
  await page.locator('.channel').nth(1).locator('.name').click();
  const again = page.getByRole('dialog', { name: 'Clap', exact: true });
  await again.getByRole('tab', { name: 'Envolvente' }).click();
  await expect(again.getByRole('button', { name: 'Tono general' })).toHaveAttribute('aria-pressed', 'false');
});
