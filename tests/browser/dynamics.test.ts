import { expect, test } from '@playwright/test';

/** Cada efecto con sus mandos movidos, para ver que el motor recibe cada parámetro en su sitio. */
test('puerta de ruido, de-esser y limitador hacen lo que dicen sus mandos', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    type Set = (mixer: InstanceType<typeof Mixer>) => void;
    /** El sonido va a la pista 2; con `kick`, la 1 tiene un golpe de 100 ms que no va a ningún sitio. */
    const render = async (sound: (i: number) => number, set: Set, kick = false) => {
      const ctx = new OfflineAudioContext(2, 24000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      const channel = await Channel.create(ctx, '', synthSample(sound, 0.5), master);
      channel.mixerTrack = 2;
      channel.volume = 1;
      if (kick) {
        const other = await Channel.create(ctx, '', synthSample(() => 0.9, 0.1), master);
        other.mixerTrack = 1;
        other.volume = 1;
        mixer.setSend(1, 0, undefined);
        other.noteOn(60);
      }
      set(mixer);
      channel.noteOn(60);
      await new Promise((done) => setTimeout(done, 100));
      const audio = (await ctx.startRendering()).getChannelData(0);
      // Lo que no llega a una millonésima es silencio: las ranuras suman 1e-18 para no caer en números denormales.
      return (from: number, to: number) => {
        const peak = audio.slice(from * 48000, to * 48000).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
        return peak < 1e-6 ? 0 : peak;
      };
    };
    const sine = (level: number, freq: number) => (i: number) => level * Math.sin(2 * Math.PI * freq * i / 48000);
    // Un fondo flojo (-26 dB) bajo un umbral de -20: solo pasa mientras suena el bombo de la otra pista.
    const gate = (sidechain: number) => render(() => 0.05, (m) => {
      m.setEffect(2, 0, 'gate');
      m.changeEffect(2, 0, { params: { threshold: -20, attack: 0.0001, hold: 0, release: 0.01, range: -80, sidechain } });
    }, true);
    const own = await gate(0);
    const keyed = await gate(1);
    // Eses a 8 kHz, bajando la señal entera 12 dB.
    const ess = await render(sine(0.5, 8000), (m) => {
      m.setEffect(2, 0, 'deEsser');
      m.changeEffect(2, 0, { params: { frequency: 6000, threshold: -30, range: 12, mode: 1 } });
    });
    // 12 dB más contra un techo de -6 dB.
    const limited = await render(sine(0.9, 100), (m) => {
      m.setEffect(2, 0, 'limiter');
      m.changeEffect(2, 0, { params: { gain: 12, ceiling: -6, release: 0.1 } });
    });
    return {
      own: [own(0.02, 0.09), own(0.3, 0.45)],
      keyed: [keyed(0.02, 0.09), keyed(0.3, 0.45)],
      ess: ess(0.3, 0.45),
      limited: [limited(0, 0.5), limited(0.3, 0.45)],
    };
  });
  // Sola no se abre; con el bombo, pasa mientras suena y se cierra cuando calla.
  expect(r.own).toEqual([0, 0]);
  expect(r.keyed[0]).toBeCloseTo(0.05, 4);
  expect(r.keyed[1]).toBe(0);
  // A 8 kHz caen seis muestras por vuelta: la más alta, a 60 grados.
  expect(r.ess).toBeCloseTo(0.5 * Math.sin(Math.PI / 3) * 10 ** (-12 / 20), 2);
  const ceiling = 10 ** (-6 / 20);
  expect(r.limited[0]).toBeLessThanOrEqual(ceiling * 1.0001);
  expect(r.limited[1]).toBeGreaterThan(ceiling * 0.99);
});
