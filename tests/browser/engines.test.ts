import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.beforeEach(async ({ page }) => {
  await page.goto('/bench.html');
});

for (const id of ['native', 'worklet', 'tone', 'wasm'] as const) {
  test.describe(id, () => {
    test('empieza en el frame exacto', async ({ page }) => {
      const onset = await page.evaluate(async (id) => {
        const { renderOffline, synthSample, note } = window.studio;
        const { buffer } = await renderOffline(id, synthSample(() => 1, 1), [note({ when: 4801 / 48000 })], 0.5);
        return buffer.getChannelData(0).findIndex((x) => x > 0.01);
      }, id);
      expect(onset).toBe(4801);
    });

    test('reproduce solo el fragmento', async ({ page }) => {
      const r = await page.evaluate(async (id) => {
        const { renderOffline, synthSample, note } = window.studio;
        const ramp = synthSample((i) => i / 48000, 1);
        const { buffer } = await renderOffline(id, ramp, [note({ start: 0.25, end: 0.5, duration: 1 })], 0.6);
        const x = buffer.getChannelData(0);
        return { first: x[0], last: x[11990], after: x[12010] };
      }, id);
      expect(r.first).toBeCloseTo(0.25, 3);
      expect(r.last).toBeCloseTo(0.4998, 3);
      expect(r.after).toBe(0);
    });

    test('una octava arriba duplica la frecuencia', async ({ page }) => {
      const crossings = await page.evaluate(async (id) => {
        const { renderOffline, synthSample, note } = window.studio;
        const sine = synthSample((i) => Math.sin((2 * Math.PI * 440 * i) / 48000 + 0.1), 3);
        const { buffer } = await renderOffline(id, sine, [note({ note: 72, duration: 1 })], 1);
        const x = buffer.getChannelData(0);
        let n = 0;
        for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) n++;
        return n;
      }, id);
      expect(Math.abs(crossings - 880)).toBeLessThanOrEqual(1);
    });

    test('ADSR lineal y sin saltos', async ({ page, browserName }) => {
      test.skip(id === 'tone' && browserName === 'firefox', 'Tone.js usa cancelAndHoldAtTime, que Firefox no tiene');
      const r = await page.evaluate(async (id) => {
        const { renderOffline, synthSample, note } = window.studio;
        const adsr = { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.1 };
        const { buffer } = await renderOffline(id, synthSample(() => 1, 1), [note({ adsr })], 0.7);
        const x = buffer.getChannelData(0);
        let step = 0;
        for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
        return { levels: [2400, 4800, 7200, 14400, 26400, 28900].map((i) => x[i]), step };
      }, id);
      [0.5, 1, 0.75, 0.5, 0.25, 0].forEach((want, i) => expect(r.levels[i]).toBeCloseTo(want, 1));
      expect(r.step).toBeLessThan(0.001);
    });
  });
}

for (const ext of ['wav', 'ogg', 'mp3', 'flac']) {
  test(`decodifica ${ext} a PCM`, async ({ page, browserName }) => {
    const base64 = await readFile(`tests/fixtures/sine.${ext}`, 'base64');
    const r = await page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const { channels } = await window.studio.decodeSample(ctx, bytes.buffer);
      const x = channels[0];
      let n = 0;
      for (let i = 1; i < Math.min(x.length, 48000); i++) if (x[i - 1] < 0 && x[i] >= 0) n++;
      return { channels: channels.length, frames: x.length, crossings: n, onset: x.findIndex((v) => Math.abs(v) > 0.01) };
    }, base64);
    console.log(ext, r);
    expect(r.channels).toBe(2);
    // El WebKit de Linux deja al final lo que rellena el MP3.
    expect(Math.abs(r.frames - 48000)).toBeLessThan(browserName === 'webkit' ? 2400 : 1200);
    expect(Math.abs(r.crossings - 440)).toBeLessThanOrEqual(2);
    expect(r.onset).toBeLessThan(48);
  });
}
