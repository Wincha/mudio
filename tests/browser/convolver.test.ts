import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('la convolución suena como su sitio, con cola al exportar, y con un archivo, como él', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const rate = 48000;
    const click = synthSample((i) => (i === 0 ? 0.5 : 0), 0.01);
    // Tres ecos, a 0, 100 y 300 ms.
    const echoes = synthSample((i) => (i === 0 ? 1 : i === 4800 ? 0.5 : i === 14400 ? 0.25 : 0), 0.5);
    const render = async (params: Record<string, number>, impulse?: object) => {
      const state = defaultProject();
      const [channel] = state.channels;
      channel.volume = 1;
      state.patterns[0].notes = { [channel.id]: [[0, 0, 60, 0, 0.78, 0]] };
      state.mixer = [{ track: channel.mixerTrack, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }],
        effects: [{ slot: 0, id: 'convolver', on: true, mix: 1, params: { lowCut: 20, ...params }, ...impulse }] }];
      const { channels: [x] } = await renderProject(state, async (id) => (id === 'eco' ? echoes : click), { pattern: 1, ending: 'tail', sampleRate: rate });
      return x;
    };
    const energy = (x: Float32Array, a: number, b: number) => x.subarray(a * rate, b * rate).reduce((s, v) => s + v * v, 0);
    const [room, church] = [await render({ space: 1 }), await render({ space: 4 })];
    const own = await render({ space: 0 }, { impulse: { id: 'eco', name: 'eco.wav', seconds: 0.5 } });
    const top = [...own].map((v, i) => [Math.abs(v), i]).filter(([v]) => v > 0.02).map(([, i]) => i);
    return {
      room: energy(room, 0.5, 1) / energy(room, 0, 0.5), church: energy(church, 0.5, 1) / energy(church, 0, 0.5), churchSeconds: church.length / rate,
      gaps: top.map((i) => i - top[0]), levels: top.map((i) => own[i] / own[top[0]]),
    };
  });
  expect(r.room).toBeLessThan(1e-3);
  expect(r.church).toBeGreaterThan(0.1);
  expect(r.churchSeconds).toBeGreaterThan(3);
  expect(r.gaps).toEqual([0, 4800, 14400]);
  expect(r.levels[1]).toBeCloseTo(0.5, 2);
  expect(r.levels[2]).toBeCloseTo(0.25, 2);
});

const win = (page: Page) => page.getByRole('dialog', { name: /^Reverb por convolución/ });
/** Un wav mono de 16 bits con un golpe y su eco. */
function wav(): Buffer {
  const out = Buffer.alloc(44 + 4000);
  out.write('RIFF', 0);
  out.writeUInt32LE(4036, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(44100, 24);
  out.writeUInt32LE(88200, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(4000, 40);
  out.writeInt16LE(20000, 44);
  return out;
}

test('se elige el sitio, se carga un archivo y va con el proyecto', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.getByRole('button', { name: /^Añadir efecto/ }).first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Reverb por convolución' }).click();
  await expect(win(page)).toBeVisible();
  await expect(win(page).getByRole('button', { name: 'Sitio' })).toHaveText('Sala de conciertos');
  await expect(win(page).locator('.impulse-name')).toHaveText('Sin archivo');
  const chooser = page.waitForEvent('filechooser');
  await win(page).getByRole('button', { name: 'Cargar archivo…' }).click();
  await (await chooser).setFiles({ name: 'cueva.wav', mimeType: 'audio/wav', buffer: wav() });
  await expect(win(page).locator('.impulse-name')).toHaveText('cueva.wav');
  await expect(win(page).getByRole('button', { name: 'Sitio' })).toHaveText('Tu archivo');
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.getByRole('button', { name: 'Reverb por convolución' }).first().click();
  await expect(win(page).locator('.impulse-name')).toHaveText('cueva.wav');
  // Con su archivo, y no como uno que falta.
  await expect(page.locator('.missing-panel')).toHaveCount(0);
});
