import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
});

const kick = (page: Page) => page.locator('.channel').first();

test('el canal toca los pasos encendidos en su frame, con volumen, panorama y mute', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Transport, synthSample } = window.studio;
    const render = async (setup: (c: Awaited<ReturnType<typeof Channel.create>>) => void) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const transport = new Transport(ctx, 150);
      const channel = await Channel.create(ctx, 'Pulso', synthSample(() => 0.5, 0.01), ctx.destination);
      channel.setStep(0, true);
      channel.setStep(3, true);
      setup(channel);
      transport.play();
      channel.follow(transport.segment);
      await channel.flush();
      const b = await ctx.startRendering();
      const start = Math.round(transport.segment!.time * 48000);
      const [l, r] = [b.getChannelData(0), b.getChannelData(1)];
      const onsets = [];
      for (let i = 1; i < l.length; i++) if (l[i] + r[i] > 0.01 && l[i - 1] + r[i - 1] <= 0.01) onsets.push(i - start);
      return { onsets, l: l[start + 100], r: r[start + 100] };
    };
    return {
      normal: await render(() => {}),
      left: await render((c) => { c.pan = -1; }),
      mute: await render((c) => { c.muted = true; }),
      muteLive: await render((c) => { c.muted = true; c.noteOn(60, { when: 0.5, duration: 1 }); }),
    };
  });
  expect(r.normal.onsets).toEqual([0, 14400]);
  // 78 % deja margen para mezclar; girar el panorama baja un lado y no sube el otro.
  const level = 0.5 * 0.78 ** 2;
  expect(r.normal.l).toBeCloseTo(level, 4);
  expect(r.normal.r).toBeCloseTo(level, 4);
  expect(r.left.l).toBeCloseTo(level, 4);
  expect(r.left.r).toBe(0);
  expect(r.mute.onsets).toEqual([]);
  expect(r.muteLive.onsets).toHaveLength(1);
});

test('los pasos se encienden, se pintan arrastrando y se borran con el botón derecho', async ({ page }) => {
  const steps = kick(page).locator('.step');
  const on = async () => (await steps.evaluateAll((s) => s.map((b) => b.getAttribute('aria-pressed') === 'true')))
    .flatMap((v, i) => (v ? [i] : []));
  await expect(steps).toHaveCount(16);
  expect(await on()).toEqual([]);
  await steps.nth(0).click();
  await steps.nth(4).hover();
  await page.mouse.down();
  await steps.nth(5).hover();
  await steps.nth(6).hover();
  await page.mouse.up();
  await steps.nth(9).hover();
  expect(await on()).toEqual([0, 4, 5, 6]);
  await steps.nth(5).click({ button: 'right' });
  await steps.nth(0).click();
  expect(await on()).toEqual([4, 6]);
});

test('el piloto silencia, el nombre selecciona y los mandos giran', async ({ page }) => {
  const led = kick(page).locator('.led');
  await expect(led).toHaveAttribute('aria-pressed', 'true');
  await led.click();
  await expect(led).toHaveAttribute('aria-pressed', 'false');
  const second = page.locator('.channel').nth(1);
  await second.locator('.name').click();
  await expect(second).toHaveClass(/selected/);
  await expect(kick(page)).not.toHaveClass(/selected/);
  const volume = kick(page).getByRole('slider', { name: 'Volumen' });
  const box = (await volume.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 8, box.y - 200, { steps: 4 });
  await page.mouse.up();
  await expect(volume).toHaveAttribute('aria-valuenow', '100');
  await volume.dblclick();
  await expect(volume).toHaveAttribute('aria-valuenow', '78');
});

test('la barra espaciadora arranca y para, también tras pulsar un paso', async ({ page }) => {
  await kick(page).locator('.step').nth(0).click();
  const play = page.locator('#play');
  await page.keyboard.press('Space');
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect(kick(page).locator('.step.now')).toHaveCount(1);
  await page.keyboard.press('Space');
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.step.now')).toHaveCount(0);
  await expect(kick(page).locator('.step').nth(0)).toHaveAttribute('aria-pressed', 'true');
});

