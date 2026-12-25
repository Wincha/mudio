import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';

const NAME = '3 Osc';
// La del canal: su nombre cambia con el preset.
const win = (page: Page, name = NAME) => (name === NAME ? page.locator('.window:has(.window-controls)') : page.getByRole('dialog', { name, exact: true }));
const group = (page: Page, name: string) => win(page).getByRole('group', { name, exact: true });
const preset = (page: Page) => win(page).locator('.preset-name');
const saved = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');

async function start(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
}
async function add(page: Page, name = NAME): Promise<void> {
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel .name').nth(4).click();
  await expect(win(page, name)).toBeVisible();
}

test('el motor toca afinado, dura lo que la tecla, y vuelve al sample', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { createInstrument, synthSample, createSynth } = window.studio;
    const render = async (use: (i: Awaited<ReturnType<typeof createInstrument>>) => void) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const inst = await createInstrument(ctx, synthSample(() => 0.25, 1));
      use(inst);
      await inst.flush();
      return (await ctx.startRendering()).getChannelData(0);
    };
    const sine = createSynth('trio', { shape1: 0, level1: 1, level2: 0, filter: 0, ampSustain: 1 });
    const crossings = (x: Float32Array) => x.reduce((n, v, i) => n + Number(i > 0 && v >= 0 && x[i - 1] < 0), 0);
    const note = await render((i) => { i.setGains(0.5, 0.5); i.setSynth(sine); i.noteOn(69, { duration: 0.5 }); });
    const tuned = await render((i) => { i.setSynth(sine); i.setParams({ tune: 12 }); i.noteOn(69); });
    const back = await render((i) => { i.setSynth(sine); i.setSynth(undefined); i.noteOn(60); });
    return {
      crossings: crossings(note.subarray(0, 24000)), peak: Math.max(...note.subarray(0, 24000)), after: Math.max(...note.subarray(33000)),
      tuned: crossings(tuned), back: back[2000],
    };
  });
  expect(Math.abs(r.crossings - 220)).toBeLessThanOrEqual(1);
  expect(r.peak).toBeCloseTo(0.2, 2);
  expect(r.after).toBe(0);
  expect(Math.abs(r.tuned - 880)).toBeLessThanOrEqual(1);
  expect(r.back).toBeCloseTo(0.25, 3);
});

test('la guitarra suena afinada desde el hilo de audio y se apaga sola', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { createInstrument, synthSample, createSynth } = window.studio;
    const ctx = new OfflineAudioContext(2, 96000, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 0, 1));
    inst.setSynth(createSynth('guitar', { decay: 0.5, tracking: 0, body: 0, pick: 0 }));
    inst.noteOn(57, { duration: 1.9 });
    await inst.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    // La cuerda tiene muchos armónicos: el tono, por autocorrelación.
    const y = x.subarray(4800, 14400);
    const corr = (lag: number) => y.subarray(lag).reduce((s, v, i) => s + v * y[i], 0);
    let best = 160;
    for (let lag = 160; lag <= 320; lag++) if (corr(lag) > corr(best)) best = lag;
    const level = (from: number, to: number) => Math.max(...x.subarray(from * 48000, to * 48000).map(Math.abs));
    return { hertz: 48000 / best, start: level(0, 0.2), end: level(1.6, 1.9) };
  });
  // La 220 Hz.
  expect(r.hertz).toBeCloseTo(220, -1);
  expect(r.start).toBeGreaterThan(0.05);
  expect(r.end).toBeLessThan(r.start * 1e-3);
});

test('la guitarra se añade con sus pestañas y sus presets por categorías', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Guitar Synth' }).click();
  await page.locator('.channel .name').nth(4).click();
  const win = page.locator('.window:has(.window-controls)');
  await expect(win.getByRole('tab')).toHaveCount(4);
  for (const name of ['Cuerda y púa', 'Caja y ampli', 'Pedales', 'Varios']) await expect(win.getByRole('tab', { name, exact: true })).toBeVisible();
  await expect(win.getByRole('group', { name: 'Púa', exact: true }).getByRole('slider')).toHaveCount(3);
  await win.locator('.preset-name').click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('group')).toContainText(['Acústicas', 'Eléctricas', 'Bajos', 'Otras cuerdas']);
  await menu.getByRole('group', { name: 'Eléctricas' }).getByRole('menuitemcheckbox', { name: 'Saturada', exact: true }).click();
  await expect(win.locator('.preset-name')).toHaveText('Saturada');
  await win.getByRole('tab').nth(1).click();
  await expect(win.getByRole('group', { name: 'Pastilla y ampli', exact: true }).getByRole('slider', { name: 'Empuje' })).toHaveAttribute('aria-valuetext', /22/);
  await expect(win.getByRole('group', { name: 'Guitarra', exact: true })).toContainText('Eléctrica');
  await win.getByRole('tab', { name: 'Pedales', exact: true }).click();
  for (const name of ['Compresor', 'Wah', 'Chorus', 'Phaser', 'Trémolo', 'Delay', 'Reverb']) await expect(win.getByRole('group', { name, exact: true })).toBeVisible();
});

