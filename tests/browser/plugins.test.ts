import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

/**
 * Los plugins, con una aplicación de escritorio de mentira: un equipo con un instrumento y dos efectos, que contestan lo que
 * contestaría `desktop/src/vst`. Lo que hacen de verdad se prueba allí.
 */
const PLUGINS = {
  'C:/VST3/Órgano.vst3': { id: 'A1', name: 'Órgano', vendor: 'La casa', version: '1', instrument: true, kinds: ['Synth'] },
  'C:/VST3/Sala.vst3': { id: 'B2', name: 'Sala', vendor: 'La casa', version: '1', instrument: false, kinds: ['Reverb'] },
  'C:/VST3/Mesa.vst3': { id: 'C3', name: 'Mesa', vendor: 'Otra', version: '1', instrument: false, kinds: ['EQ'] },
};
async function start(page: Page, known = true) {
  const asked: { command: string; args: Record<string, unknown> }[] = [];
  const looked = new Set(known ? Object.keys(PLUGINS) : []);
  const state = { now: 'fab0' };
  const about = (path: string) => ({ path, known: looked.has(path) ? { stamp: 1, plugins: [PLUGINS[path as keyof typeof PLUGINS]], failed: null } : null });
  await page.exposeFunction('ask', (command: string, args: Record<string, unknown>) => {
    asked.push({ command, args });
    if (command === 'plugin_folders') return ['C:/VST3'];
    if (command === 'plugin_files') return Object.keys(PLUGINS).map(about);
    if (command === 'plugin_scan') {
      looked.add(args.path as string);
      return about(args.path as string);
    }
    if (command === 'plugin_answer') return args.knob ? `${(args.knob as number[])[1] * 100} dB` : state.now;
    if (command === 'plugin_pick_folder') return 'D:/Mis plugins';
    return null;
  });
  await page.addInitScript(() => {
    const { ask } = window as unknown as { ask(command: string, args: unknown): Promise<unknown> };
    const say = (number: unknown, said: unknown) => dispatchEvent(new CustomEvent('plugin', { detail: { number, said } }));
    Object.assign(window, { say, __TAURI_INTERNALS__: { invoke: async (command: string, args: { number?: number } = {}) => {
      // Suena la página: aquí no hay motor.
      if (command === 'audio_open') throw 'aquí no';
      if (command === 'render_feed') return null;
      const answer = await ask(command, args);
      if (command === 'render_open') return (args as { order: { frames: number } }).order.frames;
      if (command === 'render_run') {
        // Los frames, ningún parte y los dos lados, a la mitad.
        const frames = (args as { id: number }).id;
        const bytes = new ArrayBuffer(16 + 8 * frames);
        new Float64Array(bytes, 0, 2).set([frames, 0]);
        new Float32Array(bytes, 16).fill(0.5);
        return bytes;
      }
      const knobs = Array.from({ length: 40 }, (_, i) => ({ id: i + 7, name: `Mando ${i + 1}`, units: '', steps: 0, default: 0.5, value: 0.25, moves: true }));
      if (command === 'plugin_open') setTimeout(() => say(args.number, { Ready: { knobs, window: true } }));
      return answer;
    } } });
    const w = window as unknown as { chrome?: object };
    w.chrome = Object.assign(w.chrome ?? {}, { webview: { addEventListener() {} } });
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  return { asked, state, times: (command: string) => asked.filter((a) => a.command === command).map((a) => a.args) };
}
const say = (page: Page, number: unknown, said: unknown) => page.evaluate(([n, s]) => (window as unknown as { say(n: unknown, s: unknown): void }).say(n, s), [number, said]);
const knob = (page: Page, name: string) => page.locator('.plugin-knobs').getByRole('slider', { name, exact: true });

test('un plugin que suena se pone desde «+», se abre su ventana y va con la canción', async ({ page }) => {
  const { times, state } = await start(page);
  await page.locator('#add').click();
  const group = page.getByRole('group', { name: 'Plugins · Sintetizadores' });
  await group.getByRole('menuitem', { name: 'Órgano' }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect.poll(() => times('plugin_ask')).toEqual([{ number: 1, what: { Show: true } }]);
  expect(times('plugin_open')).toEqual([expect.objectContaining({ number: 1, class: 'A1', path: 'C:/VST3/Órgano.vst3', state: '' })]);
  // Sus mandos, los que caben. Lo que se mueve en su ventana se pone a mano.
  await expect(page.locator('.plugin-knobs .control')).toHaveCount(24);
  await expect(knob(page, 'Mando 40')).toHaveCount(0);
  state.now = 'cafe';
  await say(page, 1, { Held: 46 });
  await say(page, 1, { Moved: [46, 0.75] });
  await say(page, 1, { Left: 46 });
  await expect(knob(page, 'Mando 40')).toHaveAttribute('aria-valuenow', '750');
  await expect(page.locator('.plugin-knobs .control').first()).toContainText('75 dB');
  // Y uno de aquí le llega a él.
  await page.getByRole('searchbox', { name: 'Buscar un mando' }).fill('mando 3');
  await knob(page, 'Mando 3').press('ArrowUp');
  await expect.poll(() => times('plugin_ask').at(-1)).toEqual({ number: 1, what: { Set: [9, 0.255] } });
  // Se le pregunta cuando se deja de tocar: al abrirse, y ahora.
  await expect.poll(() => times('plugin_answer').filter((a) => a.knob === null).length).toBe(2);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect.poll(() => times('plugin_open').at(-1)).toEqual(expect.objectContaining({ class: 'A1', state: 'cafe' }));
  // Al recargar no se abre su ventana sola.
  await page.waitForTimeout(300);
  expect(times('plugin_ask').filter((a) => 'Show' in (a.what as object))).toHaveLength(1);
});

test('clonar un canal pone otro plugin igual, y deshacer lo quita', async ({ page }) => {
  const { times, state } = await start(page);
  state.now = 'beef';
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Órgano' }).click();
  await say(page, 1, { Moved: [7, 0.5] });
  const last = page.locator('.channel').last();
  await expect.poll(() => times('plugin_open').length).toBe(1);
  await last.locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Clonar' }).click();
  await expect(page.locator('.channel')).toHaveCount(6);
  await expect.poll(() => times('plugin_open').map((o) => o.number)).toEqual([1, 2]);
  await page.locator('#rack-title').click();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect.poll(() => times('plugin_close')).toEqual([{ number: 2 }]);
});

test('en el mixer, los efectos van en su menú por clases; si se cierra solo, se dice y se puede volver a abrir', async ({ page }) => {
  const { times } = await start(page);
  await page.locator('#open-mixer').click();
  await page.locator('.slot-name').first().click();
  await expect(page.getByRole('group', { name: 'Plugins · Ecualización' }).getByRole('menuitemcheckbox')).toHaveText(['Mesa']);
  await page.getByRole('group', { name: 'Plugins · Reverb' }).getByRole('menuitemcheckbox', { name: 'Sala' }).click();
  await expect(page.locator('.slot-name').first()).toHaveText('Sala');
  await expect.poll(() => times('plugin_ask')).toEqual([{ number: 1, what: { Show: true } }]);
  await say(page, 1, null);
  await expect(page.locator('.plugin-trouble')).toContainText('se ha cerrado solo');
  await page.getByRole('button', { name: 'Volver a abrirlo' }).click();
  await expect(page.locator('.plugin-trouble')).toBeHidden();
  expect(times('plugin_open')).toHaveLength(2);
  await page.locator('.slot').first().locator('.slot-remove').click();
  await expect.poll(() => times('plugin_close')).toEqual([{ number: 1 }]);
});

test('se buscan desde la configuración, en más carpetas, y salen en el navegador de archivos por clases', async ({ page }) => {
  const { times } = await start(page, false);
  await page.locator('#open-browser').click();
  const browser = page.locator('#browser');
  await browser.getByRole('button', { name: 'Buscar plugins…' }).click();
  const box = page.locator('.box.plugins');
  await expect(box).toContainText('Sin mirar: 3.');
  await box.getByRole('button', { name: 'Añadir carpeta…' }).click();
  await expect(box).toContainText('Instrumentos: 1. Efectos: 2.');
  expect(times('plugin_files').at(-1)).toEqual({ folders: ['C:/VST3', 'D:/Mis plugins'] });
  await expect(box.locator('li').nth(1)).toContainText('D:/Mis plugins');
  await browser.getByRole('button', { name: 'Efectos', exact: true }).click();
  await browser.getByRole('button', { name: 'Reverb', exact: true }).click();
  await browser.locator('.browser-file', { hasText: 'Sala' }).locator('.entry').click();
  await expect.poll(() => times('plugin_open')).toEqual([expect.objectContaining({ class: 'B2' })]);
  // Buscando, también.
  await browser.getByRole('searchbox').fill('órg casa');
  await browser.locator('.tree:not([hidden]) .browser-file', { hasText: 'Órgano' }).locator('.entry').click();
  // El elegido ya suena a algo: pregunta antes.
  await page.getByRole('button', { name: 'Canal nuevo' }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
});

test('lo exportado lo calcula la aplicación con sus plugins, y avisa del que no está en marcha', async ({ page }) => {
  const { times } = await start(page);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Órgano' }).click();
  await expect(page.locator('.plugin-knobs .control')).toHaveCount(24);
  await page.locator('.channel').last().locator('.step').first().click();
  await page.evaluate(() => Reflect.deleteProperty(window, 'showSaveFilePicker'));
  await page.locator('#open-browser').click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  const box = page.locator('.export');
  const save = async () => {
    const file = page.waitForEvent('download');
    await box.getByRole('button', { name: 'Exportar', exact: true }).click();
    return (await file).suggestedFilename();
  };
  expect(await save()).toMatch(/\.wav$/);
  const [{ order }] = times('render_open') as { order: { frames: number; plugins: unknown[] } }[];
  expect(order.plugins).toEqual([{ number: 1, path: 'C:/VST3/Órgano.vst3', class: 'A1', state: '', name: 'Órgano' }]);
  expect(order.frames).toBeGreaterThan(48000);
  await expect(box).not.toContainText('Órgano');
  await say(page, 1, null);
  await save();
  await expect(box).toContainText('no suenan en el archivo: Órgano');
  expect(times('render_open')).toHaveLength(1);
});

test('en un móvil, los mandos de un plugin y su sitio en la configuración caben a lo ancho', async ({ page }) => {
  await start(page);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Órgano' }).click();
  await expect(page.locator('.plugin-knobs .control')).toHaveCount(24);
  const over = (inside: string) => page.locator(inside).evaluateAll((all) => Math.max(...all.flatMap((el) => [el, ...el.querySelectorAll('*')])
    .filter((el) => el.checkVisibility()).map((el) => el.getBoundingClientRect()).map((b) => Math.max(b.right - innerWidth, -b.left))));
  for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
    await page.setViewportSize(size);
    await expect(page.locator('.plugin-knobs')).toBeVisible();
    await expect.poll(() => over('.window'), `${size.width}`).toBeLessThan(1);
  }
  // Con sitio, que es donde está siempre su botón.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('#settings').click();
  await page.locator('#settings-plugins').click();
  await expect(page.locator('.box.plugins')).toBeVisible();
  for (const size of [{ width: 568, height: 320 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => over('.box.plugins'), `${size.width}`).toBeLessThan(1);
  }
});

test('lo que dice de los plugins la configuración cambia con el idioma', async ({ page }) => {
  await start(page);
  await page.locator('#settings').click();
  await page.locator('#settings-plugins').click();
  const box = page.locator('.box.plugins');
  await expect(box).toContainText('Instrumentos: 1. Efectos: 2.');
  await page.locator('#settings-general').click();
  await page.getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menu').getByText('English').click();
  await page.locator('#settings-plugins').click();
  await expect(box).toContainText('Instruments: 1. Effects: 2.');
  await expect(box).not.toContainText('La de siempre');
});
