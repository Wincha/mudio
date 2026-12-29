import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { snapToBeats } from './stored.ts';

test.use({
  launchOptions: async ({ browserName }, use) => use(browserName === 'chromium' ? {
    args: [
      '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${resolve('tests/fixtures/sine.wav')}`,
    ],
  } : { firefoxUserPrefs: { 'media.autoplay.default': 0 } }),
});

test('lo que entra llega entero, con el frame en el que entró', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { createMaster, Mixer } = window.studio;
    const ctx = new OfflineAudioContext(2, 12000, 48000);
    const master = await createMaster(ctx);
    const mixer = new Mixer(master);
    // Una rampa en el lado izquierdo: lo que vale cada muestra dice cuál es.
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: 12000, sampleRate: 48000 });
    buffer.getChannelData(0).forEach((_, i, x) => { x[i] = i / 16384; });
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(master, 0, 1);
    source.start();
    const got: { frame: number; sides: Float32Array[] }[] = [];
    const end = mixer.capture((chunk) => got.push(chunk));
    await mixer.flush();
    await ctx.startRendering();
    // Lo último llega al terminar. Un contexto acabado ya no contesta: basta con lo que mandó.
    void end();
    await new Promise((done) => setTimeout(done, 100));
    const right = got.every(({ frame, sides: [l, r] }) => l.every((x, i) => Math.abs(x * 16384 - (frame + i < 12000 ? frame + i : 0)) < 0.01) && r.every((x) => x === 0));
    const next = got.every((c, i) => i === 0 || c.frame === got[i - 1].frame + got[i - 1].sides[0].length);
    return { count: got.length, right, next, first: got[0].frame };
  });
  expect(r).toEqual({ count: expect.any(Number), right: true, next: true, first: 0 });
  expect(r.count).toBeGreaterThan(1);
});

const chooseInput = async (page: Page) => {
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(2).locator('.strip-name').click();
  await page.getByRole('button', { name: 'Entrada' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Lado izquierdo' }).click();
  await page.locator('#open-mixer').click();
};
const start = async (page: Page, bars = 'Seguido') => {
  await page.locator('#record').click();
  const panel = page.getByRole('dialog', { name: 'Grabar' });
  await panel.getByRole('button', { name: 'Audio de entrada' }).click();
  await expect(panel.getByRole('group', { name: 'Ajustar notas (pasos)' })).toBeHidden();
  await panel.getByRole('group', { name: 'Compases de cada toma' }).getByRole('button', { name: bars, exact: true }).click();
  await panel.getByRole('checkbox', { name: /Cuenta atrás/ }).setChecked(false);
  await panel.getByRole('button', { name: 'Empezar a grabar' }).click();
};

test('sin ninguna pista con entrada se explica qué falta, y no graba', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await start(page);
  await expect(page.locator('#hint')).toContainText('Elige una entrada');
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'false');
});

test('grabar el micro deja un clip de audio en el playlist, en su canal y por su pista', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await chooseInput(page);
  await start(page);
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Space');
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect(page.locator('.channel .name').nth(4)).toHaveText('Grabación 1');
  // Se abre solo donde ha quedado.
  const clip = page.getByRole('dialog', { name: 'Playlist' }).locator('.clip');
  await expect(clip).toHaveCount(1);
  const { start: from, length } = await clip.evaluate((e) => (e as HTMLElement).dataset);
  expect(Number(from)).toBe(0);
  // A 130 BPM, 1,5 s son 13 pasos.
  expect(Number(length)).toBeGreaterThan(9);
  expect(Number(length)).toBeLessThan(40);
  // El tono llena la onda: no es una raya.
  const box = await clip.locator('path').evaluate((p) => (p as SVGPathElement).getBBox().height);
  expect(box).toBeGreaterThan(0.1);
  // Se deshace de una vez.
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('con una base en el patrón y el playlist vacío, la base suena mientras se graba y queda debajo de lo grabado', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  for (const step of [0, 4, 8, 12]) await page.locator('.channel').first().locator('.step').nth(step).click();
  await page.evaluate(() => {
    Object.assign(window, { hits: 0 });
    new MutationObserver(([{ target }]) => { if ((target as HTMLElement).style.opacity === '0.99') (window as unknown as { hits: number }).hits++; })
      .observe(document.querySelector('.pilot')!, { attributeFilter: ['style'] });
  });
  await chooseInput(page);
  await start(page);
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  // Se sigue oyendo lo que se oía: el patrón, dando vueltas.
  await expect(page.locator('#mode-pattern')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => (window as unknown as { hits: number }).hits)).toBeGreaterThan(5);
  await page.keyboard.press('Space');
  // Con darle a reproducir se oyen las dos cosas: en modo canción y con el playlist a la vista.
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  const clips = page.getByRole('dialog', { name: 'Playlist' }).locator('.clip');
  await expect(clips).toHaveCount(2);
  const [base, take] = (await clips.evaluateAll((all) => all.map((e) => {
    const { track, start, length } = (e as HTMLElement).dataset;
    return { track: Number(track), start: Number(start), length: Number(length), name: e.querySelector('span')!.textContent };
  }))).sort((a, b) => a.track - b.track);
  expect(base).toEqual({ track: 0, start: 0, length: expect.any(Number), name: 'Patrón 1' });
  expect(take).toEqual({ track: 1, start: 0, length: expect.any(Number), name: 'Grabación 1' });
  // Las vueltas enteras que hagan falta para que no se quede sin base.
  expect(base.length % 16).toBe(0);
  expect(base.length).toBeGreaterThanOrEqual(take.length);
  expect(base.length - take.length).toBeLessThan(16);
  // Se deshace de una vez.
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(clips).toHaveCount(0);
  await expect(page.locator('.channel').first().locator('.step[aria-pressed="true"]')).toHaveCount(4);
});

