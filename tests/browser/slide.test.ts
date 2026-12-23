import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('una nota que desliza lleva a su altura lo que suena, en el sampler y en cada instrumento', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/bench.html');
  const heard = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample, createSynth, synthPresets } = window.studio;
    const rate = 48000;
    /** Los semitonos sobre La4 de un trozo, por su periodo. */
    const pitch = (x: Float32Array, from: number) => {
      const part = x.subarray(Math.round(from * rate), Math.round(from * rate) + 4096);
      let [best, at] = [-Infinity, 0];
      const alike = (lag: number) => {
        let [sum, a, b] = [0, 0, 0];
        for (let i = 0; i + lag < part.length; i++) [sum, a, b] = [sum + part[i] * part[i + lag], a + part[i] ** 2, b + part[i + lag] ** 2];
        return sum / Math.sqrt(a * b);
      };
      const all = Array.from({ length: 700 }, (_, lag) => (lag < 60 ? -1 : alike(lag)));
      const top = Math.max(...all);
      for (let lag = 61; lag < 699; lag++) if (all[lag] > 0.93 * top && all[lag] >= all[lag - 1] && all[lag] >= all[lag + 1]) { [best, at] = [all[lag], lag]; break; }
      const bend = all[at - 1] - 2 * best + all[at + 1];
      return 12 * Math.log2(rate / (at + 0.5 * (all[at - 1] - all[at + 1]) / bend) / 440) + 69;
    };
    const preset = (id: 'trio' | 'wave' | 'guitar' | 'voice', name: string) => {
      const params = synthPresets(id).flatMap((g) => g.presets).find((p) => p.name === `${id}.${name}`)!.params;
      return createSynth(id, id === 'voice' ? { ...params, vibrato: 0, breath: 0 } : params);
    };
    const out: Record<string, number[]> = {};
    for (const [name, synth] of Object.entries({ sampler: undefined, trio: createSynth('trio', { level2: 0, level3: 0 }), wave: createSynth('wave'), fm: createSynth('fm', { level2: 0, tracking: 0 }), guitar: preset('guitar', 'steel'), voice: preset('voice', 'soprano') })) {
      const state = defaultProject();
      state.bpm = 120;
      const [channel] = state.channels;
      if (synth) channel.synth = synth;
      // Do5 durante dos segundos; a medio segundo se va a Sol5, en medio.
      state.patterns[0].notes = { [channel.id]: [[0, 16, 60, 0, 0.8, 0], [4, 4, 67, 0, 0.8, 0, 1, '', 1]] };
      const sample = synthSample((i) => 0.4 * Math.sin((2 * Math.PI * 261.63 * i) / rate), 3);
      const { channels: [x] } = await renderProject(state, async () => sample, { pattern: 1, ending: 'cut', sampleRate: rate });
      out[name] = [0.35, 0.7, 1.2].map((t) => pitch(x, t));
    }
    return out;
  });
  for (const [name, [before, middle, after]] of Object.entries(heard)) {
    expect(before, name).toBeCloseTo(60, 0);
    expect(middle, name).toBeGreaterThan(61.5);
    expect(middle, name).toBeLessThan(66);
    expect(after, name).toBeCloseTo(67, 0);
  }
});

const roll = (page: Page) => page.locator('.roll');
const slide = (page: Page) => roll(page).getByRole('button', { name: 'Deslizar', exact: true });

test('con el botón, las notas que se dibujan deslizan, y las elegidas cambian; se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-roll').click();
  const box = (await roll(page).locator('.lanes').boundingBox())!;
  const row = await roll(page).locator('.lanes').evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--row')));
  const height = (note: number) => box.y + (127 - note + 0.5) * row;
  await expect(slide(page)).toHaveAttribute('aria-pressed', 'false');
  await page.mouse.click(box.x + 10, height(62));
  await slide(page).click();
  await expect(slide(page)).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(box.x + 10, height(57));
  await expect(roll(page).locator('.note')).toHaveCount(2);
  await expect(roll(page).locator('.note.slide')).toHaveCount(1);
  // Todas elegidas: con una normal, el botón las pasa todas a deslizar, y otra vez, ninguna.
  await page.keyboard.press('Control+a');
  await expect(slide(page)).toHaveAttribute('aria-pressed', 'false');
  await slide(page).click();
  await expect(roll(page).locator('.note.slide')).toHaveCount(2);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-roll').click();
  await expect(roll(page).locator('.note.slide')).toHaveCount(2);
});
