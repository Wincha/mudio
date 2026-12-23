import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';

const open = async (page: Page, channel: number) => {
  const name = page.locator('.channel').nth(channel).locator('.name');
  const title = await name.textContent();
  await name.click();
  const win = page.getByRole('dialog', { name: title!, exact: true });
  await win.getByRole('tab', { name: 'Varios' }).click();
  return win;
};

test('en «Varios» el arpegiador, el eco y el seguimiento se cambian, se deshacen y van con el proyecto', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const win = await open(page, 0);
  const mode = win.getByRole('button', { name: 'Modo', exact: true });
  await expect(mode).toHaveText('Apagado');
  await mode.click();
  await page.getByRole('menuitemcheckbox', { name: 'Sube y baja', exact: true }).click();
  await expect(mode).toHaveText('Sube y baja');

  const time = win.getByRole('slider', { name: 'Tiempo entre notas del arpegio' });
  await expect(time).toHaveAttribute('aria-valuetext', '1 pasos');
  await time.focus();
  await page.keyboard.press('ArrowDown');
  await expect(time).toHaveAttribute('aria-valuetext', '2/3 pasos');

  const echoes = win.getByRole('slider', { name: 'Cuántos ecos' });
  await expect(echoes).toHaveAttribute('aria-valuetext', 'Ninguno');
  await echoes.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(echoes).toHaveAttribute('aria-valuenow', '2');
  const ping = win.getByRole('button', { name: 'Ping-pong' });
  await ping.click();
  await expect(ping).toHaveAttribute('aria-pressed', 'true');

  const key = win.getByRole('slider', { name: 'Nota que no mueve el balance' });
  await expect(key).toHaveAttribute('aria-valuetext', 'C5');
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+z');
  await expect(ping).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+y');
  await expect(ping).toHaveAttribute('aria-pressed', 'true');

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  const again = await open(page, 0);
  await expect(again.getByRole('button', { name: 'Modo', exact: true })).toHaveText('Sube y baja');
  await expect(again.getByRole('slider', { name: 'Tiempo entre notas del arpegio' })).toHaveAttribute('aria-valuetext', '2/3 pasos');
  await expect(again.getByRole('slider', { name: 'Cuántos ecos' })).toHaveAttribute('aria-valuenow', '2');
  await expect(again.getByRole('button', { name: 'Ping-pong' })).toHaveAttribute('aria-pressed', 'true');
});

test('el canal de un equipo MIDI tiene arpegiador y eco, pero no seguimiento', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Equipo MIDI', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel').nth(4).getByRole('button', { name: 'Equipo MIDI', exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Equipo MIDI' });
  await expect(win.getByRole('button', { name: 'Modo', exact: true })).toBeVisible();
  await expect(win.getByRole('slider', { name: 'Cuántos ecos' })).toBeVisible();
  await expect(win.getByRole('slider', { name: 'Nota que no mueve el balance' })).toHaveCount(0);
});

test('al exportar suenan el arpegio y los ecos', async ({ page }) => {
  await page.goto('/bench.html');
  const result = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample, createSynth } = window.studio;
    const rate = 48000;
    const step = (60 / 130 / 4) * rate;
    /** Cuánto suena cada paso de los ocho primeros. */
    const render = async (noteFx: unknown, notes: number[][]) => {
      const state = defaultProject();
      state.channels[0].synth = createSynth('trio', { ampSustain: 1, ampRelease: 0 });
      (state.channels[0] as { noteFx: unknown }).noteFx = noteFx;
      state.patterns[0].notes = { 1: notes as never };
      const { channels } = await renderProject(state, async () => synthSample(() => 0.5, 1), { pattern: 1, ending: 'cut', sampleRate: rate });
      const data = channels[0];
      const on = data.findIndex((x) => Math.abs(x) > 0.01);
      // Las mitades de cada paso, desde la primera nota y sin sus bordes, donde cae la cola: dónde suena y dónde calla.
      return Array.from({ length: 16 }, (_, half) => {
        let peak = 0;
        for (let i = on + Math.round((half * step) / 2) + 600; i < on + Math.round(((half + 1) * step) / 2) - 600; i++) peak = Math.max(peak, Math.abs(data[i]));
        return peak > 0.01;
      });
    };
    const off = { mode: 'off', time: 1, gate: 0.5, range: 1, repeat: 1 };
    const quiet = { count: 0, feed: 0.5, pan: 0, pitch: 0, time: 3, pingPong: false };
    const tracking = { velocityPan: 0, velocityMid: 0.5, keyPan: 0, keyMid: 60 };
    const chord = [60, 64, 67].map((note) => [0, 4, note, 0, 0.78, 0]);
    return {
      plain: await render({ arp: off, echo: quiet, tracking }, chord),
      arp: await render({ arp: { ...off, mode: 'up' }, echo: quiet, tracking }, chord),
      echo: await render({ arp: off, echo: { ...quiet, count: 1, time: 4 }, tracking }, [[0, 1, 60, 0, 0.78, 0]]),
    };
  });
  // Sin arpegio, el acorde suena los cuatro pasos seguidos.
  expect(result.plain.slice(0, 8)).toEqual(Array(8).fill(true));
  // Con él, cada nota suena medio paso y calla el otro medio.
  expect(result.arp.slice(0, 8)).toEqual([true, false, true, false, true, false, true, false]);
  // La nota de un paso vuelve a sonar cuatro pasos después.
  expect(result.echo.slice(0, 10)).toEqual([true, true, false, false, false, false, false, false, true, true]);
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`el modo más largo del arpegiador cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    const win = await open(page, 0);
    const mode = win.getByRole('button', { name: 'Modo', exact: true });
    await mode.scrollIntoViewIfNeeded();
    await mode.click();
    await page.getByRole('menuitemcheckbox', { name: 'Sube y baja, repite extremos' }).click();
    for (const control of [mode, win.getByRole('button', { name: 'Ping-pong' })]) {
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}

test('con el arpegio puesto, lo que se toca en vivo se arpegia mientras se aguante, y se graba la tecla', async ({ page }) => {
  await page.goto('/bench.html');
  const heard = await page.evaluate(async () => {
    const { Channel, createMaster, createSynth, synthSample } = window.studio;
    const ctx = new AudioContext();
    await ctx.resume();
    const channel = await Channel.create(ctx, '', synthSample(() => 0, 0.1), await createMaster(ctx));
    channel.setSynth(createSynth('trio').params, 'trio');
    channel.setTempo(150);
    let [live, played] = [0, 0];
    channel.onLiveNote = () => { live++; };
    channel.onPlay = () => { played++; };
    channel.noteFx = { ...channel.noteFx, arp: { mode: 'up', time: 1, gate: 0.5, range: 1, repeat: 1 } };
    channel.noteOn(60);
    channel.noteOn(64);
    // Con la hora del audio: recién abierto, tarda en echar a andar.
    const from = ctx.currentTime;
    while (ctx.currentTime < from + 1) await new Promise((done) => setTimeout(done, 10));
    channel.noteOff(60);
    channel.noteOff(64);
    await new Promise((done) => setTimeout(done, 200));
    const count = live;
    await new Promise((done) => setTimeout(done, 400));
    const quiet = live === count;
    channel.dispose();
    await ctx.close();
    return { count, played, quiet };
  });
  // A 150, un paso son 0,1 s.
  expect(heard.count).toBeGreaterThanOrEqual(9);
  expect(heard.count).toBeLessThanOrEqual(13);
  expect(heard).toMatchObject({ played: 2, quiet: true });
});
