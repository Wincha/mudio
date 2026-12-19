import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => 'studio' in window);
});

test('soltar la tecla apaga solo esa nota, con su release', async ({ page }) => {
  const levels = await page.evaluate(async () => {
    const { createInstrument, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 1, 2), { envelope: { release: 0.1 } });
    inst.noteOn(60, { velocity: 0.25 });
    inst.noteOn(64, { velocity: 0.5 });
    await inst.flush();
    const released = ctx.suspend(0.256).then(async () => {
      inst.noteOff(64);
      await inst.flush();
      await ctx.resume();
    });
    const buffer = await ctx.startRendering();
    await released;
    const x = buffer.getChannelData(0);
    return [12000, 12288 + 2400, 12288 + 5000].map((i) => x[i]);
  });
  [0.75, 0.5, 0.25].forEach((want, i) => expect(levels[i]).toBeCloseTo(want, 2));
});

test('nota base, inicio, fin y delay/hold llegan al motor', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const { createInstrument, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const ramp = synthSample((i) => i / 48000, 1);
    const inst = await createInstrument(ctx, ramp, { start: 0.1 });
    inst.setParams({ root: 48, start: 0.25, end: 0.75, envelope: { delay: 0.05, hold: 0.05, decay: 0, sustain: 0.5 } });
    inst.noteOn(60);
    await inst.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    // Una octava por encima de la nota base: avanza dos frames del sample por frame.
    return { delay: x[2000], hold: x[3600], sustain: x[6000], after: x[12001] };
  });
  expect(r.delay).toBe(0);
  expect(r.hold).toBeCloseTo(0.25 + 7200 / 48000, 3);
  expect(r.sustain).toBeCloseTo((0.25 + 12000 / 48000) / 2, 3);
  expect(r.after).toBe(0);
});

test('una nota programada dura lo indicado y no la suelta el teclado', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const { createInstrument, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 24000, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 1, 1), {});
    inst.noteOn(60, { when: 0.1, duration: 0.2 });
    inst.noteOff(60);
    await inst.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    return [x[4799], x[4800], x[14000], x[14600]];
  });
  expect(r).toEqual([0, 1, 1, 0]);
});

test('la página toca y suelta con el teclado', async ({ page }) => {
  await page.evaluate(() => {
    const log: unknown[] = [];
    Object.assign(window, { sent: log });
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
      log.push(message);
      post.call(this, message, options as StructuredSerializeOptions);
    };
  });
  await page.setInputFiles('#file', 'tests/fixtures/sine.wav');
  await expect(page.locator('#log')).toContainText('1.00 s');
  await page.locator('[name=root]').fill('48');
  await page.locator('[name=release]').fill('0.5');
  await page.locator('[name=end]').fill('0.5');
  await page.keyboard.down('x');
  await page.keyboard.up('x');
  const sent = await page.evaluate(() => (window as unknown as { sent: { type: string }[] }).sent
    .filter((m) => ['note', 'off'].includes(m.type)));
  expect(sent).toMatchObject([
    { type: 'note', note: { id: 62, note: 62, root: 48, start: 0, end: 0.5, duration: Infinity, adsr: { release: 0.5 } } },
    { type: 'off', id: 62 },
  ]);
});
