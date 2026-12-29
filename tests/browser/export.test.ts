import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { readWavLoop } from '../../src/core/sample-loop.ts';
import { openZip } from '../../src/core/zip.ts';

/** Safari separa las tildes de su letra en el nombre de lo que descarga: se lee igual, pero no son las mismas letras. */
const nameOf = (file: Download) => file.suggestedFilename().normalize();

test('lo exportado es lo que suena: canción, finales y bucle', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s; un compás, 76800 muestras.
    const [kick, clap] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    Object.assign(clap, { volume: 1, mixerTrack: 2 });
    const note = (start: number) => [start, 0, 60, 0, 0.78, 0] as [number, number, number, number, number, number];
    state.patterns[0].notes = { [kick.id]: [note(0), note(15)] };
    state.patterns.push({ id: 2, name: 'B', notes: { [clap.id]: [note(0)] } });
    state.clips = [{ pattern: 1, track: 0, start: 0 }, { pattern: 2, track: 1, start: 16 }];
    // Medio segundo: la nota del último paso se sale 0,4 s.
    const sample = async (id: string) => synthSample(() => (id === 'kit:Kick' ? 0.25 : 0.5), 0.5);
    const at = (x: Float32Array, seconds: number) => Number(x[Math.round(seconds * 48000)].toFixed(4));
    const render = async (options: object) => {
      const { channels: [l], sampleRate } = await renderProject(state, sample, { ending: 'tail', sampleRate: 48000, ...options });
      return { l, seconds: l.length / sampleRate };
    };
    const seen: number[] = [];
    const song = await render({ progress: (x: number) => seen.push(x) });
    const pattern = await render({ pattern: 1 });
    const cut = await render({ pattern: 1, ending: 'cut' });
    const loop = await render({ pattern: 1, ending: 'loop' });
    state.mixer = [{ track: 1, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 3, level: 1 }], effects: [] }, { track: 3, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [{ slot: 0, id: 'reverb', on: true, mix: 0.5, params: { size: 0.5, seconds: 2, predelay: 0, lowCut: 20, highCut: 20000 } }] }];
    const reverb = await render({ pattern: 1 });
    clap.muted = true;
    const muted = await render({});
    return {
      song: [song.seconds, at(song.l, 0), at(song.l, 0.2), at(song.l, 1), at(song.l, 1.55), at(song.l, 1.7), at(song.l, 2.2)],
      pattern: [pattern.seconds, at(pattern.l, 1.9)],
      cut: [cut.seconds, at(cut.l, 1.59)],
      // Al empezar suena además lo que quedaba de la vuelta anterior.
      loop: [loop.seconds, at(loop.l, 0.2), at(loop.l, 0.45), at(loop.l, 1), at(loop.l, 1.59)],
      reverb: reverb.seconds,
      muted: at(muted.l, 1.95),
      progress: seen.length > 5 && seen.every((x, i) => x <= 1 && (i === 0 || x >= seen[i - 1])),
    };
  });
  expect(r.song).toEqual([3.2, 0.25, 0.25, 0, 0.25, 0.75, 0]);
  expect(r.pattern).toEqual([2, 0.25]);
  expect(r.cut).toEqual([1.6, 0.25]);
  expect(r.loop).toEqual([1.6, 0.5, 0.25, 0, 0.25]);
  expect(r.reverb).toBeGreaterThan(3.5);
  expect(r.reverb).toBeLessThan(8);
  expect(Math.abs(r.muted)).toBeLessThan(0.45);
  expect(r.progress).toBe(true);
});

test('el volumen general y el swing grabados también salen en lo exportado', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s.
    const [kick, clap] = state.channels;
    Object.assign(kick, { volume: 1 });
    Object.assign(clap, { volume: 1 });
    const note = (start: number) => [start, 0, 60, 0, 0.78, 0] as [number, number, number, number, number, number];
    const at = (x: Float32Array, seconds: number) => Number(x[Math.round(seconds * 48000)].toFixed(4));
    const sample = async (id: string) => synthSample(() => 0.25, id === 'kit:Kick' ? 1.6 : 0.02);
    const render = async () => (await renderProject(state, sample, { pattern: 1, ending: 'cut', sampleRate: 48000 })).channels[0];
    // A la mitad desde el paso 8.
    state.patterns[0].notes = { [kick.id]: [note(0)] };
    state.patterns[0].lanes = { 'main.volume': [0, 1, 8, 0.5] };
    const volume = await render();
    // A tope desde el paso 8: el 9 se retrasa medio paso, y el 1 no.
    state.patterns[0].notes = { [clap.id]: [note(1), note(9)] };
    state.patterns[0].lanes = { 'main.swing': [0, 0, 8, 1] };
    const swing = await render();
    return { volume: [at(volume, 0.4), at(volume, 1.2)], swing: [at(swing, 0.11), at(swing, 0.91), at(swing, 0.96)] };
  });
  expect(r.volume).toEqual([0.25, 0.125]);
  expect(r.swing).toEqual([0.25, 0, 0.25]);
});

test('el tempo grabado mueve las notas y alarga lo exportado', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s; a 75, 0,2 s.
    const [, clap] = state.channels;
    clap.volume = 1;
    const note = (start: number) => [start, 0, 60, 0, 0.78, 0] as [number, number, number, number, number, number];
    state.patterns[0].notes = { [clap.id]: [note(0), note(4), note(8), note(12)] };
    state.patterns[0].lanes = { 'main.tempo': [4, (75 - 10) / 512] };
    const out = (await renderProject(state, async () => synthSample(() => 0.25, 0.02), { pattern: 1, ending: 'cut', sampleRate: 48000 })).channels[0];
    const at = (seconds: number) => Number(out[Math.round(seconds * 48000)].toFixed(4));
    return { seconds: out.length / 48000, hits: [0.01, 0.41, 0.81, 1.21, 2.01].map(at) };
  });
  expect(r.seconds).toBeCloseTo(0.4 + 12 * 0.2, 3);
  expect(r.hits).toEqual([0.25, 0.25, 0, 0.25, 0.25]);
});

