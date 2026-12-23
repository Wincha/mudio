import { expect, test } from '@playwright/test';
import { reload } from './stored.ts';

test('el compresor baja una pista cuando suena la que escucha, aunque esa no vaya a la general', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    const render = async (sidechain: number) => {
      const ctx = new OfflineAudioContext(2, 24000, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      // El bajo, flojo y largo, en la 2; el bombo, de 100 ms, en la 1, que no va a ningún sitio.
      const bass = await Channel.create(ctx, '', synthSample(() => 0.1, 0.5), master);
      const kick = await Channel.create(ctx, '', synthSample(() => 0.9, 0.1), master);
      bass.mixerTrack = 2;
      kick.mixerTrack = 1;
      bass.volume = 1;
      kick.volume = 1;
      mixer.setSend(1, 0, undefined);
      mixer.setEffect(2, 0, 'compressor');
      mixer.changeEffect(2, 0, { params: { threshold: -18, ratio: 20, attack: 0.0005, release: 0.02, knee: 0, sidechain } });
      bass.noteOn(60);
      kick.noteOn(60);
      await new Promise((done) => setTimeout(done, 100));
      const audio = (await ctx.startRendering()).getChannelData(0);
      const peak = (from: number, to: number) => audio.slice(from * 48000, to * 48000).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
      return [peak(0.02, 0.09), peak(0.3, 0.45)];
    };
    return { own: await render(0), kick: await render(1) };
  });
  // Solo, el bajo pasa: está por debajo del umbral. Con el bombo baja unos 16 dB, y cuando este calla, vuelve.
  expect(r.own[0]).toBeCloseTo(0.1, 4);
  expect(r.kick[0]).toBeGreaterThan(0.01);
  expect(r.kick[0]).toBeLessThan(0.025);
  expect(r.kick[1]).toBeCloseTo(0.1, 4);
});

test('la pista que escucha se elige entre las que tienen algo, y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(2).locator('.strip-name').click();
  await expect(page.locator('.slots-title span')).toHaveText('Efectos: Pista 2');
  await page.locator('.slot').first().locator('.slot-name').click();
  await page.getByRole('menu').getByText('Compresor', { exact: true }).click();
  const window = page.getByRole('dialog', { name: 'Compresor', exact: true });
  const source = window.getByRole('button', { name: 'Cadena lateral' });
  await expect(source).toHaveText('Ninguna (la propia)');
  await source.click();
  // Las que tienen canal, menos la propia.
  await expect(page.getByRole('menuitemcheckbox')).toHaveText(['Ninguna (la propia)', 'Pista 1 · Kick', 'Pista 3 · Hat', 'Pista 4 · Snare']);
  await page.getByRole('menuitemcheckbox', { name: 'Pista 1 · Kick' }).click();
  await expect(source).toHaveText('Pista 1 · Kick');
  // Se deshace y se rehace como cualquier cambio, y queda en la sesión.
  await page.keyboard.press('Control+z');
  await expect(source).toHaveText('Ninguna (la propia)');
  await page.keyboard.press('Control+y');
  await expect(source).toHaveText('Pista 1 · Kick');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(2).locator('.strip-name').click();
  await page.locator('.slot').first().locator('.slot-name').click();
  await expect(page.getByRole('dialog', { name: 'Compresor', exact: true }).getByRole('button', { name: 'Cadena lateral' })).toHaveText('Pista 1 · Kick');
});

test('la ventana enseña cuánto baja mientras suena, y vuelve a cero', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  // En la pista 1, la del bombo, que es el canal elegido.
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Compresor', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Compresor', exact: true });
  const meter = win.getByRole('meter', { name: 'Reducción' });
  await expect(meter).toHaveAttribute('aria-valuenow', '0.0');
  await win.locator('.preset-name').click();
  await page.getByRole('menu').getByText('Voz clara', { exact: true }).click();
  await page.keyboard.press('KeyZ');
  await expect.poll(async () => Number(await meter.getAttribute('aria-valuenow')), { intervals: [10] }).toBeGreaterThan(3);
  await expect(meter).toHaveAttribute('aria-valuenow', '0.0');
});
