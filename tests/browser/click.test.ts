import { expect, test } from '@playwright/test';
import { sent, spyMail } from './mail.ts';

test('la claqueta suena por la izquierda y la canción entera por la derecha', async ({ page }) => {
  await page.goto('/bench.html');
  const [together, apart] = await page.evaluate(() => Promise.all([false, true].map(async (on) => {
    const { Channel, createInstrument, createMaster, Mixer, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 24000, 48000);
    const master = await createMaster(ctx);
    const mixer = new Mixer(master);
    const tone = await Channel.create(ctx, '', synthSample(() => 0.2, 1), master);
    tone.pan = 1;
    const click = await createInstrument(ctx, synthSample(() => 0.25, 1), {}, master);
    click.route(127);
    mixer.splitClick(on);
    tone.noteOn(60);
    click.noteOn(60);
    await new Promise((done) => setTimeout(done, 100));
    const out = await ctx.startRendering();
    return [0, 1].map((side) => out.getChannelData(side)[20000]);
  })));
  // Todo a la derecha.
  expect(together[0]).toBeCloseTo(0, 3);
  expect(together[1]).toBeGreaterThan(0.1);
  expect(apart[0]).toBeCloseTo(0.25, 3);
  expect(apart[1]).toBeCloseTo(together[1] / 2, 3);
});

test('se elige con el metrónomo, y solo separa mientras está encendido', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await spyMail(page);
  await page.locator('#record').click();
  const option = page.getByRole('checkbox', { name: 'Metrónomo a la izquierda y canción a la derecha' });
  await option.check();
  await page.keyboard.press('Escape');
  expect(await sent(page, 'split')).toEqual([]);
  await page.keyboard.press('Control+m');
  await expect(page.locator('#metronome')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await sent(page, 'split')).map((m) => m.mail[0])).toEqual([1]);
  await page.keyboard.press('Control+m');
  await expect.poll(async () => (await sent(page, 'split')).map((m) => m.mail[0])).toEqual([0]);
});