test('cancelar a medias acaba enseguida', async ({ page }) => {
  await page.goto('/bench.html');
  const name = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.patterns[0].notes = { 1: [[0, 0, 60, 0, 0.78, 0]] };
    state.clips = [{ pattern: 1, track: 0, start: 0 }, { pattern: 1, track: 0, start: 16000 }];
    const stop = new AbortController();
    try {
      await renderProject(state, async () => synthSample(() => 0.5, 1), {
        ending: 'cut', sampleRate: 48000, signal: stop.signal, progress: () => stop.abort(),
      });
      return 'acabó';
    } catch (e) {
      return (e as Error).name;
    }
  });
  expect(name).toBe('AbortError');
});

const win = (page: Page) => page.getByRole('dialog', { name: 'Exportar', exact: true });
async function openExport(page: Page) {
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  await expect(win(page)).toBeVisible();
}

test('se exporta desde el navegador, y el archivo se puede abrir', async ({ page }) => {
  // Exporta de verdad: con la máquina cargada pasa de los 15 s.
  test.slow();
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await page.locator('.channel').first().locator('.step').first().click();
  await openExport(page);
  // Sin playlist, se ofrece el patrón.
  await expect(win(page).locator('.export-info')).toContainText('Patrón 1 · 0:02');
  await win(page).getByRole('button', { name: 'Formato' }).click();
  await page.getByRole('menu').getByText('WAV de 16 bits').click();
  const download = page.waitForEvent('download');
  await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
  const file = await download;
  expect(nameOf(file)).toBe('Sin título - Patrón 1.wav');
  await expect(win(page).getByRole('status')).toHaveText(/^Exportado: Sin título - Patrón 1\.wav −\d+\.\d LUFS, pico de −?\d+\.\d dBTP\.$/);
  const bytes = [...await readFile(await file.path())];
  const [seconds, channels, peak] = await page.evaluate(async (bytes) => {
    const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(bytes).buffer);
    return [audio.duration, audio.numberOfChannels, Math.max(...audio.getChannelData(0))];
  }, bytes);
  expect(seconds).toBeCloseTo((16 * 15) / 130, 2);
  expect(channels).toBe(2);
  expect(peak).toBeGreaterThan(0.3);

  // Llevado a un nivel, queda en él o se dice por qué no.
  await win(page).getByRole('button', { name: 'Sonoridad' }).click();
  await page.getByRole('menuitemcheckbox', { name: '−23 LUFS, televisión' }).click();
  const quiet = page.waitForEvent('download');
  await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
  await quiet;
  await expect(win(page).getByRole('status')).toContainText('−23.0 LUFS');
  await win(page).getByRole('button', { name: 'Sonoridad' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Tal como suena' }).click();

  // Los dos FLAC se abren, y a 24 bits el audio es el mismo que el del WAV.
  const save = async (format: string) => {
    await win(page).getByRole('button', { name: 'Formato' }).click();
    await page.getByRole('menu').getByText(format).click();
    const next = page.waitForEvent('download');
    await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
    const saved = await next;
    return { name: saved.suggestedFilename(), bytes: [...await readFile(await saved.path())] };
  };
  const [wav, flac, small] = [await save('WAV de 24 bits'), await save('FLAC de 24 bits'), await save('FLAC de 16 bits')];
  expect(flac.name).toBe('Sin título - Patrón 1.flac');
  expect(flac.bytes.length).toBeLessThan(wav.bytes.length * 0.8);
  // A 16 bits hasta el silencio lleva su ruido, que no se puede comprimir.
  expect(small.bytes.length).toBeLessThan(wav.bytes.length * 0.5);
  const [frames, worst, worst16] = await page.evaluate(async (files) => {
    const [a, b, c] = await Promise.all(files.map((f) => new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(f).buffer)));
    const [x, y, z] = [a, b, c].map((s) => s.getChannelData(1));
    const apart = (one: Float32Array) => one.reduce((most, v, i) => Math.max(most, Math.abs(v - x[i])), 0);
    return [[a.length, b.length, c.length], apart(y), apart(z)];
  }, [wav.bytes, flac.bytes, small.bytes]);
  expect(new Set(frames).size).toBe(1);
  expect(worst).toBeLessThan(2 ** -22);
  expect(worst16).toBeLessThan(2 ** -13);

  await win(page).getByRole('button', { name: 'Qué' }).click();
  await page.getByRole('menu').getByText('Canción').click();
  await expect(win(page).locator('.export-info')).toContainText('El playlist está vacío');
  await expect(win(page).getByRole('button', { name: 'Exportar', exact: true })).toBeDisabled();
});

test('si el limitador de la salida ha tenido que trabajar, lo exportado lo dice', async ({ page }) => {
  await page.goto('/bench.html');
  const peaks = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    const [kick] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 0 });
    state.patterns[0].notes = { [kick.id]: [[0, 0, 60, 0, 0.78, 0]] };
    const run = async (level: number) => {
      let peak = 0;
      await renderProject(state, async () => synthSample(() => level, 0.5), { pattern: 1, ending: 'tail', sampleRate: 48000, onPeak: (x: number) => { peak = x; } });
      return peak;
    };
    return [await run(0.5), await run(2)];
  });
  expect(peaks[0]).toBeCloseTo(0.5, 2);
  expect(peaks[1]).toBeCloseTo(2, 1);
});

test('con selector de archivos escribe donde se elige; si se cancela, no deja un archivo vacío', async ({ page }) => {
  await page.addInitScript(() => {
    const log: string[] = [];
    Object.assign(window, {
      log,
      showSaveFilePicker: async ({ suggestedName: name }: { suggestedName: string }) => ({
        name, getFile: async () => new File([], name), remove: async () => { log.push('quitado'); },
        createWritable: async () => ({ write: async (b: Blob) => { log.push(b.size > 1000 ? 'escrito' : 'vacío'); }, close: async () => {} }),
      }),
    });
  });
  const log = () => page.evaluate(() => (window as unknown as { log: string[] }).log);
  await page.goto('/');
  await page.locator('.channel').first().locator('.step').first().click();
  await openExport(page);
  const go = win(page).getByRole('button', { name: 'Exportar', exact: true });
  await go.click();
  await expect(win(page).getByRole('status')).toContainText('Exportado');
  expect(await log()).toEqual(['escrito']);
  await go.click();
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('.export .key')].find((b) => b.textContent === 'Cancelar')!.click());
  await expect(go).toBeVisible();
  await expect.poll(log).toEqual(['escrito', 'quitado']);
  await expect(win(page).getByRole('status')).toBeEmpty();
});

