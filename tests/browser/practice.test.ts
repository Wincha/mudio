import { expect, test } from '@playwright/test';
import { saved } from './stored.ts';

test('un clip de audio a media velocidad dura el doble y suena al mismo tono', async ({ page }) => {
  await page.goto('/bench.html');
  const found = await page.evaluate(async () => {
    const { Channel, Song, createMaster } = window.studio;
    const rate = 48000;
    const tone = Float32Array.from({ length: rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate));
    const play = async (speed: number) => {
      const ctx = new OfflineAudioContext(2, rate * 2.5, rate);
      const channel = await Channel.create({ currentTime: 0 }, 'x', { sampleRate: rate, channels: [tone] }, await createMaster(ctx));
      const song = new Song();
      song.bpm = 120;
      song.loops = false;
      song.addChannel(channel);
      song.mode = 'song';
      song.placeAudio(channel, 0, 0);
      const length = song.clipLength(song.clips[0]);
      await channel.prepare(speed, true);
      channel.rate = speed;
      await channel.ready();
      song.rate = speed;
      const same = Math.abs(song.clipLength(song.clips[0]) - length) < 1e-6;
      song.rewind();
      channel.follow({ time: 0, step: 0, stepSeconds: 15 / 120 / speed });
      await channel.flush();
      const x = (await ctx.startRendering()).getChannelData(0);
      let [last, turns] = [0, 0];
      for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 0.02) last = i;
      for (let i = rate * 0.2 + 1; i < rate * 0.8; i++) if (x[i - 1] < 0 && x[i] >= 0) turns++;
      return { seconds: last / rate, hertz: turns / 0.6, same, saved: channel.songSeconds };
    };
    return { whole: await play(1), half: await play(0.5) };
  });
  expect(found.whole.seconds).toBeCloseTo(1, 1);
  expect(found.half.seconds).toBeCloseTo(2, 1);
  for (const x of [found.whole, found.half]) {
    expect(Math.abs(x.hertz - 440)).toBeLessThan(6);
    // En el playlist ocupa lo mismo, y lo que se guarda no cambia.
    expect(x.same).toBe(true);
    expect(x.saved).toBeCloseTo(1, 6);
  }
});

test('practicar va más lento sin cambiar la canción, sube solo cada vuelta y al cerrar vuelve a su velocidad', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  await saved(page);
  await page.locator('.tempo').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Practicar a otra velocidad…' }).click();
  const tab = page.locator('.tab-practice');
  await tab.getByRole('button', { name: '50 %' }).click();
  await expect(tab.locator('strong')).toHaveText('50 % · 120 BPM');
  await expect(page.locator('.tempo')).toHaveAttribute('data-rate', '50 %');
  await expect(page.locator('#bpm')).toHaveValue('240');

  // Un compás a 240 dura un segundo: a la mitad, dos.
  await tab.getByRole('button', { name: 'Subir poco a poco' }).click();
  const field = (name: string) => tab.getByRole('spinbutton', { name }).or(tab.getByRole('slider', { name }));
  for (const [name, times, key] of [['Cada, vueltas', 3, 'ArrowDown'], ['Sube', 45, 'ArrowUp']] as const) {
    await field(name).focus();
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
  }
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await expect(tab.locator('[role=status]')).toHaveText('Vuelta 1 de 1. Después, 100 %');
  await tab.getByRole('button', { name: 'Reproducir' }).click();
  await expect(tab.locator('strong')).toHaveText('100 % · 240 BPM', { timeout: 8000 });
  await expect(tab.locator('[role=status]')).toHaveText('Ya está a la velocidad elegida');

  await tab.getByRole('button', { name: '75 %' }).click();
  await expect(page.locator('.tempo')).toHaveAttribute('data-rate', '75 %');
  await page.keyboard.press('Escape');
  await expect(tab).toHaveCount(0);
  await expect(page.locator('.tempo')).toHaveAttribute('data-rate', '');
  // Nada de esto es un cambio de la canción: lo último que se puede deshacer es el tempo.
  await page.keyboard.press('Control+z');
  await expect(page.locator('#bpm')).toHaveValue('130');
});
