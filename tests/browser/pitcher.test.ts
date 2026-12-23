import { expect, test } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('el corrector lleva una voz desafinada a su nota, también al exportar, y sin poner nada la deja', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    // Un La alto por 40 centésimas, con armónicos.
    const sample = async () => synthSample((i) => [1, 2, 3, 4].reduce((sum, k) => sum + Math.sin(2 * Math.PI * 450.3 * k * i / 48000) * 0.25 / k, 0), 1);
    const render = async (params?: Record<string, number>) => {
      const state = defaultProject();
      state.bpm = 120;
      const [c] = state.channels;
      Object.assign(c, { volume: 1, mixerTrack: 1 });
      state.patterns[0].notes = { [c.id]: [[0, 0, 60, 0, 0.78, 0]] };
      state.mixer = params ? [{ track: 1, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [{ slot: 0, id: 'pitcher', on: true, mix: 1, params }] }] : [];
      const { channels: [x] } = await renderProject(state, sample, { pattern: 1, ending: 'cut', sampleRate: 48000 });
      // El fundamental: los cruces por cero de lo grave.
      let [low, last, first, end, n] = [0, 0, 0, 0, 0];
      const poles = [0, 0, 0];
      for (let i = 14400; i < 43200; i++) {
        low = x[i];
        for (let k = 0; k < 3; k++) low = poles[k] += (low - poles[k]) * 0.03;
        if (i > 19200 && last < 0 && low >= 0) {
          const at = i - low / (low - last);
          if (first) n++;
          else first = at;
          end = at;
        }
        last = low;
      }
      return Math.round(n * 48000 / (end - first) * 10) / 10;
    };
    return { plain: await render(), fixed: await render({ retune: 0 }), minor: await render({ retune: 0, key: 1, scale: 1 }), up: await render({ retune: 0, transpose: 12 }) };
  });
  expect(Math.abs(r.plain - 450.3)).toBeLessThan(0.5);
  expect(Math.abs(r.fixed - 440)).toBeLessThan(1);
  // En Do sostenido mayor no hay La: lo más cerca es el La sostenido.
  expect(Math.abs(r.minor - 466.2)).toBeLessThan(1);
  expect(Math.abs(r.up - 880)).toBeLessThan(2);
});

test('se pone en una pista con su tónica y su escala, y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Corrector de tono', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Corrector de tono', exact: true });
  await win.getByRole('button', { name: 'Tónica' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'A', exact: true }).click();
  await win.getByRole('button', { name: 'Escala' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Menor natural' }).click();
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.slot-name', { hasText: 'Corrector de tono' }).click();
  await expect(win.getByRole('button', { name: 'Tónica' })).toHaveText('A');
  await expect(win.getByRole('button', { name: 'Escala' })).toHaveText('Menor natural');
});
