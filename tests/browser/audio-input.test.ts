import { expect, test } from '@playwright/test';

test('la entrada de audio suena por las pistas que la escuchan, entera o un lado', async ({ page }) => {
  await page.goto('/bench.html');
  const heard = await page.evaluate(async () => {
    const { createMaster, Mixer } = window.studio;
    const render = async (input?: 'stereo' | 'left' | 'right') => {
      const ctx = new OfflineAudioContext(2, 4800, 48000);
      const master = await createMaster(ctx);
      const mixer = new Mixer(master);
      // Una entrada con 0,5 a la izquierda y -0,25 a la derecha, por la segunda entrada del mezclador.
      const both = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
      both.connect(master, 0, 1);
      for (const [offset, side] of [[0.5, 0], [-0.25, 1]]) {
        const source = new ConstantSourceNode(ctx, { offset });
        source.connect(both, 0, side);
        source.start();
      }
      if (input) mixer.change(3, { input });
      // Los mensajes llegan al hilo de audio antes de empezar.
      await new Promise((done) => setTimeout(done, 50));
      const out = await ctx.startRendering();
      return [out.getChannelData(0)[4000], out.getChannelData(1)[4000]].map((x) => Math.round(x * 1000) / 1000 + 0);
    };
    return { none: await render(), stereo: await render('stereo'), left: await render('left'), right: await render('right') };
  });
  expect(heard).toEqual({ none: [0, 0], stereo: [0.5, -0.25], left: [0.5, 0.5], right: [-0.25, -0.25] });
});

test('si no se puede abrir la entrada de audio, se dice', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'));
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(2).locator('.strip-name').click();
  const input = page.getByRole('button', { name: 'Entrada' });
  await expect(input).toHaveText('Ninguna');
  await input.click();
  await page.getByRole('menuitemcheckbox', { name: 'Lado izquierdo' }).click();
  await expect(page.locator('#hint')).toContainText('No se puede abrir la entrada de audio');
  await expect(input).toHaveText('Lado izquierdo');
});
