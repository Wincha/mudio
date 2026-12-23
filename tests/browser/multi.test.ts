import { expect, test, type Page } from '@playwright/test';
import { makeSf2 } from '../sound/sf2.ts';
import { saved } from './stored.ts';

/** Un wav de 16 bits, mono: un seno. */
function wav(hz: number, seconds = 1, rate = 22050): Buffer {
  const frames = Math.round(rate * seconds);
  const out = Buffer.alloc(44 + frames * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + frames * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) out.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + i * 2);
  return out;
}

const drop = (page: Page, files: { name: string; buffer: Buffer }[], target = '#workspace') => page.locator(target).first().evaluate((el, files) => {
  const dataTransfer = new DataTransfer();
  for (const [name, bytes] of files) dataTransfer.items.add(new File([new Uint8Array(bytes as number[])], name as string));
  el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
}, files.map(({ name, buffer }) => [name, [...buffer]] as const));

const loudness = async (page: Page) => Number(await page.getByRole('meter').getAttribute('aria-valuenow'));

test('un SoundFont soltado en el rack: su canal, sus presets, cómo suena, y vuelve al recargar', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await drop(page, [{ name: 'prueba.sf2', buffer: Buffer.from(makeSf2()) }]);
  const row = page.locator('.channel').nth(4);
  await expect(row.locator('.name')).toHaveText('Piano');
  await expect(row).not.toHaveClass(/empty/);
  for (const step of [0, 4, 8, 12]) await row.locator('.step').nth(step).click();
  await row.locator('.name').click();
  const own = page.getByRole('dialog', { name: 'Piano', exact: true });
  const preset = own.getByRole('combobox', { name: 'Instrumento del archivo' });
  await expect(preset.locator('option')).toHaveText(['0:003 Piano', '128:000 Bateria']);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  await page.locator('#play').click();
  await expect.poll(() => loudness(page)).toBeGreaterThan(-40);
  await page.locator('#stop').click();

  // Otro del mismo archivo, sin volver a buscarlo; y deshacer vuelve al anterior.
  await preset.selectOption({ index: 1 });
  await expect(row.locator('.name')).toHaveText('Bateria');
  await own.or(page.getByRole('dialog', { name: 'Bateria', exact: true })).locator('.window-header').click();
  await page.keyboard.press('Control+z');
  await expect(row.locator('.name')).toHaveText('Piano');

  await saved(page);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect(page.locator('.channel.missing')).toHaveCount(0);
  await expect(row.locator('.name')).toHaveText('Piano');
  await page.locator('#play').click();
  await expect.poll(() => loudness(page)).toBeGreaterThan(-40);
  await page.locator('#stop').click();
  await row.locator('.name').click();
  await expect(own.locator('.bank b')).toHaveText('Piano');
  await expect(preset).toBeHidden();
});

