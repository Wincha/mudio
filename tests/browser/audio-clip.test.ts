import { expect, test, type Page } from '@playwright/test';
import { reload, saved, snapToBeats } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});
const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });
const clips = (page: Page) => playlist(page).locator('.clip').evaluateAll((all) => all.map((e) => {
  const { start, length, track } = (e as HTMLElement).dataset;
  return [Number(track), Number(start), Math.round(Number(length) * 100) / 100];
}));
const at = async (page: Page, step: number, track: number) => {
  const lanes = playlist(page).locator('.lanes');
  const box = (await lanes.boundingBox())!;
  const [px, row] = await lanes.evaluate((e) => ['--px', '--row'].map((v) => Number(getComputedStyle(e).getPropertyValue(v))));
  return [box.x + step * px, box.y + (track + 0.5) * row] as const;
};

/** Un wav mono de 16 bits con un tono, de esos segundos. */
function wav(seconds: number): number[] {
  const frames = Math.round(seconds * 8000);
  const b = Buffer.alloc(44 + frames * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) b.writeInt16LE(Math.round(12000 * Math.sin(i / 3)), 44 + i * 2);
  return [...b];
}

test('un sonido soltado en el playlist es un clip de audio en su sitio, se corta, se deshace y vuelve al recargar', async ({ page }) => {
  await page.getByRole('button', { name: 'Playlist' }).click();
  await snapToBeats(page);
  const [x, y] = await at(page, 17, 2);
  await playlist(page).locator('.lanes').evaluate((el, { bytes, x, y }) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'Voz.wav', { type: 'audio/wav' }));
    for (const type of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, { bytes: wav(3), x, y });
  await expect(page.locator('.channel')).toHaveCount(5);
  // A 130 BPM, 3 s son 26 pasos.
  await expect.poll(() => clips(page)).toEqual([[2, 16, 26]]);
  const clip = playlist(page).locator('.clip');
  await expect(clip).toContainText('Voz');
  // El nombre empieza después del tirador del fundido.
  expect(await clip.evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el.querySelector('span')!);
    return text.getBoundingClientRect().left - el.querySelector('.fadeIn')!.getBoundingClientRect().right;
  })).toBeGreaterThanOrEqual(0);
  expect((await clip.locator('path').getAttribute('d'))!.length).toBeGreaterThan(200);
  await expect(playlist(page).locator('.pick.audio')).toHaveText('Voz');

  // Canal y clip son un solo paso del historial.
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
  expect(await clips(page)).toEqual([]);
  await page.keyboard.press('Control+y');
  await expect.poll(() => clips(page)).toEqual([[2, 16, 26]]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  await playlist(page).getByRole('button', { name: /^Cortar/ }).click();
  await page.mouse.click(...await at(page, 24, 2));
  await expect.poll(() => clips(page)).toEqual([[2, 16, 8], [2, 24, 18]]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => clips(page)).toEqual([[2, 16, 26]]);

  // Pulsarlo lo elige: lo siguiente que se dibuja es otro igual.
  await playlist(page).getByRole('button', { name: /^Dibujar/ }).click();
  await page.mouse.click(...await at(page, 20, 2));
  await expect(playlist(page).locator('.pick.audio')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(...await at(page, 1, 5));
  await expect.poll(async () => (await clips(page)).length).toBe(2);
  expect((await clips(page)).map(([track]) => track).sort()).toEqual([2, 5]);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.getByRole('button', { name: 'Playlist' }).click();
  await expect.poll(async () => (await clips(page)).length).toBe(2);
});

