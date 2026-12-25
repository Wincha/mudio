import { expect, test } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('un modulador mueve el corte de un sinte, con lo que suena en otra pista, también al exportar', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, createSynth, synthSample } = window.studio;
    const run = async (follows: { source: string; target: string; from: number; to: number }[], params = {}, on = true) => {
      const state = defaultProject();
      state.bpm = 120;
      const [kick, synth] = state.channels;
      // Un golpe largo en la pista 1, de 1 a 2 s, que no sale: solo manda. Y una sierra en la 2.
      Object.assign(kick, { mixerTrack: 1, volume: 1 });
      Object.assign(synth, { mixerTrack: 2, volume: 0.5, synth: createSynth('trio', { level2: 0, level3: 0, cutoff: 200, resonance: 0 }) });
      state.patterns[0].notes = { [kick.id]: [[8, 8, 60, 0, 0.8, 0]], [synth.id]: [[0, 32, 48, 0, 0.8, 0]] };
      state.mixer = [{ track: 1, name: '', volume: 0, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [{ slot: 0, id: 'controller', on, mix: 1, params }] }] as unknown as typeof state.mixer;
      state.follows = follows;
      const sample = synthSample((i) => 0.9 * Math.sin(i * 0.05), 1);
      const { channels: [x] } = await renderProject(state, async () => sample, { pattern: 1, ending: 'cut', sampleRate: 48000 });
      /** Lo agudo que es: lo que cambia de una muestra a otra, sobre su nivel. */
      return (from: number, to: number) => {
        let [move, level] = [0, 0];
        for (let i = Math.round(from * 48000); i < to * 48000; i++) {
          move += Math.abs(x[i] - x[i - 1]);
          level += Math.abs(x[i]);
        }
        return move / level;
      };
    };
    const cutoff = (id: number) => ({ source: 't1.fx0.mix', target: `c${id}.synth.cutoff`, from: 0.3, to: 1 });
    const id = defaultProject().channels[1].id;
    const [still, moved, off] = [await run([]), await run([cutoff(id)]), await run([cutoff(id)], {}, false)];
    const lfo = await run([cutoff(id)], { level: 0, lfo: 1, cycle: 6, shape: 3 });
    return { still: [still(0.5, 0.9), still(1.2, 1.8)], moved: [moved(0.5, 0.9), moved(1.2, 1.8)], off: off(1.2, 1.8), lfo: [lfo(0.2, 1.8), lfo(2.4, 3.8)] };
  });
  expect(r.moved[1]).toBeGreaterThan(r.still[1] * 1.5);
  expect(r.moved[0]).toBeLessThan(r.moved[1] * 0.8);
  // Apagado, el mando se queda en su sitio.
  expect(r.off).toBeCloseTo(r.still[1], 2);
  // Un LFO cuadrado de dos compases: el primero arriba y el segundo abajo, aunque su pista calle.
  expect(r.lfo[0]).toBeGreaterThan(r.lfo[1] * 1.5);
});

test('se elige el mando tocándolo, se quita, y se guarda con el proyecto', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot-name').first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Modulador', exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Modulador', exact: true });
  await win.getByRole('button', { name: 'Mover un mando…' }).click();
  const volume = page.locator('.channel').nth(1).getByRole('slider', { name: 'Volumen' });
  const before = await volume.getAttribute('aria-valuetext');
  await volume.click();
  await expect(volume).toHaveAttribute('aria-valuetext', before!);
  await expect(win.locator('.follow-list li')).toHaveCount(1);
  await expect(win.locator('.follow-list li')).toContainText('Clap');
  await expect(volume).toHaveAttribute('data-follows', '');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // Mientras suena, se ve por dónde va: sin nada que lo mueva, abajo del todo. Al parar, vuelve a su sitio.
  await page.locator('#play').click();
  await expect(volume).toHaveAttribute('aria-valuenow', '0');
  await page.locator('#stop').click();
  await expect(volume).toHaveAttribute('aria-valuetext', before!);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(volume).toHaveAttribute('data-follows', '');
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot-name').first().click();
  await win.getByRole('button', { name: /^Dejar quieto/ }).click();
  await expect(win.locator('.follow-list li')).toHaveCount(0);
  await expect(volume).not.toHaveAttribute('data-follows', '');
  await page.locator('#undo').click();
  await expect(volume).toHaveAttribute('data-follows', '');
});
