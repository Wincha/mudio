import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('la tensión curva las envolventes, y al compás siguen el tempo', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    /** El nivel, al empezar cada décima de segundo, de una nota de 8 pasos. */
    const render = async (bpm: number, envelope: object, shape: Record<string, number> = {}) => {
      const state = defaultProject();
      state.bpm = bpm;
      const [a] = state.channels;
      Object.assign(a, { volume: 1, mixerTrack: 1, params: { ...a.params, envelopeOn: 'attack' in envelope, envelope: { ...a.params.envelope, ...envelope }, shape: { ...a.params.shape, ...shape } } });
      state.patterns[0].notes = { [a.id]: [[0, 8, 60, 0, 0.78, 0]] };
      const { channels } = await renderProject(state, async () => synthSample(() => 0.5, 3), { pattern: 1, ending: 'cut', sampleRate: 48000 });
      return Array.from({ length: 9 }, (_, i) => Math.round(channels[0][Math.min(channels[0].length - 1, i * 4800 + 240)] * 200) / 100);
    };
    const rise = { delay: 0, attack: 0.4, hold: 0, decay: 0, sustain: 1, release: 0 };
    return {
      line: await render(150, rise),
      fast: await render(150, { ...rise, attackTension: 1 }),
      slow: await render(150, { ...rise, attackTension: -1 }),
      // Una negra: 0,4 s a 150 y 0,8 s a 75.
      beats: await render(150, { ...rise, attack: 1, tempo: 1 }),
      half: await render(75, { ...rise, attack: 1, tempo: 1 }),
      // Lo mismo en las del filtro, el tono y los demás: aquí, el balance.
      pan: await render(150, {}, { panEnvAmount: 1, panEnvAttack: 1, panEnvSustain: 1, panEnvTempo: 1 }),
      panHalf: await render(75, {}, { panEnvAmount: 1, panEnvAttack: 1, panEnvSustain: 1, panEnvTempo: 1 }),
    };
  });
  const near = (value: number, wanted: number) => expect(Math.abs(value - wanted)).toBeLessThan(0.04);
  near(r.line[2], 0.51);
  expect(r.fast[2]).toBeGreaterThan(0.9);
  expect(r.slow[2]).toBeLessThan(0.1);
  for (const x of [r.line, r.fast, r.slow, r.beats]) near(x[4], 1);
  r.beats.forEach((x, i) => near(x, r.line[i]));
  near(r.half[4], 0.51);
  near(r.half[8], 1);
  for (let i = 0; i < 4; i++) near(r.panHalf[i * 2], r.pan[i]);
  expect(r.pan[3]).not.toBe(r.pan[0]);
});

test('al cambiar el tempo, lo siguiente que suena ya va con el nuevo', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox no sabe parar un cálculo sin conexión');
  await page.goto('/bench.html');
  const [before, after] = await page.evaluate(async () => {
    const { Channel, createMaster, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000 * 2, 48000);
    const channel = await Channel.create(ctx, '', synthSample(() => 0.5, 3), await createMaster(ctx));
    channel.volume = 1;
    channel.setParams({ envelopeOn: true, envelope: { delay: 0, attack: 1, hold: 0, decay: 0, sustain: 1, release: 0, tempo: 1 } });
    channel.setTempo(150);
    void ctx.suspend(0).then(async () => { channel.noteOn(60); await channel.flush(); await ctx.resume(); });
    void ctx.suspend(0.8).then(async () => { channel.noteOff(60); channel.setTempo(75); await channel.flush(); await ctx.resume(); });
    void ctx.suspend(1).then(async () => { channel.noteOn(60); await channel.flush(); await ctx.resume(); });
    const out = (await ctx.startRendering()).getChannelData(0);
    const level = (s: number) => Math.abs(out[Math.round(s * 48000)]);
    return [level(0.2) / level(0.7), level(1.2) / level(0.7)];
  });
  expect(before).toBeGreaterThan(0.45);
  expect(before).toBeLessThan(0.56);
  expect(after).toBeGreaterThan(0.2);
  expect(after).toBeLessThan(0.31);
});

const open = async (page: Page) => {
  const name = page.locator('.channel').nth(2).locator('.name');
  const title = await name.textContent();
  await name.click();
  const win = page.getByRole('dialog', { name: title!, exact: true });
  await win.getByRole('tab', { name: 'Envolvente' }).click();
  return win;
};

test('cada envolvente tiene sus tensiones y su compás, que se ven en la gráfica y se guardan', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  let win = await open(page);
  const tempo = () => win.getByRole('button', { name: 'Al compás' });
  const knob = (name: string) => win.getByRole('slider', { name, exact: true });
  const corners = async () => (await win.locator('.envelope polyline').getAttribute('points'))!.split(' ').length;

  for (const tab of ['Volumen', 'Tono']) {
    await win.getByRole('tab', { name: tab, exact: true }).click();
    const straight = await corners();
    await knob('Tensión de la caída').focus();
    await page.keyboard.press('ArrowUp');
    await expect(knob('Tensión de la caída')).not.toHaveAttribute('aria-valuenow', '0');
    expect(await corners()).toBeGreaterThan(straight);

    await expect(knob('Caída')).toHaveAttribute('aria-valuetext', / m?s$/);
    await tempo().click();
    await expect(tempo()).toHaveAttribute('aria-pressed', 'true');
    await expect(knob('Caída')).toHaveAttribute('aria-valuetext', /pasos?$/);
  }
  const text = await knob('Caída').getAttribute('aria-valuetext');
  await saved(page);
  await reload(page);
  win = await open(page);
  await expect(tempo()).toHaveAttribute('aria-pressed', 'true');
  await win.getByRole('tab', { name: 'Tono', exact: true }).click();
  await expect(tempo()).toHaveAttribute('aria-pressed', 'true');
  await expect(knob('Caída')).toHaveAttribute('aria-valuetext', text!);
  await win.getByRole('tab', { name: 'Corte', exact: true }).click();
  await expect(tempo()).toHaveAttribute('aria-pressed', 'false');
});
