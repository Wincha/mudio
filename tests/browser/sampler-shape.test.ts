import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';

test('el filtro, las envolventes y los LFO de un sample se oyen en lo exportado, y sus eventos también', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    /** El nivel (valor eficaz) cerca de cada hora, de un canal con una nota de un compás. */
    const render = async (shape: Record<string, number>, wave: (t: number) => number, hours: number[], lanes = {}) => {
      const state = defaultProject();
      state.bpm = 150; // Un paso, 0,1 s.
      const [a] = state.channels;
      Object.assign(a, { volume: 1, mixerTrack: 1, params: { ...a.params, shape: { ...a.params.shape, ...shape } } });
      state.patterns[0].notes = { [a.id]: [[0, 16, 60, 0, 0.78, 0]] };
      state.patterns[0].lanes = Object.fromEntries(Object.entries(lanes).map(([id, points]) => [`c${a.id}.sampler.${id}`, points as number[]]));
      const { channels } = await renderProject(state, async () => synthSample((i) => wave(i / 48000), 1), { pattern: 1, ending: 'cut', sampleRate: 48000 });
      return hours.map((s) => channels.map((x) => {
        const part = x.subarray(Math.round((s - 0.02) * 48000), Math.round((s + 0.02) * 48000));
        return Math.round(Math.sqrt(part.reduce((sum, y) => sum + y * y, 0) / part.length) * 100) / 100;
      }));
    };
    const high = (t: number) => Math.SQRT1_2 * Math.sin(2 * Math.PI * 5000 * t);
    const flat = () => 0.5;
    return {
      plain: await render({}, high, [0.5]),
      closed: await render({ cutoff: 200 }, high, [0.5]),
      // Se abre al empezar y se cierra en cuanto cae.
      pluck: await render({ cutoff: 200, cutoffEnvAmount: 8, cutoffEnvHold: 0.2, cutoffEnvDecay: 0.1 }, high, [0.1, 0.6]),
      // Una octava más arriba dura la mitad.
      pitch: await render({ pitchEnvAmount: 12, pitchEnvSustain: 1 }, flat, [0.4, 0.6]),
      pan: await render({ panEnvAmount: 1, panEnvSustain: 1 }, flat, [0.5]),
      event: await render({}, high, [0.2, 0.7], { cutoff: [0, 1, 4, 0] }),
      // Cuadrado, de medio segundo: sube y baja.
      lfo: await render({ volumeLfoShape: 3, volumeLfoRate: 2, volumeLfoAmount: 1 }, flat, [0.12, 0.37]),
    };
  });
  expect(r.plain).toEqual([[0.5, 0.5]]);
  expect(r.closed[0][0]).toBeLessThan(0.02);
  expect(r.pluck[0][0]).toBeGreaterThan(0.3);
  expect(r.pluck[1][0]).toBeLessThan(0.02);
  expect(r.pitch).toEqual([[0.5, 0.5], [0, 0]]);
  expect(r.pan[0][0]).toBe(0);
  expect(r.event[0][0]).toBe(0.5);
  expect(r.event[1][0]).toBeLessThan(0.02);
  expect(Math.abs(r.lfo[0][0] - r.lfo[1][0])).toBeGreaterThan(0.3);
});

const open = async (page: Page, channel = 0) => {
  const name = page.locator('.channel').nth(channel).locator('.name');
  const title = await name.textContent();
  await name.click();
  const win = page.getByRole('dialog', { name: title!, exact: true });
  await win.getByRole('tab', { name: 'Envolvente' }).click();
  return win;
};