test('mientras se codifica, la barra avanza y se puede cancelar', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await page.locator('.channel').first().locator('.step').first().click();
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  await win(page).getByRole('button', { name: 'Formato' }).click();
  await page.getByRole('menu').getByText('MP3 de 192 kbps').click();
  // Un codificador que no acaba nunca: dice por dónde va y espera.
  await page.evaluate(() => {
    const Real = Worker;
    const w = window as unknown as { stopped: number };
    w.stopped = 0;
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        const encoder = String(url).includes('encode.worker');
        super(encoder ? URL.createObjectURL(new Blob(['onmessage = () => postMessage(0.5)'])) : url, encoder ? undefined : options);
        if (encoder) this.terminate = () => { w.stopped++; super.terminate(); };
      }
    };
  });
  const files: unknown[] = [];
  page.on('download', (d) => files.push(d));
  await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
  const bar = win(page).getByRole('progressbar');
  await expect(bar).toHaveJSProperty('value', 0.75);
  await win(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(win(page).getByRole('button', { name: 'Exportar', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { stopped: number }).stopped)).toBe(1);
  expect(files).toEqual([]);
});

test('lo exportado lleva la información del proyecto, y se sigue abriendo', async ({ page }) => {
  // Exporta en varios formatos y los vuelve a abrir.
  test.slow();
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await page.locator('.channel').first().locator('.step').first().click();
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Información del proyecto…' }).click();
  const info = page.getByRole('dialog', { name: 'Información del proyecto' });
  await info.getByLabel('Título').fill('Mi tema');
  await info.getByLabel('Autor').fill('Yo');
  await info.getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  const save = async (format: string) => {
    await win(page).getByRole('button', { name: 'Formato' }).click();
    await page.getByRole('menu').getByText(format).click();
    const next = page.waitForEvent('download');
    await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
    return [...await readFile(await (await next).path())];
  };
  const [wav, flac, mp3] = [await save('WAV de 16 bits'), await save('FLAC de 16 bits'), await save('MP3 de 192 kbps')];
  const text = (bytes: number[]) => Buffer.from(bytes).toString('latin1');
  expect(text(wav)).toMatch(/INAM[\s\S]{4}Mi tema\0/);
  expect(text(wav)).toMatch(/IART[\s\S]{4}Yo\0/);
  expect(text(flac)).toContain('TITLE=Mi tema');
  expect(text(flac)).toContain('ARTIST=Yo');
  const lengths = await page.evaluate(async (files) => Promise.all(files.map(async (f) =>
    (await new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(f).buffer)).length)), [wav, flac]);
  expect(lengths[0]).toBeGreaterThan(0);
  expect(lengths[1]).toBe(lengths[0]);

  // El MP3 lo abre el navegador, suena igual y ocupa lo que dice.
  expect(text(mp3).slice(0, 3)).toBe('ID3');
  expect(Buffer.from(mp3).includes(Buffer.from('Mi tema', 'utf16le'))).toBe(true);
  const { seconds, near } = await page.evaluate(async ([a, b]) => {
    const [x, y] = await Promise.all([a, b].map((f) => new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(f).buffer)));
    const [p, q] = [x.getChannelData(0), y.getChannelData(0)];
    // Según el navegador, lleva o no delante lo que tarda el decodificador: se alinea.
    let best = Infinity;
    const power = p.reduce((sum, v) => sum + v * v, 0);
    for (let late = 0; late < 2400; late++) {
      let off = 0;
      for (let i = 0; i < 20000; i++) off += (p[i] - (q[i + late] ?? 0)) ** 2;
      best = Math.min(best, off);
    }
    return { seconds: [x.duration, y.duration], near: 10 * Math.log10(power / best) };
  }, [wav, mp3]);
  expect(near).toBeGreaterThan(15);
  expect(Math.abs(seconds[0] - seconds[1])).toBeLessThan(0.08);
  expect(mp3.length / (seconds[1] * 24000)).toBeCloseTo(1, 1);
});

test('lo exportado se comparte con otra aplicación si el aparato sabe con ese archivo', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'showSaveFilePicker');
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.assign(navigator, {
      canShare: ({ files }: ShareData) => files!.every((f) => f.type.startsWith('audio/') && f.type !== 'audio/midi'),
      share: async ({ files, title }: ShareData) => { shared.push(`${title} ${files![0].name} ${files![0].type} ${files![0].size > 1000}`); },
    });
  });
  await page.goto('/');
  await page.locator('.channel').first().locator('.step').first().click();
  await openExport(page);
  const share = win(page).getByRole('button', { name: 'Compartir…' });
  const save = async (format: string) => {
    await win(page).getByRole('button', { name: 'Formato' }).click();
    await page.getByRole('menu').getByText(format).click();
    const next = page.waitForEvent('download');
    await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
    await next;
    await expect(win(page).getByRole('status')).toContainText('Exportado');
  };
  await expect(share).toBeHidden();
  await save('MP3 de 128 kbps');
  await share.click();
  expect(await page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual(['Sin título - Patrón 1 Sin título - Patrón 1.mp3 audio/mpeg true']);
  // Al cambiar algo, lo exportado ya no es lo que se ve.
  await save('MIDI');
  await expect(share).toBeHidden();
});

test('las pistas sueltas: cada archivo solo lleva lo que pasa por su pista, y todos duran lo mismo', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s.
    const [kick, clap] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    Object.assign(clap, { volume: 1, mixerTrack: 2 });
    const note = (start: number) => [start, 0, 60, 0, 0.78, 0] as [number, number, number, number, number, number];
    state.patterns[0].notes = { [kick.id]: [note(0)], [clap.id]: [note(4)] };
    const sample = async (id: string) => synthSample(() => (id === 'kit:Kick' ? 0.25 : 0.5), id === 'kit:Kick' ? 0.2 : 1);
    const at = (x: Float32Array, seconds: number) => Number(x[Math.round(seconds * 48000)].toFixed(4));
    const render = async (solo?: number) => (await renderProject(state, sample, { pattern: 1, ending: 'tail', sampleRate: 48000, solo })).channels[0];
    const [kickOnly, clapOnly] = [await render(1), await render(2)];
    return {
      kick: [at(kickOnly, 0.1), at(kickOnly, 0.5)], clap: [at(clapOnly, 0.1), at(clapOnly, 0.5)],
      same: kickOnly.length === clapOnly.length,
    };
  });
  expect(r).toEqual({ kick: [0.25, 0], clap: [0, 0.5], same: true });
});

