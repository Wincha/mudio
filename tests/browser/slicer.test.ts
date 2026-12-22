import { expect, test } from '@playwright/test';

test('con trozos, cada nota desde C5 toca el suyo sin transponer, y fuera de ellos no suena nada', async ({ page }) => {
  await page.goto('/bench.html');
  const heard = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
    const rate = 48000;
    const render = async (note: number) => {
      const ctx = new OfflineAudioContext(2, rate * 0.7, rate);
      const master = await createMaster(ctx);
      new Mixer(master);
      // Medio segundo a 0,25 y otro medio a -0,5.
      const channel = await Channel.create(ctx, '', synthSample((i) => (i < rate / 2 ? 0.25 : -0.5), 1), master);
      channel.volume = 1;
      channel.setParams({ slices: [0, 0.5] });
      channel.noteOn(note, { when: 0, duration: 1 });
      await new Promise((done) => setTimeout(done, 100));
      const out = (await ctx.startRendering()).getChannelData(0);
      return [0.2, 0.485, 0.6].map((t) => Math.round(out[Math.round(t * rate)] * 100) / 100 + 0);
    };
    return { first: await render(60), second: await render(61), none: await render(62) };
  });
  // El segundo, a su tono: sigue sonando hasta casi el medio segundo, y para ahí.
  expect(heard).toEqual({ first: [0.25, 0.25, 0], second: [-0.5, -0.5, 0], none: [0, 0, 0] });
});

test('el troceador escribe los trozos en el patrón al momento, cambia con el modo y «Cancelar» lo deja como estaba', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-roll').click();
  const notes = () => page.locator('.roll .note').evaluateAll((all) => all.map((n) => (n as HTMLElement).dataset.note).join(' '));
  const before = await notes();
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Trocear…' }).click();
  const win = page.getByRole('dialog', { name: /^Troceador/ });
  await expect(win.locator('canvas.slicer-view')).toBeVisible();
  await expect(win.getByRole('slider', { name: 'Sensibilidad' })).toBeVisible();
  await expect(win.locator('.slicer-count')).toHaveText(/^Trozos: \d+$/);
  await win.getByRole('button', { name: 'Trocear', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Partes iguales' }).click();
  await expect(win.getByRole('slider', { name: 'Sensibilidad' })).toBeHidden();
  await expect(win.locator('.slicer-count')).toHaveText('Trozos: 8');
  await expect.poll(notes).toBe('60 61 62 63 64 65 66 67');
  await win.getByRole('button', { name: 'Cancelar' }).click();
  await expect(win).toHaveCount(0);
  await expect.poll(notes).toBe(before);
  // «Aceptar» lo deja, y deshacer lo quita de una vez. Un sintetizador no tiene sample que trocear.
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Trocear…' }).click();
  await expect(win.locator('.slicer-count')).toHaveText('Trozos: 8');
  await win.getByRole('button', { name: 'Aceptar' }).click();
  await expect.poll(notes).toBe('60 61 62 63 64 65 66 67');
  await page.keyboard.press('Control+z');
  await expect.poll(notes).toBe(before);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel .name').nth(4).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Trocear…' })).toBeDisabled();
});