test('un canal pasa a clip de audio y queda silenciado, y se deshace de una vez', async ({ page }) => {
  await page.locator('.channel').first().getByRole('button', { name: 'Paso 5', exact: true }).click();
  const freeze = async () => {
    await page.locator('.channel .name').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pasar a clip de audio' }).click();
  };
  await freeze();
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect(page.locator('.channel .name').nth(4)).toHaveText('Kick (audio)');
  await expect(playlist(page).locator('.clip')).toContainText('Kick (audio)');
  expect((await clips(page))[0].slice(0, 2)).toEqual([0, 4]);
  const led = page.locator('.channel').first().locator('.led');
  await expect(led).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(led).toHaveAttribute('aria-pressed', 'true');
  // Uno que no toca nada se queda como está.
  await page.locator('.channel .name').nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pasar a clip de audio' }).click();
  await expect(page.locator('#hint')).toContainText('no suena');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('una pista del mixer pasa a clip de audio por una pista nueva, y calla sus canales', async ({ page }) => {
  const rows = page.locator('.channel');
  await rows.first().getByRole('button', { name: 'Paso 1', exact: true }).click();
  await rows.nth(1).getByRole('button', { name: 'Paso 5', exact: true }).click();
  // El Clap, a la misma pista que el Kick.
  const track = rows.nth(1).getByRole('slider', { name: 'Pista de mixer' });
  await track.press('ArrowDown');
  await expect(track).toHaveAttribute('aria-valuenow', '1');
  await page.locator('#open-mixer').click();
  const strip = page.locator('.strip');
  await strip.nth(1).locator('.strip-name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pasar a clip de audio' }).click();
  await expect(rows).toHaveCount(5);
  await expect(playlist(page).locator('.clip')).toHaveCount(1);
  for (const i of [0, 1]) await expect(rows.nth(i).locator('.led')).toHaveAttribute('aria-pressed', 'false');
  await expect(rows.nth(2).locator('.led')).toHaveAttribute('aria-pressed', 'true');
  // La 2 se quedó libre al cambiar el Clap de pista.
  await expect(rows.nth(4).getByRole('slider', { name: 'Pista de mixer' })).toHaveAttribute('aria-valuenow', '2');
  await expect(strip.nth(2).locator('.strip-name')).toContainText('(audio)');
  // Vacía, no hay nada que pasar.
  await page.locator('#open-mixer').click();
  await page.locator('#open-mixer').click();
  await strip.nth(9).locator('.strip-name').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Pasar a clip de audio' })).toBeDisabled();
});

test('un canal va al playlist desde su menú, y sin sample no puede', async ({ page }) => {
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Poner en el playlist' }).click();
  await expect(playlist(page).locator('.clip')).toContainText('Kick');
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc' }).click();
  await page.locator('.channel .name').nth(4).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Poner en el playlist' })).toBeDisabled();
});

test('un clip suena con su volumen y sus fundidos, y se arrastran en el playlist', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const render = async (more: object, filter = false) => {
      const state = defaultProject();
      state.bpm = 150; // Un paso, 0,1 s.
      const [kick] = state.channels;
      Object.assign(kick, { volume: 1 });
      if (filter) Object.assign(kick.params.shape, { cutoff: 1, filter: 1 });
      state.clips = [{ audio: kick.id, seconds: 1, track: 0, start: 0, ...more }];
      const { channels: [x] } = await renderProject(state, async () => synthSample(() => 0.4, 1), { ending: 'cut', sampleRate: 48000 });
      return [0.02, 0.1, 0.19, 0.5, 0.8, 0.97].map((s) => Number(x[Math.round(s * 48000)].toFixed(3)));
    };
    return { plain: await render({}), faded: await render({ gain: 0.5, fadeIn: 2, fadeOut: 4 }) };
  });
  expect(new Set(r.plain)).toEqual(new Set([0.4]));
  const [start, middle, up, flat, down, end] = r.faded;
  expect(start).toBeLessThan(0.01);
  expect(middle).toBeCloseTo(0.1, 2);
  expect(up).toBeGreaterThan(0.19);
  expect(flat).toBeCloseTo(0.2, 3);
  expect(down).toBeCloseTo(0.1, 2);
  expect(end).toBeLessThan(0.01);
});

test('los tiradores de un clip cambian sus fundidos y su volumen, y se deshacen', async ({ page }) => {
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Poner en el playlist' }).click();
  const clip = playlist(page).locator('.clip');
  // Alargado con el zoom, para que quepan los tiradores.
  for (let i = 0; i < 4 && (await clip.boundingBox())!.width < 60; i++) await playlist(page).getByRole('button', { name: 'Ampliar' }).click();
  const drag = async (which: string, dx: number, dy: number) => {
    const box = (await clip.locator(`.clip-handle.${which}`).boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.down();
    await page.mouse.move(box.x + 4 + dx, box.y + 4 + dy, { steps: 3 });
    await page.mouse.up();
  };
  // Al ampliar se queda fuera de la vista.
  await clip.evaluate((e) => { for (let p = e.parentElement; p; p = p.parentElement) p.scrollLeft = 0; });
  const start = await clip.getAttribute('data-start');
  await drag('fadeIn', 20, 0);
  await expect(clip.locator('.clip-fades path')).toHaveCount(1);
  await expect(page.locator('#hint')).toContainText('Fundido de entrada');
  await drag('gain', 0, 24);
  await expect(clip.locator('.clip-gain')).toHaveText('-6.0 dB');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // El clip no se ha movido.
  expect(await clip.getAttribute('data-start')).toBe(start);
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.keyboard.press('Control+z');
  await expect(clip.locator('.clip-gain')).toHaveCount(0);
  await expect(clip.locator('.clip-fades path')).toHaveCount(1);
});
