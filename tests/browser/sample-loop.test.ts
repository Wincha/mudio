import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';

test('el bucle dura lo que la nota, y después suena el resto; en lo exportado también', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    /** Nivel en cada décima de segundo, a la mitad. El sample sube de 0 a 0,8 en ocho décimas. */
    const render = async (params: object, length: number, ending: 'tail' | 'cut' = 'tail') => {
      const state = defaultProject();
      state.bpm = 150; // Un paso, 0,1 s.
      const [a] = state.channels;
      Object.assign(a, { volume: 1, mixerTrack: 1, params: { ...a.params, ...params } });
      state.patterns[0].notes = { [a.id]: [[0, length, 60, 0, 0.78, 0]] };
      const sample = async () => synthSample((i) => (Math.floor(i / 4800) + 1) / 10, 0.8);
      const { channels: [x] } = await renderProject(state, sample, { pattern: 1, ending, sampleRate: 48000 });
      return Array.from({ length: 24 }, (_, i) => Math.round((x[i * 4800 + 2400] ?? 0) * 10));
    };
    const loop = { loop: 'forward', loopStart: 0.2, loopEnd: 0.4 };
    return {
      step: await render(loop, 0),
      held: await render(loop, 10),
      pingPong: await render({ ...loop, loop: 'pingPong', loopEnd: 0.5 }, 12),
      envelope: await render({ ...loop, envelopeOn: true, envelope: { delay: 0, attack: 0, hold: 0, decay: 0, sustain: 1, release: 0.01 } }, 10),
      // La nota acaba con el patrón: lo que le queda sale en la cola.
      last: await render(loop, 16),
      off: await render({ ...loop, loop: 'off' }, 10),
    };
  });
  const pad = (...x: number[]) => [...x, ...Array(24).fill(0)].slice(0, 24);
  expect(r.step).toEqual(pad(1, 2, 3, 4, 5, 6, 7, 8));
  expect(r.held).toEqual(pad(1, 2, 3, 4, 3, 4, 3, 4, 3, 4, 5, 6, 7, 8));
  // 3-4-5 y vuelta: al soltar llega al inicio y sale hacia delante.
  expect(r.pingPong.slice(0, 8)).toEqual([1, 2, 3, 4, 5, 5, 4, 3]);
  expect(r.envelope).toEqual(pad(1, 2, 3, 4, 3, 4, 3, 4, 3, 4));
  expect(r.last).toEqual(pad(1, 2, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4, 5, 6, 7, 8));
  expect(r.off).toEqual(r.step);
});

test('tocando en vivo, el bucle se enciende y se apaga con la nota sonando', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Sin OfflineAudioContext.suspend');
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, synthSample } = window.studio;
    const run = async (seconds: number, act: (c: Awaited<ReturnType<typeof Channel.create>>, at: number) => void) => {
      const ctx = new OfflineAudioContext(2, 48000 * seconds, 48000);
      const channel = await Channel.create(ctx, '', synthSample(() => 0.5, 0.5), await createMaster(ctx));
      channel.volume = 1;
      channel.setParams({ loop: 'forward' });
      for (const at of [0.25, 1.5]) void ctx.suspend(at).then(async () => {
        act(channel, at);
        await channel.flush();
        await ctx.resume();
      });
      channel.noteOn(60);
      await channel.flush();
      const x = (await ctx.startRendering()).getChannelData(0);
      return [0.4, 1.4, 1.9, 2.3].map((s) => Math.round(x[Math.round(s * 48000)] * 10) / 10);
    };
    return {
      held: await run(2.5, () => {}),
      released: await run(2.5, (c, at) => { if (at === 1.5) c.noteOff(60); }),
      off: await run(2.5, (c, at) => { if (at === 0.25) c.setParams({ loop: 'off' }); }),
    };
  });
  expect(r.held).toEqual([0.5, 0.5, 0.5, 0.5]);
  expect(r.released.slice(0, 2)).toEqual([0.5, 0.5]);
  expect(r.released[3]).toBe(0);
  expect(r.off).toEqual([0.5, 0, 0, 0]);
});

const open = async (page: Page, channel = 0) => {
  const name = page.locator('.channel').nth(channel).locator('.name');
  const title = await name.textContent();
  await name.click();
  return page.getByRole('dialog', { name: title!, exact: true });
};
const loopOf = (page: Page) => page.getByRole('group', { name: 'Bucle' });
const pick = async (page: Page, mode: string) => {
  await loopOf(page).getByRole('button', { name: 'Bucle' }).click();
  await page.getByRole('menu').getByText(mode).click();
};

