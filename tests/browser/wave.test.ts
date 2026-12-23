import { expect, test, type Locator, type Page } from '@playwright/test';
import { reload } from './stored.ts';

const win = (page: Page) => page.getByRole('dialog', { name: 'Wave Synth', exact: true });
const tab = (page: Page, n: number) => win(page).getByRole('tab').nth(n).click();
const group = (page: Page, name: string) => win(page).getByRole('group', { name, exact: true }).filter({ visible: true });
const source = (page: Page, name: string) => group(page, 'Modulación').getByRole('button', { name, exact: true });
const knob = (page: Page, where: string, name: string) => group(page, where).getByRole('slider', { name, exact: true });
/** Las filas de la matriz que hacen algo: origen, destino y cantidad. */
const rows = (page: Page) => win(page).locator('.mod-row').evaluateAll((all) => all
  .filter((r) => !(r as HTMLElement).hidden && !r.querySelector<HTMLButtonElement>('.mod-remove')!.disabled)
  .map((r) => [...[...r.querySelectorAll('.select-box')].map((b) => b.textContent), r.querySelector('.effect-value')!.textContent]));
const saved = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Wave Synth' }).click();
  await page.locator('.channel .name').nth(4).click();
  await expect(win(page)).toBeVisible();
}
const middle = async (at: Locator) => {
  const { x, y, width, height } = (await at.boundingBox())!;
  return [x + width / 2, y + height / 2] as const;
};
async function drag(page: Page, from: readonly [number, number], to: readonly [number, number]): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
  await page.mouse.up();
}

test('una fuente arrastrada a un mando lo modula, y se ve en el anillo y en la matriz', async ({ page }) => {
  await open(page);
  const position = knob(page, 'Oscilador 1', 'Posición');
  await expect(position.locator('.mod-arc')).toBeHidden();
  await saved(page);
  await drag(page, await middle(source(page, 'LFO 1')), await middle(position));
  await expect(position.locator('.mod-arc')).toBeVisible();
  await expect(source(page, 'LFO 1')).toHaveClass(/used/);
  // El mando no se ha movido.
  await expect(position).toHaveAttribute('aria-valuetext', '67 %');
  await tab(page, 3);
  expect(await rows(page)).toEqual([['LFO 1', 'Osc 1 · Posición', '25 %']]);
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect.poll(() => rows(page)).toEqual([]);
});

test('con una fuente elegida, mover un mando cambia cuánto le llega', async ({ page }) => {
  await open(page);
  await tab(page, 1);
  await source(page, 'ENV 2').click();
  await expect(source(page, 'ENV 2')).toHaveAttribute('aria-pressed', 'true');
  const cutoff = knob(page, 'Filtro 1', 'Corte');
  const before = await cutoff.getAttribute('aria-valuetext');
  const [x, y] = await middle(cutoff);
  await drag(page, [x, y], [x, y - 80]);
  await expect(cutoff).toHaveAttribute('aria-valuetext', before!);
  // Otra vez sobre ella, y los mandos vuelven a lo suyo.
  await source(page, 'ENV 2').click();
  await cutoff.press('ArrowDown');
  await expect(cutoff).not.toHaveAttribute('aria-valuetext', before!);
  await tab(page, 3);
  expect(await rows(page)).toEqual([['ENV 2', 'Filtro 1 · Corte', '50 %']]);
  const row = win(page).locator('.mod-row').first();
  await row.locator('.mod-both').click();
  await expect(row.locator('.mod-both')).toHaveAttribute('aria-pressed', 'true');
  await row.locator('.mod-remove').click();
  await expect.poll(() => rows(page)).toEqual([]);
});

test('la matriz se llena también con sus listas', async ({ page }) => {
  await open(page);
  await tab(page, 3);
  const row = win(page).locator('.mod-row').first();
  await row.getByRole('button', { name: 'Fuente' }).click();
  await page.getByRole('menu').getByText('M2', { exact: true }).click();
  await row.getByRole('button', { name: 'Destino' }).click();
  await page.getByRole('menu').getByText('Filtro 2 · Resonancia', { exact: true }).click();
  await row.getByRole('slider').press('ArrowUp');
  expect((await rows(page))[0].slice(0, 2)).toEqual(['M2', 'Filtro 2 · Resonancia']);
  // Siempre queda una libre para añadir.
  await expect(win(page).locator('.mod-row:not([hidden])')).toHaveCount(2);
});

