import { expect, test } from '@playwright/test';

test('el corte trocea al compás de la canción, y parada deja pasar todo', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    // A 120, un paso son 125 ms: con trozos de 1/8, dos pasos (250 ms).
    const song = { time: 0, step: 0, stepSeconds: 0.125 };
    const render = async (params: Record<string, number> | undefined, playing: boolean) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      const channel = await Channel.create(ctx, '', synthSample((i) => i / 96000, 1), master);
      channel.mixerTrack = 1;
      channel.volume = 1;
      if (params) {
        mixer.setEffect(1, 0, 'cutter');
        mixer.changeEffect(1, 0, { params });
      }
      if (playing) mixer.follow(song);
      channel.noteOn(60);
      await new Promise((done) => setTimeout(done, 100));
      const audio = (await ctx.startRendering()).getChannelData(0);
      // En medio de los cuatro trozos.
      return [0.125, 0.375, 0.625, 0.875].map((s) => audio[s * 48000]);
    };
    return {
      dry: await render(undefined, true),
      stopped: await render({ grid: 2 }, false),
      cut: await render({ grid: 2 }, true),
      repeated: await render({ grid: 2, fill: 1 }, true),
      offbeats: await render({ grid: 2, pattern: 1 }, true),
    };
  });
  const [a, b, c, d] = r.dry;
  const near = (got: number[], want: number[]) => got.forEach((x, i) => expect(x).toBeCloseTo(want[i], 5));
  near(r.stopped, r.dry);
  // Uno sí y uno no.
  near(r.cut, [a, 0, c, 0]);
  // En los cortados, lo mismo que en el trozo de antes.
  near(r.repeated, [a, a, c, c]);
  near(r.offbeats, [0, b, 0, d]);
  // Que el trozo de antes no es el mismo: va subiendo.
  expect(b - a).toBeGreaterThan(0.002);
});