test('grabar en bucle deja una toma por vuelta: se cortan juntas y se elige cuál suena en cada trozo', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await chooseInput(page);
  await page.getByRole('button', { name: 'Playlist' }).click();
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  await snapToBeats(page);
  const lanes = (await playlist.locator('.lanes').boundingBox())!;
  const ruler = (await playlist.locator('.ruler').boundingBox())!;
  const [px, row] = await playlist.locator('.lanes').evaluate((e) => ['--px', '--row'].map((v) => Number(getComputedStyle(e).getPropertyValue(v))));
  // La canción está vacía: el bucle es su primer compás, 1,85 s.
  await page.mouse.click(lanes.x + 2, ruler.y + 8, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Añadir bucle' }).click();
  await start(page);
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(4600);
  await page.keyboard.press('Space');
  await expect(page.locator('.channel')).toHaveCount(5);
  const state = () => playlist.locator('.clip').evaluateAll((all) => all.map((e) => {
    const { track, start, length } = (e as HTMLElement).dataset;
    return [Number(track), Number(start), Number(length), e.classList.contains('muted'), e.querySelector('span')!.textContent];
  }).sort((a, b) => Number(a[0]) - Number(b[0]) || Number(a[1]) - Number(b[1])));
  const takes = await state();
  expect(takes.slice(0, 2)).toEqual([[0, 0, 16, true, 'Grabación 1 · 1'], [1, 0, 16, false, 'Grabación 1 · 2']]);
  expect(takes.length).toBeLessThanOrEqual(3);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await playlist.getByRole('button', { name: /^Cortar/ }).click();
  await page.mouse.click(lanes.x + 8 * px, lanes.y + 0.5 * row);
  await playlist.getByRole('button', { name: /^Silenciar/ }).click();
  await page.mouse.click(lanes.x + 12 * px, lanes.y + 0.5 * row);
  expect((await state()).slice(0, 4).map((x) => x.slice(0, 4))).toEqual([[0, 0, 8, true], [0, 8, 8, false], [1, 0, 8, false], [1, 8, 8, true]]);
});

/** Las tomas del playlist: pista, dónde empieza, lo que dura y si está callada. */
const takesOf = (page: Page) => page.getByRole('dialog', { name: 'Playlist' }).locator('.clip').evaluateAll((all) => all
  .filter((e) => e.querySelector('span')!.textContent!.startsWith('Grabación'))
  .map((e) => [Number((e as HTMLElement).dataset.track), Number((e as HTMLElement).dataset.start), Number((e as HTMLElement).dataset.length), e.classList.contains('muted')])
  .sort((a, b) => Number(a[0]) - Number(b[0])));

test('con los compases elegidos, cada vuelta es una toma, sin poner ningún bucle', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  await chooseInput(page);
  // La canción está vacía: da la vuelta igual, a los dos compases, 2 s.
  await start(page, '2');
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(4800);
  await page.keyboard.press('Space');
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect.poll(() => takesOf(page)).toHaveLength(3);
  expect((await takesOf(page)).slice(0, 2)).toEqual([[0, 0, 32, true], [1, 0, 32, false]]);
});

