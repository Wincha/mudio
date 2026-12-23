import { expect, test } from '@playwright/test';

test('el analizador deja pasar todo y manda lo último que ha pasado por su ranura', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 24000, 48000);
    const master = await createMaster(ctx);
    const mixer = new Mixer(master);
    const tone = await Channel.create(ctx, '', synthSample((i) => 0.5 * Math.sin(2 * Math.PI * 375 * i / 48000), 0.5), master);
    tone.mixerTrack = 1;
    tone.volume = 1;
    mixer.setEffect(1, 0, 'analyzer');
    const got: Float32Array[] = [];
    let empty = 0;
    mixer.onScope(1, 0, (samples) => got.push(samples));
    // En una ranura sin analizador no hay nada que mandar.
    mixer.onScope(1, 1, () => empty++);
    tone.noteOn(60);
    await new Promise((done) => setTimeout(done, 100));
    const out = (await ctx.startRendering()).getChannelData(0);
    await new Promise((done) => setTimeout(done, 200));
    const last = got[got.length - 1];
    const left = last.slice(0, last.length / 2);
    const right = last.slice(last.length / 2);
    return {
      count: got.length, empty, length: last.length,
      peak: left.reduce((m, x) => Math.max(m, Math.abs(x)), 0),
      same: left.every((x, i) => x === right[i]),
      out: out.slice(12000).reduce((m, x) => Math.max(m, Math.abs(x)), 0),
    };
  });
  // Medio segundo, unas 60 veces por segundo.
  expect(r.count).toBeGreaterThan(20);
  expect(r.empty).toBe(0);
  expect(r.length).toBe(4096);
  expect(r.peak).toBeCloseTo(0.5, 2);
  expect(r.same).toBe(true);
  expect(r.out).toBeCloseTo(0.5, 2);
});

test('su ventana pinta lo que pasa y lo lee: la frecuencia que más suena, el pico o si es mono', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  // En la pista 1, la del bombo, que es el canal elegido.
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Analizador', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Analizador', exact: true });
  await expect(win.locator('canvas.analyzer-view')).toBeVisible();
  // Deja pasar todo: no tiene mezcla.
  await expect(win.getByRole('slider', { name: 'Mezcla' })).toHaveCount(0);
  const reading = win.locator('.analyzer-reading');
  await expect(reading).toHaveText('—');
  const view = win.getByRole('button', { name: 'Vista' });
  for (const [choice, text] of [
    ['Espectro', /^\d+ Hz · [A-G]#?\d+ · -?\d+\.\d dB$/],
    ['Onda', /^Pico -?\d+\.\d dB$/],
    ['Estéreo', /^Correlación \+(0\.9\d|1\.00)$/],
  ] as const) {
    if (choice !== 'Espectro') {
      await view.click();
      await page.getByRole('menuitemcheckbox', { name: choice }).click();
      await expect(view).toHaveText(choice);
    }
    await page.keyboard.down('KeyZ');
    await expect(reading).toHaveText(text);
    await page.keyboard.up('KeyZ');
    // Calla, y vuelve a no leer nada.
    await expect(reading).toHaveText('—', { timeout: 10_000 });
  }
});

test('la sonoridad en vivo se lee en LUFS, y se empieza de nuevo con un clic', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  for (const i of [0, 4, 8, 12]) await page.locator('.channel').first().locator('.step').nth(i).click();
  await page.locator('#open-mixer').click();
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Analizador', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Analizador', exact: true });
  await win.getByRole('button', { name: 'Vista' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Sonoridad' }).click();
  const reading = win.locator('.analyzer-reading');
  await page.locator('#play').click();
  await expect(reading).toHaveText(/^Ahora -?\d+\.\d · 3 s -\d+\.\d · Todo -\d+\.\d LUFS$/);
  await page.waitForTimeout(1500);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator('#stop').click();
  // Callada, la de ahora baja a nada y la de todo se queda.
  await expect(reading).toHaveText(/^Ahora −∞ .* Todo -\d+\.\d LUFS$/, { timeout: 8000 });
  await win.locator('canvas').click();
  await expect(reading).toHaveText(/Todo −∞ LUFS$/);
});