test('se elige en la ventana, sus asas se arrastran en la onda y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const win = await open(page, 1);
  const handles = win.locator('.handle.loop');
  await expect(handles.first()).toBeHidden();
  await expect(loopOf(page).locator('.control.idle')).toHaveCount(3);
  await pick(page, 'Hacia delante');
  await expect(loopOf(page).locator('.control.idle')).toHaveCount(0);
  await expect(handles).toHaveCount(2);
  const wave = (await win.locator('.wave').boundingBox())!;
  for (const [i, to] of [[0, 0.25], [1, 0.6]]) {
    const box = (await handles.nth(i).boundingBox())!;
    await page.mouse.move(box.x + 7, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(wave.x + wave.width * to + (i ? -7 : 7), box.y + box.height / 2, { steps: 3 });
    await page.mouse.up();
  }
  const value = (name: string) => loopOf(page).getByRole('slider', { name }).getAttribute('aria-valuenow').then(Number);
  expect(Math.abs(await value('Inicio del bucle') - 250)).toBeLessThan(8);
  expect(Math.abs(await value('Fin del bucle') - 600)).toBeLessThan(8);
  // El fragmento no se ha tocado.
  await expect(win.getByRole('slider', { name: 'Fin', exact: true })).toHaveAttribute('aria-valuenow', '1000');
  await loopOf(page).getByRole('slider', { name: 'Fundido' }).focus();
  await page.keyboard.press('ArrowUp');
  const kept = [await value('Inicio del bucle'), await value('Fin del bucle'), await value('Fundido')];

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await open(page, 1);
  await expect(loopOf(page).getByRole('button', { name: 'Bucle' })).toHaveText('Hacia delante');
  expect([await value('Inicio del bucle'), await value('Fin del bucle'), await value('Fundido')]).toEqual(kept);
  await pick(page, 'Ida y vuelta');
  await expect(loopOf(page).locator('.control.idle')).toHaveCount(1);
});

test('un wav con puntos de bucle los deja puestos, sin encenderlo, y otro sample los quita', async ({ page }) => {
  /** Un segundo de silencio a 1000 Hz, con el bucle de 250 a 499 si lo lleva. */
  const wav = (looped: boolean) => {
    const pcm = Buffer.alloc(2000 * 8, 1);
    const chunk = (id: string, body: Buffer) => {
      const head = Buffer.from(`${id}....`);
      head.writeUInt32LE(body.length, 4);
      return Buffer.concat([head, body]);
    };
    const words = (...x: number[]) => Buffer.from(new Uint32Array(x).buffer);
    const body = Buffer.concat([
      Buffer.from('WAVE'), chunk('fmt ', words(0x00010001, 8000, 16000, 0x00100002)), chunk('data', pcm),
      ...(looped ? [chunk('smpl', words(0, 0, 125000, 60, 0, 0, 0, 1, 0, 0, 0, 2000, 3999, 0, 0))] : []),
    ]);
    const head = Buffer.from('RIFF....');
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
  };
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await open(page);
  const load = (name: string, looped: boolean) => page.locator('.window .file-button input').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav(looped) });
  const value = (name: string) => loopOf(page).getByRole('slider', { name });
  await load('con.wav', true);
  await expect(page.locator('.file-name')).toHaveText(/con/);
  await expect(value('Inicio del bucle')).toHaveAttribute('aria-valuenow', '250');
  await expect(value('Fin del bucle')).toHaveAttribute('aria-valuenow', '500');
  await expect(loopOf(page).getByRole('button', { name: 'Bucle' })).toHaveText('Sin bucle');
  await pick(page, 'Hacia delante');
  await load('sin.wav', false);
  await expect(page.locator('.file-name')).toHaveText(/sin/);
  await expect(loopOf(page).getByRole('button', { name: 'Bucle' })).toHaveText('Sin bucle');
  await expect(value('Inicio del bucle')).toHaveAttribute('aria-valuenow', '0');
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await open(page);
    await pick(page, 'Hacia delante');
    for (const el of await page.locator('.loop-box, .loop-box [role=slider], .loop-box button, .handle.loop').all()) {
      await el.scrollIntoViewIfNeeded();
      const box = (await el.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}

test('al pulsar la onda suena mientras se mantiene, y no se queda sonando', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const win = await open(page, 1);
  await pick(page, 'Hacia delante');
  const level = () => page.locator('#console [role=meter]').first().getAttribute('aria-valuenow').then(Number);
  const silence = await level();
  const wave = (await win.locator('.wave').boundingBox())!;
  await page.mouse.move(wave.x + wave.width / 2, wave.y + 30);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  expect(await level()).toBeGreaterThan(silence);
  await page.mouse.up();
  await expect.poll(level, { timeout: 4000 }).toBe(silence);
});