test('el LFO se dibuja: se ponen puntos, se mueven, se quitan, y vuelve al recargar', async ({ page }) => {
  await open(page);
  await tab(page, 2);
  const editor = win(page).locator('.lfo-editor');
  const points = editor.locator('.lfo-point:not([hidden])');
  await win(page).getByRole('button', { name: 'Forma', exact: true }).click();
  await page.getByRole('menu').getByText('Sierra', { exact: true }).click();
  await expect(points).toHaveCount(2);
  const box = (await editor.boundingBox())!;
  const at = (x: number, y: number) => [box.x + 9 + x * (box.width - 18), box.y + 9 + (1 - y) * (box.height - 18)] as const;
  await drag(page, at(0.3, 0.2), at(0.5, 0.9));
  await expect(points).toHaveCount(3);
  expect(Math.abs(Number(await points.nth(1).getAttribute('cx')) - (at(0.5, 0)[0] - box.x))).toBeLessThan(2);
  await page.mouse.dblclick(...at(0.75, 0.9));
  await expect(points).toHaveCount(4);
  await page.mouse.move(...await middle(points.nth(2)));
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await expect(points).toHaveCount(3);
  // Los extremos no se quitan.
  await page.mouse.dblclick(...await middle(points.first()));
  await expect(points).toHaveCount(3);
  await saved(page);
  await reload(page);
  await page.locator('.channel .name').nth(4).click();
  await tab(page, 2);
  await expect(points).toHaveCount(3);
});

test('los presets cambian de tabla, y el LFO a compás sigue el tempo', async ({ page }) => {
  await open(page);
  await win(page).locator('.preset-name').click();
  await page.getByRole('menu').getByText('Gruñido', { exact: true }).click();
  await expect(group(page, 'Oscilador 1').getByRole('button', { name: 'Tabla', exact: true })).toHaveText('Gruñido');

  await page.goto('/bench.html');
  const beats = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample, createSynth } = window.studio;
    const count = async (bpm: number) => {
      const state = defaultProject();
      state.bpm = bpm;
      const [channel] = state.channels;
      // El LFO 1, de negra, sube y baja el volumen del oscilador 1.
      channel.synth = createSynth('wave', { level1: 0, lfoBeat1: 5, ampSustain: 1, modSource0: 4, modTarget0: 1, modAmount0: 0.6 });
      state.patterns[0].notes = { [channel.id]: [[0, 16, 60, 0, 1, 0]] };
      const { channels: [x] } = await renderProject(state, async () => synthSample(() => 0, 0.1), { pattern: 1, ending: 'cut', sampleRate: 48000 });
      const block = 480;
      const level = Array.from({ length: Math.floor(x.length / block) }, (_, i) => Math.max(...x.subarray(i * block, (i + 1) * block).map(Math.abs)));
      const half = Math.max(...level) / 2;
      return level.filter((v, i) => i > 0 && v >= half && level[i - 1] < half).length;
    };
    return [await count(120), await count(150)];
  });
  expect(beats).toEqual([4, 4]);
});

for (const viewport of [{ width: 320, height: 640 }, { width: 740, height: 360 }]) {
  test(`cabe entero a ${viewport.width} px, y se modula con el dedo`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, hasTouch: true, storageState: 'tests/fixtures/accepted.json', locale: 'es-ES' });
    const page = await context.newPage();
    await open(page);
    for (let i = 0; i < 5; i++) {
      await tab(page, i);
      const outside = await win(page).locator('.window-page:not([hidden])').evaluate((el) => [...el.querySelectorAll('button, [role=slider], canvas, .lfo-editor')]
        .filter((x) => !x.closest('[class*=piano], .table-frames') && x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().right > innerWidth + 1).map((x) => x.className));
      expect(outside).toEqual([]);
    }
    await tab(page, 0);
    await source(page, 'M1').tap();
    await expect(source(page, 'M1')).toHaveAttribute('aria-pressed', 'true');
    const level = knob(page, 'Oscilador 1', 'Volumen');
    await level.evaluate((el) => {
      const { x, y } = el.getBoundingClientRect();
      const send = (type: string, dy: number) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: x + 5, clientY: y + dy }));
      // Sin puntero de verdad no se puede capturar.
      const host = el.closest<HTMLElement>('[data-mod]')!;
      host.setPointerCapture = () => {};
      host.hasPointerCapture = () => true;
      send('pointerdown', 5);
      send('pointermove', -27);
      send('pointerup', -27);
    });
    await tab(page, 3);
    expect(await rows(page)).toEqual([['M1', 'Osc 1 · Volumen', '20 %']]);
    await context.close();
  });
}

/** Un wav de coma flotante con esas muestras. */
function wav(data: Float32Array): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.byteLength, 4);
  head.write('WAVEfmt ', 8);
  for (const [at, x] of [[16, 16], [24, 44100], [28, 176400], [40, data.byteLength]]) head.writeUInt32LE(x, at);
  for (const [at, x] of [[20, 3], [22, 1], [32, 4], [34, 32]]) head.writeUInt16LE(x, at);
  head.write('data', 36);
  return Buffer.concat([head, Buffer.from(data.buffer)]);
}