test('se exporta con la cola de la última nota', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample, createSynth } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s.
    const [channel] = state.channels;
    channel.synth = createSynth('trio', { ampSustain: 1, ampRelease: 1 });
    state.patterns[0].notes = { [channel.id]: [[12, 4, 60, 0, 1, 0]] };
    const { channels: [x] } = await renderProject(state, async () => synthSample(() => 0, 0.1), { pattern: 1, ending: 'tail', sampleRate: 48000 });
    const peak = (from: number, to: number) => Math.max(...x.subarray(from * 48000, to * 48000));
    return { seconds: x.length / 48000, before: peak(0, 1.15), key: peak(1.3, 1.5), release: peak(1.7, 1.8) };
  });
  // La tecla se suelta al acabar el patrón, a los 1,6 s.
  expect(r.seconds).toBeGreaterThan(2.4);
  expect(r.seconds).toBeLessThan(2.7);
  expect([r.before, r.key > 0.1, r.release > 0.02]).toEqual([0, true, true]);
});

test('se añade, se ajusta, se deshace y vuelve al recargar', async ({ page }) => {
  await start(page);
  await add(page);
  await expect(page.locator('.channel').nth(4)).not.toHaveClass(/empty/);
  const level = group(page, 'Oscilador 1').getByRole('slider', { name: 'Volumen' });
  await expect(level).toHaveAttribute('aria-valuetext', '70 %');
  await saved(page);
  await level.press('ArrowUp');
  await expect(level).toHaveAttribute('aria-valuetext', '71 %');
  await expect(preset(page)).toHaveText('De fábrica *');
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(level).toHaveAttribute('aria-valuetext', '70 %');

  await preset(page).click();
  await expect(page.getByRole('menu').getByRole('group', { name: 'Bajos', exact: true })).toContainText('Ácido');
  await page.getByRole('menu').getByText('Ácido', { exact: true }).click();
  await expect(preset(page)).toHaveText('Ácido');
  await win(page).getByRole('tab').nth(1).click();
  await expect(group(page, 'Filtro').getByRole('button', { name: 'Tipo' })).toHaveText('Paso bajo 24');
  await group(page, 'LFO').getByRole('button', { name: 'Forma' }).click();
  await page.getByRole('menu').getByText('Cuadrada', { exact: true }).click();
  await expect(preset(page)).toHaveText('Ácido *');
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel .name').nth(4).click();
  await win(page).getByRole('tab').nth(1).click();
  await expect(group(page, 'LFO').getByRole('button', { name: 'Forma' })).toHaveText('Cuadrada');
});

test('el menú va por categorías, y el bombo tiene sus mandos y sus presets', async ({ page }) => {
  await start(page);
  await page.locator('#add').click();
  const groups = page.getByRole('menu').getByRole('group');
  expect(await groups.evaluateAll((all) => all.map((g) => [g.getAttribute('aria-label'), [...g.querySelectorAll('button')].map((b) => b.textContent)])))
    .toEqual([['Samples', ['Sample']], ['Sintetizadores', ['3 Osc', 'Wave Synth', 'FM Synth', 'Guitar Synth', 'Voz', 'Multisample', 'Granular']], ['Drum', ['Kick Synth', 'Drum Synth']], ['Equipos externos', ['Equipo MIDI']], ['Vídeo', ['Visualizador', 'Rótulos', 'Bailarín', 'Karaoke', 'Foto o vídeo']]]);
  await page.keyboard.press('Escape');
  await add(page, 'Kick Synth');
  const kick = win(page);
  await expect(kick.getByRole('group', { name: 'Tono', exact: true }).getByRole('slider', { name: 'Frecuencia' })).toHaveAttribute('aria-valuetext', '50 Hz · G2 +35');
  await kick.locator('.preset-name').click();
  await expect(page.getByRole('menu').getByRole('group', { name: 'Uptempo' })).toContainText('Uptempo zaag');
  await page.getByRole('menu').getByText('Makina dura', { exact: true }).click();
  await kick.getByRole('tab').nth(1).click();
  await expect(kick.getByRole('group', { name: 'Saturación 1' }).getByRole('button', { name: 'Forma' })).toHaveText('Dura');
  await saved(page);
  await reload(page);
  await page.locator('.channel .name').nth(4).click();
  await expect(kick.locator('.preset-name')).toHaveText('Makina dura');
});

