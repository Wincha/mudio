import { expect, test } from '@playwright/test';

test('el vocoder pone la voz a su sierra o a la portadora de otra pista, y sin portadora calla', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    /** La voz (ruido) va a la pista 2; en la 1, un seno de 330 Hz que no va a ningún sitio. */
    const render = async (params: Record<string, number>) => {
      const ctx = new OfflineAudioContext(2, 24000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      let seed = 1;
      const noise = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648 - 0.5;
      };
      const voice = await Channel.create(ctx, '', synthSample(noise, 0.5), master);
      const pad = await Channel.create(ctx, '', synthSample((i) => 0.5 * Math.sin(2 * Math.PI * 330 * i / 48000), 0.5), master);
      voice.mixerTrack = 2;
      pad.mixerTrack = 1;
      voice.volume = 1;
      pad.volume = 1;
      mixer.setSend(1, 0, undefined);
      mixer.setEffect(2, 0, 'vocoder');
      mixer.changeEffect(2, 0, { params });
      voice.noteOn(60);
      pad.noteOn(60);
      await new Promise((done) => setTimeout(done, 100));
      const audio = (await ctx.startRendering()).getChannelData(0).slice(9600, 14400);
      /** Cuánto hay de esa frecuencia: en 100 ms caben vueltas enteras de todas las que se miran. */
      return (freq: number) => {
        let [s, c] = [0, 0];
        audio.forEach((x, i) => {
          s += x * Math.sin(2 * Math.PI * freq * i / 48000);
          c += x * Math.cos(2 * Math.PI * freq * i / 48000);
        });
        return 2 * Math.hypot(s, c) / audio.length;
      };
    };
    // A3: 220 Hz, sin ruido.
    const own = await render({ note: 57, noise: 0 });
    const keyed = await render({ note: 57, noise: 0, carrier: 1 });
    const silent = await render({ carrier: 3 });
    return {
      own: [own(440), own(330), own(550)],
      keyed: [keyed(330), keyed(440)],
      silent: silent(330) + silent(440),
    };
  });
  // Su sierra: el armónico 440 sí, lo de entre armónicos no, y nada del seno de la otra pista.
  expect(r.own[0]).toBeGreaterThan(0.01);
  expect(r.own[1]).toBeLessThan(r.own[0] / 10);
  expect(r.own[2]).toBeLessThan(r.own[0] / 10);
  // Con la pista 1 de portadora, suena su seno.
  expect(r.keyed[0]).toBeGreaterThan(0.01);
  expect(r.keyed[1]).toBeLessThan(r.keyed[0] / 10);
  expect(r.silent).toBeLessThan(1e-6);
});

test('en la ventana, la portadora sin pista es la sierra propia, y la nota se ve con su nombre', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(2).locator('.strip-name').click();
  await page.locator('.slot').first().locator('.slot-name').click();
  await page.getByRole('menu').getByText('Vocoder', { exact: true }).click();
  const window = page.getByRole('dialog', { name: 'Vocoder', exact: true });
  const carrier = window.getByRole('button', { name: 'Portadora' });
  await expect(carrier).toHaveText('Sierra propia');
  await expect(window.getByRole('slider', { name: 'Nota' })).toHaveAttribute('aria-valuetext', 'C4');
  await window.getByRole('slider', { name: 'Nota' }).press('ArrowUp');
  await expect(window.getByRole('slider', { name: 'Nota' })).toHaveAttribute('aria-valuetext', 'C#4');
  await carrier.click();
  await expect(page.getByRole('menuitemcheckbox')).toHaveText(['Sierra propia', 'Pista 1 · Kick', 'Pista 3 · Hat', 'Pista 4 · Snare']);
});
