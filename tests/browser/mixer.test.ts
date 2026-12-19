import { expect, test, type Page } from '@playwright/test';
import type { Channel } from '../../src/core/channel.ts';
import type { Mixer } from '../../src/core/mixer.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const strip = (page: Page, i: number) => page.locator('.strip').nth(i);
const volume = (page: Page, i: number) => strip(page, i).getByRole('slider', { name: 'Volumen' });
const led = (page: Page, i: number) => strip(page, i).locator('.led');
/** Altura que enseña el medidor de esa pista, de 0 a 1. */
const level = (page: Page, i: number) => strip(page, i).locator('.meter-cover').first()
  .evaluate((el) => 1 - new DOMMatrix(getComputedStyle(el).transform).d);

test('cada canal suena por su pista: volumen, panorama, apagado y cambio de pista', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    const render = async (set: (mixer: Mixer, channel: Channel) => void) => {
      const ctx = new OfflineAudioContext(2, 24000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      const channels = await Promise.all([1, 2].map(async (track) => {
        const c = await Channel.create(ctx, '', synthSample(() => 0.25, 1), master);
        c.mixerTrack = track;
        c.volume = 1;
        return c;
      }));
      set(mixer, channels[0]);
      for (const c of channels) c.noteOn(60);
      await Promise.all(channels.map((c) => c.flush()));
      const out = await ctx.startRendering();
      return [0, 1].map((ch) => out.getChannelData(ch)[12000]);
    };
    return {
      plain: await render(() => {}),
      pan: await render((m) => m.change(1, { pan: -1 })),
      muted: await render((m) => m.change(2, { muted: true })),
      master: await render((m) => m.change(0, { volume: 0 })),
      solo: await render((m, c) => { c.mixerTrack = 7; m.solo(7); m.change(7, { volume: 1.25 }); }),
      direct: await render((m, c) => { c.mixerTrack = 0; m.solo(9); }),
    };
  });
  const close = (now: number[], want: number[]) => now.forEach((x, i) => expect(x).toBeCloseTo(want[i], 4));
  close(r.plain, [0.5, 0.5]);
  close(r.pan, [0.5, 0.25]);
  close(r.muted, [0.25, 0.25]);
  close(r.master, [0, 0]);
  close(r.solo, [0.25 * 1.25 ** 2.89, 0.25 * 1.25 ** 2.89]);
  // Lo que no pasa por ninguna pista no se puede callar con un solo.
  close(r.direct, [0.25, 0.25]);
});

test('F9 abre el mixer, y cada pista enseña el nivel de lo suyo', async ({ page }) => {
  await page.keyboard.press('F9');
  await expect(strip(page, 1)).toContainText('Kick');
  await expect(strip(page, 4)).toContainText('Snare');
  await page.keyboard.press('KeyZ');
  await expect.poll(() => level(page, 1), { intervals: [10] }).toBeGreaterThan(0.5);
  expect(await level(page, 2)).toBe(0);
  await expect.poll(() => level(page, 1)).toBe(0);
  await page.keyboard.press('F9');
  await expect(page.locator('.mixer')).toHaveCount(0);
});

test('el fader sigue al puntero, se deshace y se guarda con el proyecto', async ({ page }) => {
  await page.locator('#open-mixer').click();
  await expect(volume(page, 1)).toHaveAttribute('aria-valuetext', '100 % (0.0 dB)');
  const thumb = (await strip(page, 1).locator('.fader-thumb').boundingBox())!;
  await page.mouse.move(thumb.x + 8, thumb.y + 12);
  await page.mouse.down();
  await page.mouse.move(thumb.x + 8, thumb.y + 72, { steps: 5 });
  await page.mouse.up();
  const after = (await strip(page, 1).locator('.fader-thumb').boundingBox())!;
  expect(Math.abs(after.y - thumb.y - 60)).toBeLessThan(2);
  const value = (await volume(page, 1).getAttribute('aria-valuenow'))!;
  await led(page, 2).click();
  await expect(led(page, 2)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+z');
  await expect(led(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+z');
  await expect(volume(page, 1)).toHaveAttribute('aria-valuenow', '100');
  await page.keyboard.press('Control+y');
  await expect(volume(page, 1)).toHaveAttribute('aria-valuenow', value);
  await page.waitForTimeout(700);
  await page.reload();
  await page.locator('#open-mixer').click();
  await expect(volume(page, 1)).toHaveAttribute('aria-valuenow', value);
});

test('el menú de una pista le pone nombre, la deja sola y recibe el canal elegido', async ({ page }) => {
  await page.locator('#open-mixer').click();
  const menu = async (i: number, item: string) => {
    await strip(page, i).locator('.strip-name').click({ button: 'right' });
    await page.getByRole('menu').getByText(item, { exact: true }).click();
  };
  await menu(6, 'Renombrar y color…');
  await page.locator('.form input[type=text]').fill('Batería');
  await page.locator('.form').getByRole('button', { name: 'Aceptar' }).click();
  await expect(strip(page, 6)).toContainText('Batería');
  await menu(6, 'Enviar aquí «Kick»');
  await expect(strip(page, 6)).toHaveClass(/selected/);
  await expect(strip(page, 1)).not.toContainText('Kick');
  await expect(page.locator('.channel .track').first()).toHaveText('6');
  await led(page, 6).click({ button: 'right' });
  await expect(led(page, 1)).toHaveAttribute('aria-pressed', 'false');
  await expect(led(page, 6)).toHaveAttribute('aria-pressed', 'true');
  await menu(6, 'Escuchar solo esta pista');
  await expect(led(page, 1)).toHaveAttribute('aria-pressed', 'true');
});

test('un canal nuevo va a la primera pista libre', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#add').click();
  await (await chooser).setFiles('tests/fixtures/sine.wav');
  await expect(page.locator('.channel .track').nth(4)).toHaveText('5');
});
