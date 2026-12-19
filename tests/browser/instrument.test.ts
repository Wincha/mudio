import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => 'studio' in window);
});

test('soltar la tecla apaga solo esa nota, con su release', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox no tiene OfflineAudioContext.suspend');
  const levels = await page.evaluate(async () => {
    const { createInstrument, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 1, 2), { envelopeOn: true, envelope: { attack: 0, hold: 0, decay: 0, sustain: 1, release: 0.1 } });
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
    inst.setParams({ root: 48, start: 0.25, end: 0.75, envelopeOn: true, envelope: { delay: 0.05, attack: 0, hold: 0.05, decay: 0, sustain: 0.5 } });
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
    return [x[4799], x[4800], x[14000], x[15000]];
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
  await page.locator('.channel .name').first().click();
  const win = page.getByRole('dialog');
  await win.locator('input[type=file]').setInputFiles('tests/fixtures/sine.wav');
  await expect(page.getByRole('dialog', { name: 'sine' })).toBeVisible();
  // Sin envolvente, soltar no envía nada; con ella, sí.
  await page.keyboard.press('z');
  await win.getByRole('tab', { name: 'Envolvente' }).click();
  await win.getByRole('button', { name: 'Envolvente de volumen' }).click();
  await page.keyboard.down('x');
  await page.keyboard.up('x');
  const sent = await page.evaluate(() => (window as unknown as { sent: { type: string }[] }).sent
    .filter((m) => ['note', 'off'].includes(m.type)));
  expect(sent).toMatchObject([
    { type: 'note', note: { id: 60 } },
    { type: 'note', note: { id: 62, note: 62, root: 60, start: 0, end: Infinity, duration: Infinity, adsr: { release: 0.1 } } },
    { type: 'off', id: 62 },
  ]);
});

for (const action of ['mover el inicio', 'cerrar el instrumento'] as const) {
  test(`${action} no corta en seco lo que suena`, async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox no tiene OfflineAudioContext.suspend');
    const r = await page.evaluate(async (action) => {
      const { createInstrument, synthSample } = window.studio;
      const ctx = new OfflineAudioContext(2, 24000, 48000);
      const inst = await createInstrument(ctx, synthSample(() => 1, 1));
      inst.noteOn(60);
      await inst.flush();
      void ctx.suspend(0.256).then(async () => {
        if (action === 'mover el inicio') inst.setParams({ start: 0.5 });
        else inst.dispose();
        await inst.flush();
        await ctx.resume();
      });
      const x = (await ctx.startRendering()).getChannelData(0);
      let step = 0;
      for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
      return { step, before: x[12000], after: x[20000] };
    }, action);
    expect(r).toMatchObject({ before: 1, after: action === 'mover el inicio' ? 1 : 0 });
    expect(r.step).toBeLessThan(0.01);
  });
}

test('los cambios se oyen en la nota que ya suena', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox no tiene OfflineAudioContext.suspend');
  const r = await page.evaluate(async () => {
    const { createInstrument, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const inst = await createInstrument(ctx, synthSample((i) => i / 48000, 2));
    inst.noteOn(60);
    await inst.flush();
    void ctx.suspend(0.256).then(async () => {
      inst.setParams({ root: 48, end: 1, envelopeOn: true, envelope: { attack: 0, hold: 0, decay: 0, sustain: 0.5 } });
      await inst.flush();
      await ctx.resume();
    });
    const x = (await ctx.startRendering()).getChannelData(0);
    return [12000, 24000, 32000].map((i) => x[i]);
  });
  // Desde el frame 12288, a doble velocidad, a medio volumen y con fin en 1 s.
  [0.25, (12288 + 2 * 11712) / 48000 / 2, 0].forEach((want, i) => expect(r[i]).toBeCloseTo(want, 3));
});

test('mover inicio y fin no vuelve a enviar el PCM', async ({ page }) => {
  const types = await page.evaluate(async () => {
    const { createInstrument, synthSample } = window.studio;
    const inst = await createInstrument(new OfflineAudioContext(2, 128, 48000), synthSample(() => 1, 1));
    const sent: string[] = [];
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, message: { type: string }, options?: StructuredSerializeOptions | Transferable[]) {
      sent.push(message.type);
      post.call(this, message, options as StructuredSerializeOptions);
    };
    inst.setParams({ start: 0.2, end: 0.4 });
    inst.noteOn(60);
    return sent;
  });
  expect(types).toEqual(['params', 'note']);
});

test('el botón copia el resultado', async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.title = text; } },
    });
    document.getElementById('log')!.textContent = 'resultado';
  });
  // Al arrancar, la aplicación escribe su propio título.
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.click('#bench summary');
  await page.click('#copy');
  await expect(page).toHaveTitle('resultado');
  await expect(page.locator('#copy')).toHaveText('Copiado');
});

test('en la nota base devuelve el sample idéntico, y silencio absoluto al acabar', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const { createInstrument, synthSample } = window.studio;
    const sample = synthSample((i) => 0.5 * Math.sin(i * 0.05) + 0.4 * Math.sin(i * i), 0.5, 2);
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const inst = await createInstrument(ctx, sample);
    inst.noteOn(60);
    await inst.flush();
    const buffer = await ctx.startRendering();
    let error = 0;
    let tail = 0;
    for (let c = 0; c < 2; c++) {
      buffer.getChannelData(c).forEach((x, i) => {
        if (i < 24000) error = Math.max(error, Math.abs(x - sample.channels[c][i]));
        else tail = Math.max(tail, Math.abs(x));
      });
    }
    return { error, tail };
  });
  expect(r).toEqual({ error: 0, tail: 0 });
});