test('en una pista suelta se sigue oyendo lo que le hacen las demás: la cadena lateral, y la cola de sus efectos', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample, createEffect } = window.studio;
    const state = defaultProject();
    state.bpm = 150;
    const [kick, pad] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    Object.assign(pad, { volume: 1, mixerTrack: 2 });
    const note = (start: number) => [start, 0, 60, 0, 0.78, 0] as [number, number, number, number, number, number];
    state.patterns[0].notes = { [kick.id]: [note(8)], [pad.id]: [note(0)] };
    const sample = async (id: string) => synthSample((i) => (id === 'kit:Kick' ? 0.9 : 0.2) * Math.sin(i / 38), id === 'kit:Kick' ? 0.3 : 1.6);
    const compressor = createEffect('compressor');
    // Escucha al bombo, que va por otro grupo.
    Object.assign(compressor.params, { sidechain: 3, threshold: -40, ratio: 20, attack: 0.001, release: 0.05 });
    const track = (track: number, more: object) => ({ track, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 0.8 }], effects: [], ...more });
    state.mixer = [track(1, { sends: [{ track: 3, level: 0.8 }] }), track(2, { effects: [{ slot: 0, ...compressor }] }), track(3, {})];
    const loud = (x: Float32Array, from: number, to: number) => {
      let peak = 0;
      for (let i = Math.round(from * 48000); i < to * 48000; i++) peak = Math.max(peak, Math.abs(x[i] ?? 0));
      return peak;
    };
    const options = { pattern: 1, ending: 'tail', sampleRate: 48000 } as const;
    const alone = (await renderProject(state, sample, { ...options, solo: 2 })).channels[0];
    const mix = (await renderProject(state, sample, options)).channels[0];
    const delay = createEffect('delay');
    Object.assign(delay.params, { time: 4, feedback: 60 });
    state.mixer = [track(1, { effects: [{ slot: 0, ...delay }] }), track(2, {})];
    const whole = (await renderProject(state, sample, options)).channels[0];
    const echoes = (await renderProject(state, sample, { ...options, solo: 1, length: whole.length })).channels[0];
    return { drop: loud(alone, 0.9, 1) / loud(alone, 0.4, 0.7), kick: loud(alone, 1.62, 2), mix: loud(mix, 0.9, 1), tail: loud(echoes, 1.7, 3), same: echoes.length === whole.length };
  });
  // Con el bombo baja, aunque el bombo no salga.
  expect(r.drop).toBeLessThan(0.5);
  expect(r.mix).toBeGreaterThan(0.2);
  expect([r.same, r.tail > 0.05]).toEqual([true, true]);
});

test('cada pista aparte sale en un zip, un archivo por pista con su nombre, y todos igual de largos', async ({ page }) => {
  // Cuatro exportaciones seguidas.
  test.slow();
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('.channel').nth(1).locator('.step').nth(4).click();
  await openExport(page);
  await win(page).getByRole('button', { name: 'Pistas' }).click();
  await page.getByRole('menu').getByText('Cada pista aparte (.zip)').click();
  await expect(win(page).locator('.export-info')).toContainText('4 pistas');
  await win(page).getByRole('button', { name: 'Formato' }).click();
  await page.getByRole('menu').getByText('WAV de 16 bits').click();
  const download = page.waitForEvent('download');
  await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
  const file = await download;
  expect(nameOf(file)).toBe('Sin título - Patrón 1.zip');
  const inside = openZip(new Uint8Array(await readFile(await file.path())));
  // Las que no suenan no se llevan.
  expect([...inside.keys()]).toEqual(['001 Kick.wav', '002 Clap.wav']);
  const files = await Promise.all([...inside.values()].map(async (read) => [...new Uint8Array(await read())]));
  const heard = await page.evaluate(async (files) => Promise.all(files.map(async (f) => {
    const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(f).buffer);
    return [audio.length, Math.max(...audio.getChannelData(0)) > 0.1];
  })), files);
  expect(new Set(heard.map(([length]) => length)).size).toBe(1);
  expect(heard.map(([, loud]) => loud)).toEqual([true, true]);
});

test('con claqueta: por un lado ella y por el otro la canción, tras un compás de entrada; con pistas sueltas, en su archivo', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().locator('.step').first().click();
  await openExport(page);
  const option = async (name: string, pick: string) => {
    await win(page).getByRole('button', { name, exact: true }).click();
    await page.getByRole('menu').getByText(pick, { exact: true }).click();
  };
  const save = async () => {
    const download = page.waitForEvent('download');
    await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
    return new Uint8Array(await readFile(await (await download).path()));
  };
  await option('Formato', 'WAV de 16 bits');
  await option('Claqueta', 'A la izquierda; la canción, a la derecha');
  const bar = 16 * 15 / 130;
  /** El primer segundo en que suena cada lado, y lo que dura. */
  const starts = (file: Uint8Array) => page.evaluate(async (bytes) => {
    const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(bytes).buffer);
    return [0, audio.numberOfChannels - 1].map((c) => audio.getChannelData(c).findIndex((v) => Math.abs(v) > 0.02) / 48000).concat(audio.duration);
  }, [...file]);
  const [click, song] = await starts(await save());
  expect(click).toBeLessThan(0.01);
  expect(Math.abs(song - bar)).toBeLessThan(0.01);

  await option('Pistas', 'Cada pista aparte (.zip)');
  await expect(win(page).getByRole('button', { name: 'Claqueta', exact: true })).toHaveText('En otro archivo');
  const inside = openZip(await save());
  expect([...inside.keys()]).toEqual(['Claqueta.wav', '001 Kick.wav']);
  const [own, kick] = await Promise.all([...inside.values()].map(async (read) => starts(new Uint8Array(await read()))));
  expect(own[0]).toBeLessThan(0.01);
  expect(Math.abs(kick[0] - bar)).toBeLessThan(0.01);
  expect(own[2]).toBe(kick[2]);

  // Un bucle no tiene un principio donde contar.
  await option('Al final', 'Unir con el principio, para bucles');
  await expect(win(page).getByRole('button', { name: 'Claqueta', exact: true })).toBeHidden();
});

