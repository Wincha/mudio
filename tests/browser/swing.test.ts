import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';

test('el swing del rack se cambia, se deshace y va con el proyecto', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const swing = page.getByRole('slider', { name: 'Swing', exact: true });
  await expect(swing).toBeVisible();
  await expect(swing).toHaveAttribute('aria-valuenow', '0');
  await swing.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
  await expect(swing).toHaveAttribute('aria-valuenow', '3');
  await page.waitForTimeout(700);
  // Cada tecla es un paso, como en todos los mandos.
  await page.keyboard.press('Control+z');
  await expect(swing).toHaveAttribute('aria-valuenow', '2');
  await page.keyboard.press('Control+y');
  await expect(swing).toHaveAttribute('aria-valuenow', '3');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(swing).toHaveAttribute('aria-valuenow', '3');
});

const open = async (page: Page, channel: number) => {
  const name = page.locator('.channel').nth(channel).locator('.name');
  const title = await name.textContent();
  await name.click();
  const win = page.getByRole('dialog', { name: title!, exact: true });
  await win.getByRole('tab', { name: 'Varios' }).click();
  return win;
};

test('en «Varios» cada canal tiene su swing, su retraso y su duración máxima, y se guardan', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const win = await open(page, 1);
  const swing = win.getByRole('slider', { name: 'Swing del canal' });
  const shift = win.getByRole('slider', { name: 'Retraso de las notas' });
  const gate = win.getByRole('slider', { name: 'Duración máxima de las notas' });
  await expect(swing).toHaveAttribute('aria-valuenow', '100');
  await expect(shift).toHaveAttribute('aria-valuenow', '0');
  await expect(gate).toHaveAttribute('aria-valuetext', 'Sin límite');
  await swing.focus();
  await page.keyboard.press('ArrowDown');
  await shift.focus();
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowUp');
  await expect(shift).toHaveAttribute('aria-valuenow', '25');
  await gate.focus();
  await page.keyboard.press('ArrowDown');
  await expect(gate).not.toHaveAttribute('aria-valuetext', 'Sin límite');
  const length = await gate.getAttribute('aria-valuenow');

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  const again = await open(page, 1);
  await expect(again.getByRole('slider', { name: 'Swing del canal' })).toHaveAttribute('aria-valuenow', '99');
  await expect(again.getByRole('slider', { name: 'Retraso de las notas' })).toHaveAttribute('aria-valuenow', '25');
  await expect(again.getByRole('slider', { name: 'Duración máxima de las notas' })).toHaveAttribute('aria-valuenow', length!);
});

test('al exportar, el swing retrasa los pasos impares, el retraso mueve todas las notas y la duración las acorta', async ({ page }) => {
  await page.goto('/bench.html');
  const result = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample, createSynth } = window.studio;
    const rate = 48000;
    const render = async (swing: number, time: { swing: number; shift: number; gate?: number }, start: number, synth = false) => {
      const state = defaultProject();
      if (synth) state.channels[0].synth = createSynth('trio', { ampSustain: 1, ampRelease: 0 });
      state.swing = swing;
      state.channels[0].time = time;
      state.patterns[0].notes = { 1: [[start, 1, 60, 0, 0.78, 0]] };
      const { channels } = await renderProject(state, async () => synthSample(() => 0.5, 1), { pattern: 1, ending: 'cut', sampleRate: rate });
      const data = channels[0];
      const on = data.findIndex((x) => Math.abs(x) > 0.01);
      let off = data.length - 1;
      while (off > on && Math.abs(data[off]) <= 0.01) off--;
      return { on, off };
    };
    const straight = { swing: 1, shift: 0 };
    return {
      step: (60 / 130 / 4) * rate,
      odd: [await render(0, straight, 1), await render(1, straight, 1), await render(1, { swing: 0.5, shift: 0 }, 1)],
      even: [await render(0, straight, 2), await render(1, straight, 2)],
      shift: await render(0, { swing: 1, shift: 0.5 }, 2),
      synth: [await render(0, straight, 2, true), await render(0, { swing: 1, shift: 0, gate: 0.25 }, 2, true)],
    };
  });
  const { step, odd, even, shift, synth } = result;
  // Al máximo, medio paso; con el swing del canal a la mitad, un cuarto.
  expect(odd[1].on - odd[0].on).toBeGreaterThan(step / 2 - 200);
  expect(odd[1].on - odd[0].on).toBeLessThan(step / 2 + 200);
  expect(odd[2].on - odd[0].on).toBeGreaterThan(step / 4 - 200);
  expect(odd[2].on - odd[0].on).toBeLessThan(step / 4 + 200);
  expect(Math.abs(even[1].on - even[0].on)).toBeLessThan(10);
  expect(shift.on - even[0].on).toBeGreaterThan(step / 2 - 200);
  expect(shift.on - even[0].on).toBeLessThan(step / 2 + 200);
  // La nota de un paso pasa a durar un cuarto.
  const length = synth.map(({ on, off }) => off - on);
  expect(length[0]).toBeGreaterThan(step * 0.9);
  expect(length[1]).toBeLessThan(step / 4 + 300);
});