test('el ritmo no se mueve aunque la página se bloquee medio segundo', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Transport, synthSample } = window.studio;
    const ctx = new AudioContext();
    await ctx.resume();
    const src = `registerProcessor('onsets', class extends AudioWorkletProcessor {
      constructor() { super(); this.quiet = 999; }
      process([input]) {
        (input[0] ?? []).forEach((x, i) => {
          if (Math.abs(x) > 0.01 && this.quiet > 100) this.port.postMessage((currentFrame + i) / sampleRate);
          this.quiet = Math.abs(x) > 0.01 ? 0 : this.quiet + 1;
        });
        return true;
      }
    });`;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    const probe = new AudioWorkletNode(ctx, 'onsets');
    probe.connect(new GainNode(ctx, { gain: 0 })).connect(ctx.destination);
    const onsets: number[] = [];
    probe.port.onmessage = ({ data }) => onsets.push(data);
    const transport = new Transport(ctx, 150);
    const channel = await Channel.create(ctx, 'Pulso', synthSample(() => 0.5, 0.01), probe);
    for (let i = 0; i < 16; i++) channel.setStep(i, true);
    transport.onSegment = (s) => channel.follow(s);
    transport.play();
    const block = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms); };
    await new Promise((ok) => setTimeout(ok, 100));
    block(500);
    // Con el equipo cargado el dispositivo tarda en arrancar: se espera al reloj de audio, no al del sistema.
    while (ctx.currentTime < transport.segment!.time + 0.8) await new Promise((ok) => setTimeout(ok, 10));
    transport.stop();
    await ctx.close();
    return onsets.slice(1).map((t, i) => t - onsets[i]);
  });
  expect(r.length).toBeGreaterThan(5);
  for (const gap of r) expect(Math.abs(gap - 0.1)).toBeLessThan(0.0001);
});

test('los cuatro canales a la vez no saturan la salida, ni con un mando a tope', async ({ page }) => {
  await page.goto('/bench.html');
  const peaks = await page.evaluate(async () => {
    const { Channel, Transport, createKit, createMaster } = window.studio;
    const render = async (volume?: number) => {
      const ctx = new OfflineAudioContext(2, 96000, 48000);
      const transport = new Transport(ctx, 130);
      const master = await createMaster(ctx);
      const channels = await Promise.all(createKit().map(({ name, sample }) => Channel.create(ctx, name, sample, master)));
      for (const c of channels) for (let i = 0; i < 16; i += 2) c.setStep(i, true);
      if (volume) channels[0].volume = volume;
      channels[0].pan = -1;
      transport.play();
      for (const c of channels) c.follow(transport.segment);
      await Promise.all(channels.map((c) => c.flush()));
      const buffer = await ctx.startRendering();
      return Math.max(...[0, 1].map((ch) => buffer.getChannelData(ch).reduce((m, x) => Math.max(m, Math.abs(x)), 0)));
    };
    return [await render(), await render(1)];
  });
  for (const peak of peaks) {
    expect(peak).toBeGreaterThan(0.5);
    expect(peak).toBeLessThanOrEqual(1);
  }
});

test('los canales se cambian de sitio con el teclado, el menú y arrastrando, y se deshace', async ({ page }) => {
  const names = () => page.locator('.channel .name').allTextContents();
  const name = (text: string) => page.locator('.channel .name', { hasText: text });
  expect(await names()).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  await page.locator('.channel .select').first().click();
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  expect(await names()).toEqual(['Clap', 'Hat', 'Kick', 'Snare']);
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  expect(await names()).toEqual(['Clap', 'Hat', 'Snare', 'Kick']);
  await expect(page.locator('.channel').nth(3)).toHaveClass(/selected/);
  await page.keyboard.press('Alt+ArrowUp');
  await name('Clap').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Bajar en el rack' }).click();
  expect(await names()).toEqual(['Hat', 'Clap', 'Kick', 'Snare']);
  // Arrastrando el nombre. No abre su ventana.
  const [from, to] = [(await name('Snare').boundingBox())!, (await name('Hat').boundingBox())!];
  await page.mouse.move(from.x + 10, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y - 20, { steps: 4 });
  await page.mouse.move(to.x + 12, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(await names()).toEqual(['Snare', 'Hat', 'Clap', 'Kick']);
  await expect(page.locator('.window')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect.poll(names).toEqual(['Hat', 'Clap', 'Kick', 'Snare']);
  await saved(page);
  await reload(page);
  await expect.poll(names).toEqual(['Hat', 'Clap', 'Kick', 'Snare']);
});
