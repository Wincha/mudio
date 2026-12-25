import { expect, test, type Page } from '@playwright/test';
import type { SamplerParams } from '../../src/core/instrument.ts';

/** Dos canales de nivel constante, 0,1 y 0,2, en los pasos `a` y `b`. El nivel en cada paso, a la mitad. */
const levels = (page: Page, a: Partial<SamplerParams>, b: Partial<SamplerParams>, steps: [number[], number[]], order = [0, 1]) =>
  page.evaluate(async ({ a, b, steps, order }) => {
    const { Channel, createMaster, synthSample, Transport } = window.studio;
    const ctx = new OfflineAudioContext(2, 38400, 48000);
    const master = await createMaster(ctx);
    const transport = new Transport(ctx, 150);
    const all = [];
    // Da igual cuál va antes en el rack.
    for (const i of order) {
      const c = await Channel.create(ctx, '', synthSample(() => [0.1, 0.2][i], 2), master);
      c.volume = 1;
      c.setParams([a, b][i]);
      for (const step of steps[i]) c.setStep(step, true);
      all.push(c);
    }
    transport.play();
    for (const c of all) c.follow(transport.segment);
    await all[0].flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    const start = Math.round(transport.segment!.time * 48000);
    return [0, 1, 2, 3, 4].map((step) => Math.round(x[start + (step + 0.5) * 4800] * 100) / 100);
  }, { a, b, steps, order });

test('una nota corta a los canales de su grupo, y no a los demás ni a lo que empieza con ella', async ({ page }) => {
  await page.goto('/bench.html');
  const open = { cutBy: 1 };
  const closed = { cutGroup: 1 };
  const want = [0.1, 0.1, 0.2, 0.2, 0.2];
  expect(await levels(page, open, closed, [[0], [2]])).toEqual(want);
  expect(await levels(page, open, closed, [[0], [2]], [1, 0])).toEqual(want);
  // Otro grupo, o al revés, no corta.
  expect(await levels(page, { cutBy: 2 }, closed, [[0], [2]])).toEqual([0.1, 0.1, 0.3, 0.3, 0.3]);
  expect(await levels(page, open, closed, [[2], [0]])).toEqual([0.2, 0.2, 0.3, 0.3, 0.3]);
  // A la vez suenan los dos, en cualquier orden.
  for (const order of [[0, 1], [1, 0]]) expect(await levels(page, open, closed, [[1], [1]], order)).toEqual([0, 0.3, 0.3, 0.3, 0.3]);
  // El mismo grupo en los dos lados: se corta también a sí mismo.
  expect(await levels(page, { cutBy: 3, cutGroup: 3 }, {}, [[0, 2], []])).toEqual([0.1, 0.1, 0.1, 0.1, 0.1]);
});

test('el máximo de voces calla la más antigua', async ({ page }) => {
  await page.goto('/bench.html');
  expect(await levels(page, {}, {}, [[0, 1, 2, 3], []])).toEqual([0.1, 0.2, 0.3, 0.4, 0.4]);
  expect(await levels(page, { polyphony: 2 }, {}, [[0, 1, 2, 3], []])).toEqual([0.1, 0.2, 0.2, 0.2, 0.2]);
});

const open = async (page: Page, channel: number) => {
  const name = page.locator('.channel').nth(channel).locator('.name');
  const title = await name.textContent();
  await name.click();
  const win = page.getByRole('dialog', { name: title!, exact: true });
  await win.getByRole('tab', { name: 'Varios' }).click();
  return win;
};

test('en «Varios» se eligen los grupos y las voces, también en un sintetizador, y se guardan', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const win = await open(page, 2);
  const cut = win.getByRole('slider', { name: 'Grupo que corta' });
  await cut.focus();
  await page.keyboard.press('ArrowUp');
  await win.getByRole('slider', { name: 'Grupo que lo corta' }).focus();
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp');
  await win.getByRole('slider', { name: 'Máximo de voces' }).focus();
  await page.keyboard.press('ArrowUp');
  await win.getByRole('button', { name: 'Cortarse a sí mismo' }).click();
  await win.getByRole('button', { name: 'Cerrar' }).click();

  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  const synth = page.getByRole('dialog', { name: '3 Osc', exact: true });
  await synth.getByRole('tab', { name: 'Varios' }).click();
  await synth.getByRole('slider', { name: 'Máximo de voces' }).focus();
  await page.keyboard.press('ArrowUp');

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(5);
  const again = await open(page, 2);
  await expect(again.getByRole('slider', { name: 'Grupo que corta' })).toHaveAttribute('aria-valuenow', '1');
  await expect(again.getByRole('slider', { name: 'Grupo que lo corta' })).toHaveAttribute('aria-valuenow', '2');
  await expect(again.getByRole('slider', { name: 'Máximo de voces' })).toHaveAttribute('aria-valuenow', '1');
  await expect(again.getByRole('button', { name: 'Cortarse a sí mismo' })).toHaveAttribute('aria-pressed', 'true');
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`«Varios» cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    const win = await open(page, 0);
    for (const name of ['Grupo que corta', 'Grupo que lo corta', 'Swing del canal', 'Retraso de las notas', 'Duración máxima de las notas', 'Máximo de voces',
      'Tiempo entre notas del arpegio', 'Octavas que recorre el arpegio', 'Cuántos ecos', 'Tiempo entre ecos', 'Nota que no mueve el balance']) {
      const control = win.getByRole('slider', { name });
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}