test('se vuelve a grabar solo un trozo: se oye lo de antes, para solo y la toma vieja calla justo ahí', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
  test.slow();
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  await chooseInput(page);
  await start(page);
  await page.waitForTimeout(4600);
  await page.keyboard.press('Space');
  await expect.poll(() => takesOf(page)).toHaveLength(1);
  const [[, , whole]] = await takesOf(page);
  // El tercer compás, desde el menú de la regla.
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  const lanes = (await playlist.locator('.lanes').boundingBox())!;
  const ruler = (await playlist.locator('.ruler').boundingBox())!;
  const px = await playlist.locator('.lanes').evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--px')));
  await page.mouse.click(lanes.x + 36 * px, ruler.y + 8, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Volver a grabar este trozo' }).click();
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  // Dos compases antes, uno que se graba y un poco más: 3,5 s, y se para sola.
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'false', { timeout: 8000 });
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => takesOf(page)).toHaveLength(4);
  expect((await takesOf(page)).sort((a, b) => Number(a[0]) - Number(b[0]) || Number(a[1]) - Number(b[1])))
    .toEqual([[0, 0, 32, false], [0, 32, 16, true], [0, 48, Number(whole) - 48, false], [1, 32, 16, false]]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // Un solo paso.
  await page.keyboard.press('Control+z');
  await expect.poll(() => takesOf(page)).toEqual([[0, 0, whole, false]]);
});

test('con la base en el patrón, las tomas quedan encima de ella', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  for (const step of [0, 4, 8, 12]) await page.locator('.channel').first().locator('.step').nth(step).click();
  await chooseInput(page);
  await start(page, '2');
  await expect(page.locator('#mode-pattern')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(4800);
  await page.keyboard.press('Space');
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect.poll(() => takesOf(page)).toHaveLength(3);
  expect((await takesOf(page)).slice(0, 2)).toEqual([[1, 0, 32, true], [2, 0, 32, false]]);
  const base = page.getByRole('dialog', { name: 'Playlist' }).locator('.clip').filter({ hasText: 'Patrón 1' });
  await expect(base).toHaveAttribute('data-length', '32');
});

test('lo que se toca encima de lo que se oye queda grabado en su sitio', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Se mide con el micro de Chromium');
  test.slow();
  // El músico perfecto: su micro recoge lo que sale por los altavoces, cuando sale.
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showSaveFilePicker');
    // Lo que tardan unos cascos Bluetooth.
    Object.defineProperty(AudioContext.prototype, 'outputLatency', { value: 0.15 });
    const real = AudioNode.prototype.connect as (this: AudioNode, ...to: unknown[]) => AudioNode;
    let out: AudioNode | undefined;
    AudioNode.prototype.connect = function (this: AudioNode, ...to: unknown[]) {
      if (to[0] instanceof AudioDestinationNode && this.context instanceof AudioContext) out ??= this;
      return real.apply(this, to);
    } as typeof AudioNode.prototype.connect;
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = out!.context as AudioContext;
      const room = new DelayNode(ctx, { delayTime: ctx.outputLatency });
      const air = new GainNode(ctx, { gain: 0.3 });
      const mic = ctx.createMediaStreamDestination();
      real.call(out!, room);
      room.connect(air).connect(mic);
      return mic.stream;
    };
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().locator('.step').nth(4).click();
  await chooseInput(page);
  await start(page);
  await page.waitForTimeout(3000);
  await page.keyboard.press('Space');
  await expect(page.locator('.channel')).toHaveCount(5);

  const led = (n: number) => page.locator('.channel').nth(n).locator('.led');
  /** El primer golpe del archivo exportado, en segundos. */
  const first = async () => {
    await page.getByRole('button', { name: 'Navegador' }).click();
    await page.getByRole('button', { name: 'Exportar…' }).click();
    const win = page.getByRole('dialog', { name: 'Exportar', exact: true });
    const download = page.waitForEvent('download');
    await win.getByRole('button', { name: 'Exportar', exact: true }).click();
    const bytes = [...await readFile(await (await download).path())];
    await win.getByRole('button', { name: 'Cerrar' }).click();
    await page.getByRole('button', { name: 'Navegador' }).click();
    return page.evaluate(async (bytes) => {
      const x = (await new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(bytes).buffer)).getChannelData(0);
      const top = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      return x.findIndex((v) => Math.abs(v) > top / 10) / 48000;
    }, bytes);
  };
  await led(4).click();
  const played = await first();
  await led(4).click();
  await led(0).click();
  const recorded = await first();
  expect(played).toBeCloseTo((4 * 15) / 130, 2);
  // El paso del micro por el navegador ya lleva unos 10 ms, y este no lo dice.
  expect(Math.abs(recorded - played)).toBeLessThan(0.03);
});

test('si la entrada ha saturado, se dice al acabar: esa toma ya no tiene arreglo', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'El micro de pega es de Chromium');
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const loud = new GainNode(ctx, { gain: 4 });
      const out = new MediaStreamAudioDestinationNode(ctx);
      const wave = new OscillatorNode(ctx, { frequency: 200 });
      wave.connect(loud).connect(out);
      wave.start();
      return out.stream;
    };
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await chooseInput(page);
  await start(page);
  await page.waitForTimeout(1500);
  await page.locator('#record').click();
  await expect(page.locator('#hint')).toContainText('La entrada ha saturado (×1)');
});