test('un SFZ: de su carpeta coge sus samples; suelto, dice lo que le falta', async ({ page }) => {
  // Sin el selector nativo, la carpeta se elige con un `input`.
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showDirectoryPicker'); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Multisample', exact: true }).click();
  await page.locator('.channel .name').nth(4).click();
  const win = page.getByRole('dialog', { name: 'Multisample', exact: true });
  await expect(page.locator('.channel').nth(4)).toHaveClass(/empty/);
  await expect(win.locator('.bank')).toContainText('Sin samples');
  await drop(page, [{ name: 'solo.sfz', buffer: Buffer.from('<region> sample=no.wav') }], '.bank');
  await expect(win.getByRole('status')).toContainText('solo nombra sus samples');
  // Y si lo soltado no se puede leer, el canal sigue como estaba.
  await drop(page, [{ name: 'roto.sf2', buffer: Buffer.from('nada') }], '.bank');
  await expect(win.getByRole('status')).toContainText('roto.sf2');

  await page.evaluate(() => {
    // Playwright no sabe poner carpetas en un `input` con archivos hechos aquí: se le ponen al abrirse.
    HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
      const { files } = window as unknown as { files: File[] };
      Object.defineProperty(this, 'files', { value: files });
      this.onchange?.(new Event('change'));
    };
  });
  await page.evaluate((files) => {
    (window as unknown as { files: File[] }).files = files.map(([path, bytes]) => {
      const file = new File([new Uint8Array(bytes as number[])], (path as string).split('/').at(-1)!);
      Object.defineProperty(file, 'webkitRelativePath', { value: path });
      return file;
    });
  }, [
    ['Mi piano/sfz/Suave.sfz', [...Buffer.from('<control> default_path=..\\Samples\\ <region> sample=do.wav key=60 loop_mode=loop_continuous <region> sample=falta.wav key=61')]],
    ['Mi piano/sfz/Fuerte.sfz', [...Buffer.from('<region> sample=../samples/do.wav pitch_keycenter=48')]],
    ['Mi piano/Samples/do.wav', [...wav(261.6)]],
  ] as const);
  await win.getByRole('button', { name: 'Carpeta SFZ…' }).click();
  const row = page.locator('.channel').nth(4);
  await expect(row.locator('.name')).toHaveText('Fuerte');
  const options = page.getByRole('combobox', { name: 'Instrumento del archivo' });
  await expect(options.locator('option')).toHaveText(['Fuerte', 'Suave']);
  await options.selectOption({ index: 1 });
  await expect(row.locator('.name')).toHaveText('Suave');
  await expect(page.locator('#hint')).toContainText('faltan: 1');
});

test('suena a su nota, con sus zonas, también al exportar y con el tono del canal', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async (font) => {
    const { renderProject, defaultProject, createSynth, readSoundFont, encodeBank, decodeSample } = window.studio;
    const bank = { name: 'x', ...readSoundFont(new Uint8Array(font).buffer).read(0) };
    const file = encodeBank(bank);
    const play = async (note: number, change = {}, root = 60) => {
      const state = defaultProject();
      const [c] = state.channels;
      c.synth = createSynth('multi', change);
      c.params = { ...c.params, root };
      state.patterns[0].notes = { [c.id]: [[0, 8, note, 0, 0.78, 0]] };
      const sample = await decodeSample(new OfflineAudioContext(1, 1, 48000), file.slice(0));
      const { channels: [x] } = await renderProject(state, async () => sample, { pattern: 1, ending: 'tail', sampleRate: 48000 });
      let turns = 0;
      for (let i = 12001; i < 36000; i++) if (x[i - 1] <= 0 && x[i] > 0) turns++;
      return { hz: turns * 2, seconds: x.length / 48000, level: x.slice(12000, 36000).reduce((a, b) => Math.max(a, Math.abs(b)), 0) };
    };
    // Raíz 57 a 220,5 Hz y una octava y 5 centésimas de más, del preset.
    return { low: await play(57), up: await play(60), high: await play(60, {}, 48), none: await play(39), long: await play(57, { release: 3 }) };
  }, [...new Uint8Array(makeSf2())]);
  expect(Math.abs(r.low.hz - 442)).toBeLessThan(5);
  expect(Math.abs(r.up.hz - 526)).toBeLessThan(6);
  expect(Math.abs(r.high.hz - 1052)).toBeLessThan(10);
  expect(r.low.level).toBeGreaterThan(0.01);
  expect(r.none.level).toBe(0);
  expect(r.long.seconds).toBeGreaterThan(r.low.seconds + 1);
});

test('su pestaña cabe en un móvil', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Multisample', exact: true }).click();
  await page.locator('.channel .name').nth(4).click();
  const win = page.getByRole('dialog', { name: 'Multisample', exact: true });
  await expect(win.getByRole('button', { name: 'SoundFont…' })).toBeVisible();
  if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 });
  await expect.poll(() => win.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => (e as HTMLElement).checkVisibility() && !e.closest('.piano') && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
});