test('para ensayar, en cada archivo suena todo, con lo de esa pista por delante', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('.channel').nth(1).locator('.step').nth(8).click();
  await openExport(page);
  await win(page).getByRole('button', { name: 'Pistas' }).click();
  await page.getByRole('menu').getByText('Para ensayar').click();
  const download = page.waitForEvent('download');
  await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
  const inside = openZip(new Uint8Array(await readFile(await (await download).path())));
  expect([...inside.keys()]).toEqual(['000 Todo junto.wav', '001 Kick.wav', '002 Clap.wav']);
  const files = await Promise.all([...inside.values()].map(async (read) => [...new Uint8Array(await read())]));
  // Lo más que suena en la primera mitad, donde está el bombo, y en la segunda, donde está la palma.
  const [mix, kick, clap] = await page.evaluate(async (files) => Promise.all(files.map(async (f) => {
    const x = (await new OfflineAudioContext(2, 1, 48000).decodeAudioData(new Uint8Array(f).buffer)).getChannelData(0);
    const half = Math.round((8 * 15 / 130) * 48000);
    const most = (part: Float32Array) => part.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
    return [most(x.subarray(0, half)), most(x.subarray(half))];
  })), files);
  const db = (a: number, b: number) => 20 * Math.log10(a / b);
  expect([db(kick[0], mix[0]), db(kick[1], mix[1]), db(clap[0], mix[0]), db(clap[1], mix[1])].map((x) => Math.round(x))).toEqual([0, -12, -12, 0]);
});

test('con canales de vídeo se exporta un WebM que el navegador abre, con el audio o sin él', async ({ page, browserName }) => {
  test.slow();
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  test.skip(!await page.evaluate(() => 'VideoEncoder' in window && 'AudioEncoder' in window), `${browserName} no codifica vídeo`);
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Visualizador', exact: true }).click();
  for (const step of [0, 8]) await page.locator('.channel').nth(4).locator('.step').nth(step).click();
  await openExport(page);
  await win(page).getByRole('button', { name: 'Formato' }).click();
  await page.getByRole('menu').getByText('Vídeo WebM').click();
  await expect(win(page).getByRole('button', { name: 'Pistas' })).toBeHidden();
  await expect(win(page).locator('.export-info')).toContainText('1280 × 720');

  const save = async () => {
    const download = page.waitForEvent('download', { timeout: 120_000 });
    await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
    const file = await download;
    expect(nameOf(file)).toBe('Sin título - Patrón 1.webm');
    return [...await readFile(await file.path())];
  };
  /** Lo abre un `<video>`: tamaño y duración, y si la primera imagen tiene algo pintado. */
  const open = (bytes: number[]) => page.evaluate(async (bytes) => {
    const video = document.body.appendChild(document.createElement('video'));
    // En Linux, WebKit solo pinta lo que está en la página.
    Object.assign(video, { muted: true, className: 'unseen' });
    video.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/webm' }));
    await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error('no se abre')); });
    // Un poco dentro, donde ya suena el primer paso.
    video.currentTime = 0.5;
    await new Promise((resolve) => { video.onseeked = resolve; });
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [video.videoWidth, video.videoHeight];
    const g = canvas.getContext('2d')!;
    g.drawImage(video, 0, 0);
    const { data } = g.getImageData(0, 0, canvas.width, canvas.height);
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) > 80) lit++;
    return { width: video.videoWidth, height: video.videoHeight, duration: video.duration, lit };
  }, bytes);
  const has = (bytes: number[], text: string) => Buffer.from(bytes).includes(text);

  const withSound = await save();
  await expect(win(page).getByRole('status')).toHaveText('Exportado: Sin título - Patrón 1.webm');
  expect(has(withSound, 'A_OPUS')).toBe(true);
  const seen = await open(withSound);
  expect(seen).toMatchObject({ width: 1280, height: 720 });
  expect(seen.duration).toBeGreaterThan(1.5);
  // La onda, aunque sea plana, se ve.
  expect(seen.lit).toBeGreaterThan(500);

  await win(page).getByRole('button', { name: 'Sonido' }).click();
  await page.getByRole('menu').getByText('Solo la imagen').click();
  const silent = await save();
  expect(has(silent, 'A_OPUS')).toBe(false);
  expect((await open(silent)).width).toBe(1280);
});

test('los clips de audio suenan en su sitio, cortados, y con el tono de su canal', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s.
    const [kick] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    // Una rampa: lo que vale dice por dónde va del sample.
    const sample = async () => synthSample((i) => i / 48000 / 4, 2);
    const at = (x: Float32Array, seconds: number) => Number(x[Math.round(seconds * 48000)]?.toFixed(3));
    const render = async (ending: 'cut' | 'loop' | 'tail') => (await renderProject(state, sample, { ending, sampleRate: 48000 })).channels[0];
    state.clips = [{ audio: kick.id, seconds: 2, track: 0, start: 4, length: 6 }, { audio: kick.id, seconds: 2, track: 0, start: 12, skip: 1 }];
    const cut = await render('cut');
    const two = [at(cut, 0.2), at(cut, 0.6), at(cut, 0.9), at(cut, 1.1), at(cut, 1.4), at(cut, 2)];
    kick.params.root = 48;
    state.clips = [{ audio: kick.id, seconds: 1, track: 0, start: 0 }, { audio: kick.id, seconds: 1, track: 1, start: 16, skip: 0.5 }];
    const high = await render('cut');
    kick.muted = true;
    const muted = await render('cut');
    return { two, high: [at(high, 0.5), at(high, 1.1), at(high, 1.7)], muted: muted.every((x) => x === 0), length: high.length / 48000 };
  });
  expect(r.two).toEqual([0, 0.05, 0.125, 0, 0.3, 0.45]);
  expect(r.high).toEqual([0.25, 0, 0.3]);
  expect(r.muted).toBe(true);
  expect(r.length).toBe(3.2);
});

