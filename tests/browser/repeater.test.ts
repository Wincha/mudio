import { expect, test } from '@playwright/test';

test('el repetidor repite al compás de la canción, y parada deja pasar lo que entra', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    // A 120, un paso son 125 ms. Con el tramo en el paso 0, de cuatro pasos y trozos de uno, el golpe del
    // principio (50 ms) vuelve a los 125, 250 y 375 ms.
    const song = { time: 0, step: 0, stepSeconds: 0.125 };
    const render = async (set: (mixer: InstanceType<typeof Mixer>) => void) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      const channel = await Channel.create(ctx, '', synthSample(() => 0.25, 0.05), master);
      channel.mixerTrack = 1;
      channel.volume = 1;
      set(mixer);
      channel.noteOn(60);
      await new Promise((done) => setTimeout(done, 100));
      const audio = (await ctx.startRendering()).getChannelData(0);
      const peak = (from: number, to: number) => audio.slice(from * 48000, to * 48000).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
      // Lo que no llega a una millonésima es silencio: las ranuras suman 1e-18 para no caer en números denormales.
      return [peak(0, 0.04), peak(0.07, 0.12), peak(0.135, 0.165), peak(0.26, 0.29), peak(0.385, 0.415), peak(0.52, 0.9)]
        .map((x) => (x < 1e-6 ? 0 : x));
    };
    const repeater = (m: InstanceType<typeof Mixer>) => {
      m.setEffect(1, 0, 'repeater');
      m.changeEffect(1, 0, { params: { offset: 0 } });
    };
    return {
      none: await render((m) => m.follow(song)),
      stopped: await render(repeater),
      playing: await render((m) => {
        repeater(m);
        m.follow(song);
      }),
    };
  });
  expect(r.none).toEqual([0.25, 0, 0, 0, 0, 0]);
  expect(r.stopped).toEqual([0.25, 0, 0, 0, 0, 0]);
  expect(r.playing[0]).toBeCloseTo(0.25, 3);
  expect(r.playing[1]).toBeLessThan(1e-4);
  for (const repeat of r.playing.slice(2, 5)) expect(repeat).toBeCloseTo(0.25, 3);
  // Acabado el tramo, lo de fuera: nada.
  expect(r.playing[5]).toBeLessThan(1e-4);
});
