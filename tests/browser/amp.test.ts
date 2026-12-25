import { expect, test } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('el amplificador ensucia según su tipo, su altavoz quita el filo y su salida cambia el volumen', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    type Params = Parameters<InstanceType<typeof Mixer>['changeEffect']>[2]['params'];
    // Una nota de 440 Hz por el amplificador: lo fuerte que sale, y lo que hay de cada armónico respecto a la nota.
    const render = async (params?: Params) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      const channel = await Channel.create(ctx, '', synthSample((i) => 0.2 * Math.sin((2 * Math.PI * 440 * i) / 48000), 1), master);
      channel.mixerTrack = 1;
      channel.volume = 1;
      if (params) {
        mixer.setEffect(1, 0, 'amp');
        mixer.changeEffect(1, 0, { params });
      }
      channel.noteOn(60);
      await new Promise((done) => setTimeout(done, 100));
      const audio = (await ctx.startRendering()).getChannelData(0).slice(24000, 44000);
      const at = (freq: number) => {
        let [a, b] = [0, 0];
        audio.forEach((x, i) => {
          a += x * Math.cos((2 * Math.PI * freq * i) / 48000);
          b += x * Math.sin((2 * Math.PI * freq * i) / 48000);
        });
        return Math.hypot(a, b);
      };
      const dirt = (from: number, to: number) => Math.hypot(...Array.from({ length: to - from + 1 }, (_, i) => at(440 * (from + i)))) / at(440);
      return { db: 20 * Math.log10(Math.sqrt(audio.reduce((s, x) => s + x * x, 0) / audio.length)), dirt: dirt(2, 12), edge: dirt(16, 24) };
    };
    return {
      none: await render(),
      clean: await render({ type: 0, drive: 0.2 }),
      crunch: await render({ type: 1, drive: 0.5 }),
      lead: await render({ type: 2, drive: 0.5 }),
      open: await render({ type: 2, drive: 0.5, cab: 0 }),
      quiet: await render({ type: 2, drive: 0.5, output: -12 }),
    };
  });
  expect(r.none.dirt).toBeLessThan(0.01);
  expect(r.clean.dirt).toBeGreaterThan(r.none.dirt);
  expect(r.crunch.dirt).toBeGreaterThan(3 * r.clean.dirt);
  expect(r.lead.dirt).toBeGreaterThan(0.2);
  expect(r.lead.edge).toBeLessThan(0.25 * r.open.edge);
  expect(r.quiet.db - r.lead.db).toBeCloseTo(-12, 1);
});

test('se pone desde el menú de efectos o con la cadena de la guitarra enchufada, y cabe en un móvil', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot-name').first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Amplificador', exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Amplificador', exact: true });
  const list = (name: string) => win.getByRole('button', { name, exact: true });
  for (const [name, choice] of [['Tipo', 'Alta ganancia'], ['Altavoz', '1×12']]) {
    await list(name).click();
    await page.getByRole('menu').getByText(choice, { exact: true }).click();
    await expect(list(name)).toHaveText(choice);
  }
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await saved(page);
  await reload(page);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot-name').first().click();
  await expect(list('Tipo')).toHaveText('Alta ganancia');
  await expect(list('Altavoz')).toHaveText('1×12');
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(win).toBeVisible();
  await expect.poll(() => win.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => (e as HTMLElement).checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await win.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.locator('.strip').nth(2).locator('.strip-name').click();
  await page.getByRole('button', { name: 'Cadenas…' }).click();
  await page.getByRole('menuitem', { name: 'Guitarra enchufada' }).click();
  await expect(page.locator('.slot-name').nth(1)).toContainText('Amplificador');
});