test('la tabla se dibuja, se le añaden ondas, se deshace y vuelve al recargar', async ({ page }) => {
  await open(page);
  await win(page).getByRole('button', { name: 'Dibujar la tabla' }).nth(1).click();
  const editor = group(page, 'Tablas de ondas');
  const name = editor.locator('.table-name');
  const frames = editor.locator('.table-frame');
  await expect(editor.getByRole('button', { name: 'Oscilador 2' })).toHaveAttribute('aria-pressed', 'true');
  await expect(name).toHaveText('Básica · 11/16');
  await expect(frames).toHaveCount(16);
  await frames.nth(2).click();
  await expect(name).toHaveText('Básica · 3/16');
  await saved(page);
  const canvas = editor.getByRole('img');
  const { x, y, width, height } = (await canvas.boundingBox())!;
  const look = () => canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  const before = await look();
  await drag(page, [x + 40, y + 30], [x + width / 2, y + height - 30]);
  await expect(name).toHaveText('Dibujada · 3/16');
  expect(await look()).not.toBe(before);
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(name).toHaveText('Básica · 3/16');
  await page.keyboard.press('Control+y');
  await expect(name).toHaveText('Dibujada · 3/16');
  await editor.getByRole('button', { name: 'Añadir una onda' }).click();
  await expect(name).toHaveText('Dibujada · 4/17');
  await editor.getByRole('button', { name: 'Quitar esta onda' }).click();
  await editor.getByRole('button', { name: 'Forma' }).click();
  await page.getByRole('menu').getByText('Cuadrada', { exact: true }).click();
  await editor.getByRole('button', { name: 'Suavizar' }).click();
  await expect(name).toHaveText('Dibujada · 4/16');
  const drawn = await look();
  await saved(page);
  await reload(page);
  await page.locator('.channel .name').nth(4).click();
  await win(page).getByRole('button', { name: 'Dibujar la tabla' }).nth(1).click();
  await expect(name).toHaveText('Dibujada · 4/16');
  await expect.poll(look).toBe(drawn);
  await tab(page, 0);
  await expect(group(page, 'Oscilador 2').getByRole('button', { name: 'Tabla', exact: true })).toHaveText('Propia');
});

test('una tabla se saca de un wav, va en el preset y suena', async ({ page }) => {
  await open(page);
  await tab(page, 4);
  const editor = group(page, 'Tablas de ondas');
  const chosen = page.waitForEvent('filechooser');
  await editor.getByRole('button', { name: 'Cargar audio…' }).click();
  const data = Float32Array.from({ length: 4 * 2048 }, (_, i) => Math.sin((2 * Math.PI * (1 + Math.floor(i / 2048)) * i) / 2048));
  await (await chosen).setFiles({ name: 'Cuatro.wav', mimeType: 'audio/wav', buffer: wav(data) });
  await expect(editor.locator('.table-name')).toHaveText('Cuatro · 1/4');

  // Guardado como preset del usuario, vuelve con su tabla.
  await win(page).locator('.preset-name').click();
  await page.getByRole('menu').getByText('Guardar como preset', { exact: false }).click();
  await page.keyboard.type('Con tabla');
  await page.keyboard.press('Enter');
  await win(page).locator('.preset-name').click();
  await page.getByRole('menu').getByText('Gruñido', { exact: true }).click();
  await expect(editor.locator('.table-name')).not.toContainText('Cuatro');
  await saved(page);
  await reload(page);
  await page.locator('.channel .name').nth(4).click();
  await win(page).locator('.preset-name').click();
  await page.getByRole('menu').getByText('Con tabla', { exact: true }).click();
  await tab(page, 4);
  await expect(editor.locator('.table-name')).toHaveText('Cuatro · 1/4');

  await page.goto('/bench.html');
  const turns = await page.evaluate(async () => {
    const { createInstrument, synthSample, createSynth, keepTable } = window.studio;
    const table = Float32Array.from({ length: 2048 }, (_, i) => 0.8 * Math.sin((2 * Math.PI * 3 * i) / 2048));
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 0, 1));
    inst.setSynth(createSynth('wave', { table1: 0, own1: keepTable('x', table), level1: 1, ampSustain: 1, filter1: 0 }));
    inst.noteOn(69);
    await inst.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    return x.reduce((n, v, i) => n + Number(i > 0 && v >= 0 && x[i - 1] < 0), 0);
  });
  // Un La de 440 Hz, con tres vueltas por ciclo.
  expect(Math.abs(turns - 1320)).toBeLessThanOrEqual(2);
});
