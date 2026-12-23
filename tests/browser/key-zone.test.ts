import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';
import type { ParamChanges } from '../../src/core/instrument.ts';

/** Tres notas de nivel constante (0,25 la 60, 0,5 la 65 y 0,125 la 59), con un sample o con un sintetizador. Lo que suena. */
const level = (page: Page, changes: ParamChanges, synth = false) =>
  page.evaluate(async ({ changes, synth }) => {
    const { createInstrument, createSynth, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 4800, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 1, 1), changes);
    if (synth) inst.setSynth(createSynth('trio', { shape1: 0, level1: 1, level2: 0, filter: 0, ampSustain: 1 }));
    for (const [note, velocity] of [[60, 0.25], [65, 0.5], [59, 0.125]]) inst.noteOn(note, { velocity, duration: 0.1 });
    await inst.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    return synth ? x.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0) : x[2400];
  }, { changes, synth });

test('fuera de la zona de teclas el canal no suena, con un sample o con un sintetizador', async ({ page }) => {
  await page.goto('/bench.html');
  expect(await level(page, {})).toBeCloseTo(0.875, 3);
  expect(await level(page, { keyFrom: 60, keyTo: 64 })).toBeCloseTo(0.25, 3);
  expect(await level(page, { keyFrom: 59, keyTo: 60 })).toBeCloseTo(0.375, 3);
  expect(await level(page, { keyFrom: 0, keyTo: 10 }, true)).toBe(0);
  expect(await level(page, { keyFrom: 60, keyTo: 60 }, true)).toBeGreaterThan(0.01);
});

const keyboard = async (page: Page) => {
  const name = page.locator('.channel').nth(1).locator('.name');
  const title = await name.textContent();
  await name.click();
  const win = page.getByRole('dialog', { name: title!, exact: true });
  await win.getByRole('tab', { name: 'Envolvente' }).click();
  return win.locator('.piano');
};
const out = (piano: ReturnType<Page['locator']>) =>
  piano.locator('.out').evaluateAll((keys) => keys.map((k) => Number((k as HTMLElement).dataset.note)));

test('la zona se elige arrastrando en la regla del teclado, se guarda y el clic derecho la quita', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const piano = await keyboard(page);
  await expect(piano.locator('.out')).toHaveCount(0);
  const ruler = (await piano.locator('.piano-ruler').boundingBox())!;
  const center = async (note: number) => {
    const box = (await piano.locator(`[data-note="${note}"]`).boundingBox())!;
    return box.x + box.width / 2;
  };
  const y = ruler.y + ruler.height / 2;
  await page.mouse.move(await center(72), y);
  await page.mouse.down();
  await page.mouse.move(await center(60), y, { steps: 5 });
  await page.mouse.up();
  const outside = [...Array.from({ length: 60 }, (_, i) => i), ...Array.from({ length: 55 }, (_, i) => 73 + i)];
  expect(await out(piano)).toEqual(outside);

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  const again = await keyboard(page);
  expect(await out(again)).toEqual(outside);
  const box = (await again.locator('[data-note="66"]').boundingBox())!;
  const top = (await again.locator('.piano-ruler').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, top.y + top.height / 2, { button: 'right' });
  await expect(again.locator('.out')).toHaveCount(0);
});