test('un clip de audio suena en vivo desde la mitad y calla al silenciar su canal', async ({ page, browserName }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Song, createMaster, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000 * 2, 48000);
    const master = await createMaster(ctx);
    const channel = await Channel.create(ctx, '', synthSample((i) => i / 48000 / 4, 2), master);
    channel.volume = 1;
    const song = new Song();
    song.bpm = 150;
    song.addChannel(channel);
    song.mode = 'song';
    song.clips.push({ audio: channel, track: 0, start: 4 });
    song.edited();
    song.rewind(10);
    channel.follow({ time: 0, step: 10, stepSeconds: 0.1 });
    await channel.flush();
    song.position = () => 18;
    // Firefox no sabe pararse a mitad de un cálculo: allí solo se comprueba por dónde entra.
    if ('suspend' in ctx) void ctx.suspend(0.8).then(async () => {
      channel.muted = true;
      await channel.flush();
      await ctx.resume();
    });
    const x = (await ctx.startRendering()).getChannelData(0);
    return [0.2, 0.7, 1.2].map((s) => Number(x[Math.round(s * 48000)].toFixed(3)));
  });
  // Desde el paso 10: 0,6 s dentro del sample.
  expect(r).toEqual([0.2, 0.325, browserName === 'firefox' ? 0.45 : 0]);
});

test('un canal pasado a audio suena igual que él, aunque pase de cero, y sabe en qué tiempo empieza', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { freezeChannel, renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s.
    const [kick, clap] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    const note = (start: number) => [start, 0, 60, 0, 0.78, 0] as [number, number, number, number, number, number];
    // Los dos bajos a la vez pasarían de cero: el limitador no tiene que tocarlo.
    state.patterns[0].notes = { [kick.id]: [note(5), note(6), note(7)], [clap.id]: [note(0)] };
    state.clips = [{ pattern: 1, track: 0, start: 16 }];
    state.mixer = [{ track: 1, name: '', volume: 0.5, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [] }];
    const sample = async () => synthSample(() => 0.6, 0.35);
    const song = await freezeChannel(state, kick.id, sample, 48000);
    const pattern = await freezeChannel(state, kick.id, sample, 48000, 1);
    const at = (x: Float32Array, seconds: number) => Number(x[Math.round(seconds * 48000)].toFixed(3));
    const nothing = await freezeChannel(state, state.channels[2].id, sample, 48000);
    // Desde la primera muestra: nada se está subiendo ni bajando todavía.
    const hat = await freezeChannel({ ...state, patterns: [{ ...state.patterns[0], notes: { [clap.id]: [note(0)] } }], channels: state.channels.map((c) => ({ ...c, volume: 1 })) }, clap.id, sample, 48000, 1);
    const start = [1, 100, 1000].map((i) => Number(hat!.sample.channels[0][i].toFixed(3)));
    void renderProject;
    return {
      step: song!.step, sides: song!.sample.channels.length, x: [0.05, 0.101, 0.15, 0.25, 0.32, 0.5].map((s) => at(song!.sample.channels[0], s)),
      pattern: pattern!.step, nothing, start,
    };
  });
  // Empieza en el tiempo de su primera nota: el paso 21 está en el del 20.
  expect(r).toEqual({ step: 20, sides: 1, x: [0, 0.6, 0.6, 1.2, 1.8, 1.2], pattern: 4, nothing: undefined, start: [0.6, 0.6, 0.6] });
});

test('una pista del mixer pasada a audio lleva sus efectos y su fader, y no lo de los demás ni lo de la general', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { freezeTrack, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 0,1 s.
    const [kick, clap, hat] = state.channels;
    for (const c of [kick, clap, hat]) Object.assign(c, { volume: 1 });
    Object.assign(kick, { mixerTrack: 1 });
    Object.assign(clap, { mixerTrack: 1 });
    Object.assign(hat, { mixerTrack: 2 });
    const note = (start: number) => [start, 0, 60, 0, 0.78, 0] as [number, number, number, number, number, number];
    state.patterns[0].notes = { [kick.id]: [note(4)], [clap.id]: [note(5)], [hat.id]: [note(0)] };
    state.volume = 0.5;
    const plain = { name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false };
    // Un eco a 0,2 s, entero y sin repetir más; la general, bajada; y la otra pista entra también en esta.
    state.mixer = [
      { track: 0, ...plain, volume: 0.5, sends: [], effects: [] },
      { track: 1, ...plain, inverted: true, sends: [{ track: 5, level: 1 }], effects: [{ slot: 0, id: 'delay', on: true, mix: 0.5, params: { time: 2, feedback: 0 } }] },
      { track: 2, ...plain, sends: [{ track: 1, level: 1 }], effects: [] },
      { track: 5, ...plain, volume: 0.2, sends: [{ track: 0, level: 1 }], effects: [] },
    ];
    const sample = async () => synthSample(() => 0.4, 0.05);
    const made = await freezeTrack(state, 1, sample, 48000, 1);
    const [x] = made!.sample.channels;
    const at = (seconds: number) => Number(x[Math.round(seconds * 48000)]?.toFixed(2) ?? 0);
    return { step: made!.step, x: [0.02, 0.08, 0.12, 0.22, 0.32].map(at), nothing: await freezeTrack(state, 3, sample, 48000, 1) };
  });
  expect(r.step).toBe(4);
  expect(r.nothing).toBeUndefined();
  // Los dos golpes, invertidos, y el eco de cada uno a 0,2 s.
  expect(r.x[0]).toBeLessThan(-0.1);
  expect(r.x[1]).toBe(0);
  expect(r.x[2]).toBe(r.x[0]);
  expect(r.x[3]).toBeLessThan(-0.05);
  expect(r.x[4]).toBe(r.x[3]);
});

test('un efecto que retrasa no descoloca nada: las pistas lo esperan, y lo exportado empieza donde siempre', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150;
    const [kick, clap] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    Object.assign(clap, { volume: 1, mixerTrack: 2 });
    state.patterns[0].notes = { [kick.id]: [[4, 0, 60, 0, 0.78, 0]], [clap.id]: [[4, 0, 60, 0, 0.78, 0]] };
    const track = { track: 1, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }] };
    const render = async (ahead: number, ending: 'cut' | 'loop' | 'tail') => {
      state.mixer = [{ ...track, effects: [{ slot: 0, id: 'limiter', on: true, mix: 1, params: { gain: 0, ceiling: 0, release: 0.1, ahead, peaks: 0 } }] }];
      const { channels: [x] } = await renderProject(state, async () => synthSample(() => 0.25, 0.2), { ending, sampleRate: 48000, pattern: 1 });
      return [x.length, x.findIndex((v) => v > 0.01), Number(x[19300].toFixed(3)), Number(x[21000].toFixed(3))];
    };
    return { usual: [await render(0, 'cut'), await render(0, 'tail')], late: [await render(0.01, 'cut'), await render(0.01, 'tail')], loop: await render(0.01, 'loop') };
  });
  // A 0,1 s el paso, la nota del 4 está en 19200.
  expect(r.usual[0]).toEqual([76800, 19200, 0.5, 0.5]);
  expect(r.late).toEqual(r.usual);
  expect(r.loop).toEqual(r.usual[0]);
});