test('la nota base se ve en el teclado, y cambiarla transpone', async ({ page }) => {
  await start(page);
  await add(page);
  const keys = win(page).locator('.window-page:not([hidden])');
  await expect(keys.getByText('Nota base: C5')).toBeVisible();
  await expect(keys.locator('.root')).toHaveAttribute('data-note', '60');
  await keys.locator('[data-note="64"]').click({ button: 'right' });
  await expect(keys.getByText('Nota base: E5')).toBeVisible();
  await expect(keys.locator('.root')).toHaveAttribute('data-note', '64');
  await win(page).getByRole('tab').nth(1).click();
  await expect(keys.locator('.root')).toHaveAttribute('data-note', '64');

  await page.goto('/bench.html');
  const crossings = await page.evaluate(async () => {
    const { createInstrument, synthSample, createSynth } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const inst = await createInstrument(ctx, synthSample(() => 0, 1), { root: 48 });
    inst.setSynth(createSynth('trio', { shape1: 0, level1: 1, level2: 0, filter: 0, ampSustain: 1 }));
    inst.noteOn(57);
    await inst.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    return x.reduce((n, v, i) => n + Number(i > 0 && v >= 0 && x[i - 1] < 0), 0);
  });
  // El La de una octava más abajo suena como el de 440 Hz.
  expect(Math.abs(crossings - 440)).toBeLessThanOrEqual(1);
});

test('un sample lo sustituye, y al deshacer vuelve con su ventana', async ({ page }) => {
  await start(page);
  await add(page);
  await group(page, 'Unísono').getByRole('slider', { name: 'Voces' }).press('ArrowUp');
  await saved(page);
  if (!await page.locator('#browser').isVisible()) await page.locator('#open-browser').click();
  await page.locator('#browser').getByText('Sonidos de fábrica').click();
  await page.locator('#browser').getByRole('button', { name: 'Cargar Kick en el canal elegido' }).click();
  await expect(page.getByText('«3 Osc» ya tiene su sonido.')).toBeVisible();
  await page.getByRole('button', { name: 'Sobrescribir' }).click();
  await expect(page.locator('.channel .name').nth(4)).toHaveText('Kick');
  await expect(page.getByRole('dialog', { name: 'Kick' }).getByText('Fragmento del sample')).toBeVisible();
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(group(page, 'Unísono').getByRole('slider', { name: 'Voces' })).toHaveAttribute('aria-valuetext', '2');
  // Clonado, es otro sintetizador igual y aparte.
  await win(page).getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('.channel .name').nth(4).click({ button: 'right' });
  await page.getByRole('menu').getByText('Clonar').click();
  await expect(page.locator('.channel')).toHaveCount(6);
  await page.locator('.channel .name').nth(5).click();
  const voices = group(page, 'Unísono').getByRole('slider', { name: 'Voces' });
  await voices.press('ArrowUp');
  await win(page).getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('.channel .name').nth(4).click();
  await expect(voices).toHaveAttribute('aria-valuetext', '2');
});

for (const [name, width, height] of [['vertical', 320, 568], ['apaisado', 740, 330]] as const) {
  test(`cabe en una pantalla pequeña: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page);
    await add(page);
    await fits(page, NAME, 14);
    await win(page).getByRole('button', { name: 'Cerrar' }).click();
    await page.locator('#add').click();
    await page.getByRole('menuitem', { name: 'Kick Synth' }).click();
    await page.locator('.channel .name').nth(5).click();
    await fits(page, 'Kick Synth', 11);
  });
}

async function fits(page: Page, name: string, controls: number): Promise<void> {
    for (const tab of [0, 1]) {
      await win(page, name).getByRole('tab').nth(tab).click();
      const inside = await win(page, name).locator('.window-page:not([hidden]) :is(.knob, .select-box, h3)').evaluateAll((all, controls) => all.length > controls && all.every((el) => {
        const b = el.getBoundingClientRect();
        return b.left >= 0 && b.right <= innerWidth && b.width > 20;
      }), controls);
      expect(inside).toBe(true);
    }
}
