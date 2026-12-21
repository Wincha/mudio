import { expect, test } from '@playwright/test';

/**
 * Con la modulación quieta, cada efecto da un resultado exacto: así se ve que el motor recibe cada parámetro en su
 * sitio. El filtro con LFO, además, tiene que seguir a la canción.
 */
test('chorus, flanger, phaser y filtro con LFO suenan como dicen sus mandos', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    type Set = (mixer: InstanceType<typeof Mixer>) => void;
    const render = async (sound: (i: number) => number, seconds: number, set: Set) => {
      const ctx = new OfflineAudioContext(2, seconds * 48000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      const channel = await Channel.create(ctx, '', synthSample(sound, seconds), master);
      channel.mixerTrack = 1;
      channel.volume = 1;
      set(mixer);
      channel.noteOn(60);
      await new Promise((done) => setTimeout(done, 100));
      const audio = (await ctx.startRendering()).getChannelData(0);
      return (from: number, to: number) => audio.slice(from * 48000, to * 48000).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    };
    // Un golpe a los 10 ms.
    const click = (i: number) => (i === 480 ? 0.5 : 0);
    const sine = (freq: number) => (i: number) => 0.5 * Math.sin(2 * Math.PI * freq * i / 48000);
    const around = (peak: (from: number, to: number) => number, ms: number) => peak(ms / 1000 - 0.001, ms / 1000 + 0.001);

    // Una sola voz quieta: el golpe sale 20 ms después, y nada más.
    const chorus = await render(click, 0.1, (m) => {
      m.setEffect(1, 0, 'chorus');
      m.changeEffect(1, 0, { mix: 1, params: { depth: 0, delay: 0.02, voices: 1 } });
    });
    // Quieto en 10 ms, con la mitad de vuelta: cada vez, la mitad.
    const flanger = await render(click, 0.1, (m) => {
      m.setEffect(1, 0, 'flanger');
      m.changeEffect(1, 0, { mix: 1, params: { depth: 0, delay: 0.01, feedback: 0.5 } });
    });
    // Dos etapas quietas en 1 kHz, a medias con lo que entra: ahí se anulan.
    const phaser = (freq: number) => render(sine(freq), 0.5, (m) => {
      m.setEffect(1, 0, 'phaser');
      m.changeEffect(1, 0, { mix: 0.5, params: { depth: 0, from: 1000, to: 1000, stages: 2, feedback: 0 } });
    });
    // Paso bajo en 500 Hz que sube y baja dos octavas cada compás. A 120, un compás son 2 s.
    const filter = (song: boolean) => render(sine(2000), 2, (m) => {
      m.setEffect(1, 0, 'autoFilter');
      m.changeEffect(1, 0, { params: { cutoff: 500, resonance: 0, depth: 2 } });
      if (song) m.follow({ time: 0, step: 8, stepSeconds: 0.125 });
    });
    const playing = await filter(true);
    const stopped = await filter(false);
    return {
      chorus: [around(chorus, 10), around(chorus, 30), chorus(0.035, 0.1)],
      flanger: [10, 20, 30, 40].map((ms) => around(flanger, ms)),
      phaser: [(await phaser(1000))(0.2, 0.5), (await phaser(100))(0.2, 0.5)],
      // A los 0,5 s y a los 1,5 s.
      playing: [playing(0.45, 0.55), playing(1.45, 1.55)],
      stopped: [stopped(0.45, 0.55), stopped(1.45, 1.55)],
    };
  });
  expect(r.chorus[0]).toBeLessThan(1e-6);
  expect(r.chorus[1]).toBeCloseTo(0.5, 3);
  expect(r.chorus[2]).toBeLessThan(1e-6);
  expect(r.flanger[0]).toBeLessThan(1e-6);
  [0.5, 0.25, 0.125].forEach((x, i) => expect(r.flanger[i + 1]).toBeCloseTo(x, 3));
  expect(r.phaser[0]).toBeLessThan(0.01);
  expect(r.phaser[1]).toBeGreaterThan(0.4);
  // Desde el paso 8, a los 0,5 s va por el 12, donde el corte está abajo, en 125 Hz; al segundo siguiente, arriba,
  // en 2 kHz. Parada empieza en la vuelta y va al revés.
  expect(r.playing[0]).toBeLessThan(0.02);
  expect(r.playing[1]).toBeGreaterThan(0.15);
  expect(r.stopped[0]).toBeGreaterThan(0.15);
  expect(r.stopped[1]).toBeLessThan(0.02);
});