test('cada cosa tiene su pestaña, con un punto si se mueve, y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const win = await open(page, 2);
  const tab = (name: string) => win.getByRole('tab', { name, exact: true });
  await expect(tab('Volumen')).toHaveAttribute('aria-selected', 'true');
  await win.getByRole('button', { name: 'Envolvente de volumen' }).click();
  await expect(tab('Volumen')).toHaveClass(/used/);

  await tab('Tono').click();
  await expect(win.locator('.envelope')).toHaveClass(/off/);
  const amount = (group: string) => win.getByRole('group', { name: group }).getByRole('slider', { name: 'Cantidad' });
  await amount('Envolvente').focus();
  await page.keyboard.press('ArrowUp');
  await expect(win.locator('.envelope')).not.toHaveClass(/off/);
  await expect(tab('Tono')).toHaveClass(/used/);
  await expect(tab('Corte')).not.toHaveClass(/used/);
  const hold = win.getByRole('slider', { name: 'Mantener' });
  const before = await hold.getAttribute('aria-valuenow');
  const node = (await win.locator('.envelope circle').nth(2).boundingBox())!;
  await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2);
  await page.mouse.down();
  await page.mouse.move(node.x + 80, node.y + node.height / 2);
  await page.mouse.up();
  await expect(hold).not.toHaveAttribute('aria-valuenow', before!);

  await tab('Corte').click();
  await amount('LFO').focus();
  await page.keyboard.press('ArrowDown');
  const beat = win.getByRole('group', { name: 'LFO' }).getByLabel('Compás');
  await expect(win.locator('.shape-lfo .control.idle')).toHaveCount(0);
  await beat.click();
  await page.getByRole('menu').getByText('1/4', { exact: true }).click();
  await expect(win.locator('.shape-lfo .control.idle')).toHaveCount(1);
  const cutoff = win.getByRole('group', { name: 'Filtro' }).getByRole('slider', { name: 'Corte' });
  await cutoff.focus();
  await page.keyboard.press('ArrowDown');
  const values = async () => [await cutoff.getAttribute('aria-valuetext'), await amount('LFO').getAttribute('aria-valuetext')];
  const kept = await values();
  expect(kept[0]).not.toBe('20 kHz');

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await open(page, 2);
  for (const name of ['Volumen', 'Tono', 'Corte']) await expect(tab(name)).toHaveClass(/used/);
  await expect(tab('Balance')).not.toHaveClass(/used/);
  await tab('Corte').click();
  expect(await values()).toEqual(kept);
});

test('sus mandos se graban como eventos, con su nombre entero', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#record').click();
  await page.getByRole('button', { name: 'Ver los eventos grabados' }).click();
  const events = page.getByRole('dialog', { name: 'Eventos' });
  await expect(events).toBeVisible();
  const win = await open(page);
  const touch = async (group: string, name: string) => {
    await win.getByRole('group', { name: group }).getByRole('slider', { name }).focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
  };
  await touch('Filtro', 'Resonancia');
  await page.evaluate(() => document.querySelector<HTMLElement>('[role=dialog][aria-label="Eventos"] .window-title')!
    .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await events.getByRole('button', { name: 'Añadir «Kick · Resonancia»' }).click({ force: true });
  await win.getByRole('tab', { name: 'Tono', exact: true }).dispatchEvent('click');
  await touch('LFO', 'Velocidad');
  await expect(events.getByRole('button', { name: 'Añadir «Kick · Tono · LFO · Velocidad»' })).toBeVisible();
  await expect(events.locator('.event-row')).toHaveCount(1);
});

for (const [width, height] of [[1100, 800], [320, 700], [700, 330]]) {
  test(`cabe en ${width} × ${height}`, async ({ page }) => {
    // Recorre todos los mandos de las cinco pestañas.
    test.slow();
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    const win = await open(page);
    for (const name of ['Volumen', 'Balance', 'Tono', 'Corte', 'Resonancia']) {
      await win.getByRole('tab', { name, exact: true }).click();
      for (const control of await win.locator('.tab-envelope').locator('[role=slider], select, .fx-tab, .envelope, input').all()) {
        await control.scrollIntoViewIfNeeded();
        const over = await control.evaluate((el) => {
          const [inner, outer] = [el, el.closest('.box, .tab-envelope')!].map((x) => x.getBoundingClientRect());
          return Math.max(outer.left - inner.left, inner.right - outer.right, inner.right - innerWidth);
        });
        expect(over).toBeLessThan(1);
      }
    }
  });
}