test('intro y bucle: la intro suena una vez, y del final se vuelve al principio del bucle sin que se note', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 4800 muestras.
    const [kick, clap] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    Object.assign(clap, { volume: 1, mixerTrack: 2 });
    // La intro acaba con un golpe largo, que se mete en el bucle solo la primera vez; el bucle, con otro que se mete en su principio.
    state.patterns = [
      { id: 1, name: '', notes: { [clap.id]: [[15, 0, 60, 0, 0.78, 0]] } },
      { id: 2, name: '', notes: { [kick.id]: [[4, 0, 60, 0, 0.78, 0], [15, 0, 60, 0, 0.78, 0]] } },
      { id: 3, name: '', notes: { [clap.id]: [[0, 0, 60, 0, 0.78, 0]] } },
    ] as typeof state.patterns;
    state.clips = [{ pattern: 1, track: 0, start: 0 }, { pattern: 2, track: 0, start: 16 }, { pattern: 3, track: 0, start: 32 }];
    state.markers = [{ step: 16, kind: 'loop', name: '' }, { step: 32, kind: 'jump', name: '' }];
    const sample = async (id: string) => synthSample((i) => (id === 'kit:Kick' ? 0.25 : 0.4) * Math.sin(i / 40) * (1 - i / 14400), 0.3);
    const { channels: [x], loop } = await renderProject(state, sample, { ending: 'intro', sampleRate: 48000 });
    // Lo que se oiría al seguir: lo mismo, más vueltas, sin volver atrás.
    const long = { ...state, markers: undefined, clips: [state.clips[0], ...[16, 32, 48, 64].map((start) => ({ pattern: 2, track: 0, start }))] };
    const { channels: [y] } = await renderProject(long, sample, { ending: 'cut', sampleRate: 48000 });
    let worst = 0;
    for (let i = 0; i < y.length; i++) {
      const at = i < loop!.end ? i : loop!.start + (i - loop!.start) % (loop!.end - loop!.start);
      worst = Math.max(worst, Math.abs(x[at] - y[i]));
    }
    // Sin marcador, el archivo entero es el bucle.
    const whole = await renderProject({ ...state, markers: undefined }, sample, { ending: 'intro', sampleRate: 48000 });
    const tail = await renderProject(state, sample, { ending: 'tail', sampleRate: 48000 });
    return { worst, loop, length: x.length, whole: [whole.loop, whole.channels[0].length], tail: tail.loop };
  });
  expect(r.worst).toBeLessThan(1e-3);
  expect(r.loop!.end).toBe(r.length);
  expect(r.loop!.end - r.loop!.start).toBe(16 * 4800);
  // El bucle empieza cuando ya no queda nada de la intro, y no mucho después.
  expect(r.loop!.start).toBeGreaterThan(16 * 4800 + 9000);
  expect(r.loop!.start).toBeLessThan(16 * 4800 + 15000);
  expect(r.whole).toEqual([{ start: 0, end: 48 * 4800 }, 48 * 4800]);
  expect(r.tail).toBeUndefined();
});

test('intro y bucle desde la ventana: pide el marcador, y los archivos llevan por dónde se repiten', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('.channel').nth(1).locator('.step').nth(4).click();
  await page.locator('#open-playlist').click();
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  const lanes = (await playlist.locator('.lanes').boundingBox())!;
  const bar = await playlist.locator('.lanes').evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--step-width')) * 16 || 64);
  for (const i of [0, 1, 2]) await page.mouse.click(lanes.x + (i + 0.5) * bar, lanes.y + 10);
  await expect(playlist.locator('.clip')).toHaveCount(3);
  await openExport(page);
  await win(page).getByRole('button', { name: 'Al final', exact: true }).click();
  await page.getByRole('menu').getByText('Intro y luego bucle, para juegos').click();
  await expect(win(page).locator('.export-info')).toContainText('Pon un marcador de bucle');
  await expect(win(page).getByRole('button', { name: 'Exportar', exact: true })).toBeDisabled();
  await win(page).getByRole('button', { name: 'Cerrar' }).click();
  // Con el navegador abierto, el playlist está más a la derecha.
  const [ruler, moved] = [(await playlist.locator('.ruler').boundingBox())!, (await playlist.locator('.lanes').boundingBox())!];
  await page.mouse.click(moved.x + bar + 4, ruler.y + 8, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Añadir bucle', exact: true }).click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  await expect(win(page).locator('.export-info')).toContainText('0:06');

  const save = async (name: string, pick: string) => {
    await win(page).getByRole('button', { name, exact: true }).click();
    await page.getByRole('menu').getByText(pick).click();
    const next = page.waitForEvent('download');
    await win(page).getByRole('button', { name: 'Exportar', exact: true }).click();
    return readFile(await (await next).path());
  };
  const lap = 2 * 16 * 15 / 130;
  const same = (loop: ReturnType<typeof readWavLoop>) => {
    expect(loop!.loopEnd - loop!.loopStart).toBeCloseTo(lap, 3);
    expect(loop!.loopStart).toBeGreaterThanOrEqual(lap / 2 - 1e-3);
  };
  const wav = await save('Formato', 'WAV de 16 bits');
  const loop = readWavLoop(new Uint8Array(wav).buffer);
  same(loop);
  await expect(win(page).getByRole('status')).toContainText(`El bucle va del segundo ${loop!.loopStart.toFixed(3)}`);
  const flac = (await save('Formato', 'FLAC de 16 bits')).toString('latin1');
  expect(flac).toContain(`LOOPSTART=${Math.round(loop!.loopStart * 48000)}`);
  expect(flac).toContain('LOOPLENGTH=');
  // Las pistas sueltas, todas por el mismo sitio.
  await win(page).getByRole('button', { name: 'Formato' }).click();
  await page.getByRole('menu').getByText('WAV de 16 bits').click();
  const inside = openZip(new Uint8Array(await save('Pistas', 'Cada pista aparte (.zip)')));
  expect(inside.size).toBe(2);
  for (const read of inside.values()) expect(readWavLoop(new Uint8Array(await read()).buffer)).toEqual(loop);
  // Un MP3 no puede llevarlo: lo dice.
  await win(page).getByRole('button', { name: 'Formato' }).click();
  await page.getByRole('menu').getByText('MP3 de 320 kbps').click();
  await expect(win(page)).toContainText('mejor WAV o FLAC');
  // De un patrón no hay intro: el bucle es entero.
  await win(page).getByRole('button', { name: 'Qué' }).click();
  await page.getByRole('menu').getByText('Patrón elegido').click();
  await expect(win(page).getByRole('button', { name: 'Al final', exact: true })).toHaveText('Unir con el principio, para bucles');
});

