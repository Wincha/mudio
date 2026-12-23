import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';

async function openKick(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel .name').first().click();
  const win = page.getByRole('dialog', { name: 'Kick' });
  await expect(win).toBeVisible();
  return win;
}

test('cada efecto cambia la onda, se deshace, y se guarda con la sesión', async ({ page }) => {
  const win = await openKick(page);
  const info = win.locator('.wave-info');
  await expect(info).toHaveText('mono, 0.45 s');
  await expect(win.getByRole('slider', { name: 'Pogo' })).toBeHidden();
  await win.getByRole('tab', { name: 'Efectos' }).click();
  const pogo = win.getByRole('slider', { name: 'Pogo' });
  await expect(pogo).toHaveAttribute('aria-valuetext', '0 %');
  await pogo.focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowUp');
  await expect(pogo).toHaveAttribute('aria-valuetext', '40 %');
  await expect(info).not.toHaveText('mono, 0.45 s');
  // Otro paso del historial. Para entonces ya se ha calculado con el último valor, y no con uno de en medio.
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  const longer = (await info.textContent())!;
  expect(Number(longer.match(/[\d.]+/)![0])).toBeGreaterThan(0.5);
  await win.getByRole('slider', { name: 'Retardo estéreo' }).focus();
  await page.keyboard.press('ArrowUp');
  await expect(info).toContainText('estéreo');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.locator('#undo').click();
  await expect(info).toHaveText(longer);
  await expect(pogo).toHaveAttribute('aria-valuetext', '40 %');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');

  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel .name').first().click();
  await expect(info).toHaveText(longer);
  await win.getByRole('button', { name: 'Quitar todos' }).click();
  await expect(info).toHaveText('mono, 0.45 s');
});

test('se oye en la nota siguiente, y la que ya sonaba acaba con el suyo', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox no tiene OfflineAudioContext.suspend');
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const c = await Channel.create(ctx, 'P', synthSample(() => 0.25, 0.5), ctx.destination);
    c.volume = 1;
    c.noteOn(60, { when: 0 });
    await c.flush();
    const changed = ctx.suspend(0.256).then(async () => {
      c.setFx({ polarity: 1 });
      await c.ready();
      c.noteOn(60, { when: 0.6 });
      await c.flush();
      await ctx.resume();
    });
    const x = (await ctx.startRendering()).getChannelData(0);
    await changed;
    return [12000, 13000, 23000, 24500, 30000].map((i) => x[i]);
  });
  expect(r).toEqual([0.25, 0.25, 0.25, 0, -0.25]);
});

test('un sample largo entra por trozos y completo', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createInstrument, synthSample, defaultSampleFx, renderSample } = window.studio;
    const ramp = synthSample((i) => i / 480000, 10);
    const ctx = new OfflineAudioContext(2, 48000 * 11, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 1, 0.1));
    inst.setSample({ ...ramp, channels: [ramp.channels[0], ramp.channels[0].map((x) => -x)] });
    inst.noteOn(60, { when: 0 });
    await inst.flush();
    // La nota llega con el sample a medias, así que suena el de antes; otra, ya con todo, el nuevo.
    const buffer = await ctx.startRendering();
    const first = buffer.getChannelData(0)[100];
    const ctx2 = new OfflineAudioContext(2, 48000 * 10, 48000);
    const fx = { ...defaultSampleFx(), reverse: 1 };
    const c = await Channel.create(ctx2, 'P', ramp, ctx2.destination, { fx });
    c.volume = 1;
    c.noteOn(60, { when: 0 });
    await c.flush();
    const x = (await ctx2.startRendering()).getChannelData(0);
    const made = await renderSample(ramp, fx);
    return { first, same: x.every((v, i) => Math.abs(v - made.channels[0][i]) < 1e-6), start: x[0], source: c.source === ramp };
  });
  expect(r.first).toBe(1);
  expect(r.same).toBe(true);
  expect(r.start).toBeCloseTo(1, 4);
  expect(r.source).toBe(true);
});

test('mover un mando muchas veces seguidas acaba en el último valor', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, synthSample, defaultSampleFx, renderSample } = window.studio;
    const ctx = new AudioContext();
    const source = synthSample((i) => Math.sin(i / 20), 1);
    const c = await Channel.create(ctx, 'P', source, ctx.destination);
    for (let i = 1; i <= 50; i++) {
      c.setFx({ pogo: i / 100 });
      if (i % 10 === 0) void c.ready();
      await new Promise((r) => setTimeout(r, 2));
    }
    await c.ready();
    const want = await renderSample(source, { ...defaultSampleFx(), pogo: 0.5 });
    const copy = await c.clone();
    const other = synthSample(() => 0.1, 0.2);
    await c.load('Q', other);
    c.setFx(defaultSampleFx());
    await c.ready();
    return { last: copy.seconds === want.channels[0].length / want.sampleRate, plain: c.sample === other };
  });
  expect(r).toEqual({ last: true, plain: true });
});
