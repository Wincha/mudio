import { expect, test } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('un sample que sigue el tempo dura lo que le toca, al mismo tono, y su recorte y sus clips van con él', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    // Dos segundos a 440 Hz: cuatro tiempos a 120.
    const sample = async () => synthSample((i) => 0.5 * Math.sin(2 * Math.PI * 440 * i / 48000), 2);
    const hz = (x: Float32Array, from: number, to: number) => {
      let crossings = 0;
      for (let i = Math.round(from * 48000); i < to * 48000; i++) if (x[i - 1] < 0 && x[i] >= 0) crossings++;
      return Math.round(crossings / (to - from));
    };
    const until = (x: Float32Array) => {
      let last = x.length - 1;
      while (last > 0 && Math.abs(x[last]) < 0.01) last--;
      return Math.round(last / 4800) / 10;
    };
    const render = async (bpm: number, more: object = {}, cut: object = {}) => {
      const state = defaultProject();
      state.bpm = bpm;
      const [c] = state.channels;
      Object.assign(c, { volume: 1, stretch: { mode: 'music', time: 1, bpm: 120, shift: 0, ...more } });
      Object.assign(c.params, cut);
      state.patterns[0].notes = { [c.id]: [[0, 0, 60, 0, 0.78, 0]] };
      const { channels: [x] } = await renderProject(state, sample, { pattern: 1, ending: 'tail', sampleRate: 48000 });
      return [until(x), hz(x, 0.3, 0.7)];
    };
    const clips = async (bpm: number) => {
      const state = defaultProject();
      state.bpm = bpm;
      const [c] = state.channels;
      Object.assign(c, { volume: 1, stretch: { mode: 'voice', time: 1, bpm: 120, shift: 0 } });
      state.clips = [{ audio: c.id, seconds: 2 * 120 / bpm, track: 0, start: 0, skip: 1 }];
      const { channels: [x] } = await renderProject(state, sample, { ending: 'cut', sampleRate: 48000 });
      return until(x);
    };
    return {
      same: await render(120), slow: await render(60), fast: await render(240), up: await render(120, { shift: 12 }),
      cut: await render(60, {}, { end: 1 }), clip: [await clips(120), await clips(60)],
    };
  });
  expect(r.same).toEqual([2, 440]);
  expect(r.slow[0]).toBe(4);
  expect(r.fast[0]).toBe(1);
  for (const [, hz] of [r.slow, r.fast]) expect(Math.abs(hz - 440)).toBeLessThan(6);
  expect(r.up[0]).toBe(2);
  expect(Math.abs(r.up[1] - 880)).toBeLessThan(8);
  // La mitad del sample, estirada, son dos segundos; y del clip, lo que queda desde el corte.
  expect(r.cut[0]).toBe(2);
  expect(r.clip).toEqual([1, 2]);
});

test('en la ventana del canal: se enciende, propone su tempo, se deshace y vuelve al recargar', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel .name').first().click();
  const win = page.getByRole('dialog', { name: 'Kick', exact: true });
  const open = async () => win.getByRole('tab', { name: 'Estirar' }).click();
  await open();
  const mode = win.getByRole('button', { name: 'Modo', exact: true });
  await expect(mode).toHaveText('Apagado');
  await mode.click();
  await page.getByRole('menuitemcheckbox', { name: 'Mezcla' }).click();
  await win.getByRole('button', { name: 'Seguir el tempo' }).click();
  const tempo = win.getByRole('slider', { name: 'Su tempo' });
  const guessed = await tempo.getAttribute('aria-valuetext');
  expect(guessed).toMatch(/\d/);
  await win.getByRole('slider', { name: 'Tono', exact: true }).last().press('ArrowUp');
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel .name').first().click();
  await open();
  await expect(mode).toHaveText('Mezcla');
  await expect(tempo).toHaveAttribute('aria-valuetext', guessed!);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await mode.click();
  await page.getByRole('menuitemcheckbox', { name: 'Apagado' }).click();
  await expect(win.getByRole('button', { name: 'Seguir el tempo' })).toHaveAttribute('aria-pressed', 'false');
  await page.setViewportSize({ width: 320, height: 568 });
  await expect.poll(() => win.evaluate((el) => [...el.querySelectorAll('.fx-page:not(.off) *, .fx-tabs *')].filter((e) => (e as HTMLElement).checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
});