test('un tramo exportado es ese trozo de la canción, con lo que ya venía sonando', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { cropProject, renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    state.bpm = 150; // Un paso, 4800 muestras.
    const [kick, clap] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    Object.assign(clap, { volume: 1, mixerTrack: 2 });
    state.patterns[0].notes = { [kick.id]: [[0, 0, 60, 0, 0.78, 0], [10, 0, 60, 0, 0.78, 0]] };
    // Un clip de audio de 40 pasos que lo cruza entero.
    state.clips = [0, 16, 32].map((start) => ({ pattern: 1, track: 0, start }));
    state.clips.push({ audio: clap.id, seconds: 4, track: 1, start: 0 });
    const sample = async (id: string) => (id === 'kit:Kick' ? synthSample(() => 0.25, 0.1) : synthSample((i) => 0.1 * Math.sin(i * 0.01), 4));
    const render = async (s: typeof state) => (await renderProject(s, sample, { ending: 'cut', sampleRate: 48000 })).channels[0];
    const [whole, part] = [await render(state), await render(cropProject(state, 8, 28))];
    let worst = 0;
    // En las puntas, el antichasquido de lo que se corta a medias.
    for (let i = 1500; i < part.length - 1500; i++) worst = Math.max(worst, Math.abs(part[i] - whole[i + 8 * 4800]));
    return [part.length, worst];
  });
  expect(r[0]).toBe(20 * 4800);
  expect(r[1]).toBeLessThan(1e-3);
});

test('se puede calcular tantas veces como haga falta: cada una suelta lo suyo', async ({ page }) => {
  // Son ciento cuarenta cálculos.
  test.slow();
  await page.goto('/bench.html');
  // Con más de cien contextos sin soltar, el navegador se queda sin sitio.
  const done = await page.evaluate(async () => {
    const { renderProject, defaultProject } = window.studio;
    const silent = { sampleRate: 48000, channels: [new Float32Array(480)] };
    let count = 0;
    for (; count < 140; count++) {
      const { channels } = await renderProject(defaultProject(), async () => silent, { pattern: 1, ending: 'cut', sampleRate: 48000 });
      if (channels[0].length === 0) break;
    }
    return { count, frames: document.querySelectorAll('iframe').length };
  });
  expect(done).toEqual({ count: 140, frames: 0 });
});

test('con más precisión, un sample subido una octava no se inventa sonidos', async ({ page }) => {
  await page.goto('/bench.html');
  const levels = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const state = defaultProject();
    const [kick] = state.channels;
    Object.assign(kick, { volume: 1, mixerTrack: 1 });
    state.patterns[0].notes = { [kick.id]: [[0, 0, 72, 0, 0.78, 0]] };
    // A 18 kHz, una octava más arriba ya no se puede oír: lo que salga es de otro tono.
    const sample = async () => synthSample((i) => Math.sin(2 * Math.PI * 18000 / 48000 * i) * 0.5, 1);
    const level = async (precision?: 'linear' | 'sinc64') => {
      const { channels: [l] } = await renderProject(state, sample, { pattern: 1, ending: 'tail', sampleRate: 48000, precision });
      return 10 * Math.log10(l.slice(4800, 14400).reduce((sum, x) => sum + x * x, 0) / 9600 + 1e-20);
    };
    return [await level('linear'), await level(), await level('sinc64')];
  });
  expect(levels[1]).toBeGreaterThan(-30);
  expect(levels[2]).toBeLessThan(levels[1] - 40);
});

test('una nota de un canal, a sample, suena como el canal: con sus efectos del mixer o sin ellos', async ({ page }) => {
  await page.goto('/bench.html');
  const found = await page.evaluate(async () => {
    const { renderNote, renderProject, defaultProject, createSynth, createEffect, createKit } = window.studio;
    const base = defaultProject();
    const channel = { ...base.channels[0], sample: 'kit:Kick', synth: createSynth('trio'), mixerTrack: 3 };
    const strip = { track: 3, name: '', volume: 0.8, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [{ ...createEffect('reverb'), slot: 0 }] };
    const state = { ...base, channels: [channel], mixer: [strip] };
    const sample = async () => createKit()[0].sample;
    const [wet, dry] = [await renderNote(state, { notes: [57], seconds: 0.5 }, sample, 48000), await renderNote(state, { notes: [57], seconds: 0.5, effects: false }, sample, 48000)];
    // Lo mismo, tocado en la canción, que ya empieza a su volumen general.
    const steps = 0.5 / (15 / state.bpm);
    const song = await renderProject({ ...state, volume: 0.3, patterns: [{ ...state.patterns[0], notes: { [channel.id]: [[0, steps, 57, 0, 1, 0]] } }] }, sample, { pattern: 1, ending: 'tail', sampleRate: 48000 });
    const quiet = await renderNote({ ...state, volume: 0.3 }, { notes: [57], seconds: 0.5 }, sample, 48000);
    const [a, b] = [quiet!.channels[0], song.channels[0]];
    let [ab, bb] = [0, 0];
    for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; bb += b[i] * b[i]; }
    const gain = ab / bb;
    let off = 0;
    for (let i = 0; i < a.length; i++) off = Math.max(off, Math.abs(a[i] - gain * b[i]));
    const none = await renderNote({ ...state, channels: [{ ...channel, volume: 0 }] }, { notes: [57], seconds: 0.5 }, sample, 48000);
    return { wet: wet!.channels[0].length / 48000, dry: dry!.channels[0].length / 48000, off, top: a.reduce((m, v) => Math.max(m, Math.abs(v)), 0), none };
  });
  expect(found.none).toBeUndefined();
  expect(found.dry).toBeGreaterThan(0.45);
  expect(found.wet).toBeGreaterThan(found.dry + 0.5);
  expect(found.off).toBeLessThan(found.top * 1e-3);
});
