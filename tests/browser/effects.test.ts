import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

const strip = (page: Page, i: number) => page.locator('.strip').nth(i);
const slot = (page: Page, i: number) => page.locator('.slot').nth(i);
const menu = (page: Page, item: string) => page.getByRole('menu').getByText(item, { exact: true }).click();
const effect = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

const start = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
};
const openMixer = async (page: Page) => {
  await page.locator('#open-mixer').click();
  await expect(page.locator('.slot')).toHaveCount(10);
};
const add = async (page: Page, i: number, name: string) => {
  await slot(page, i).locator('.slot-name').click();
  await menu(page, name);
  await expect(effect(page, name)).toBeVisible();
};

test('la cola del efecto sigue sonando al acabar el sample, en su pista y en la general', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, Mixer, synthSample } = window.studio;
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
      return [peak(0, 0.06), peak(0.2, 0.35), peak(0.36, 0.5)];
    };
    return {
      none: await render(() => {}),
      reverb: await render((m) => m.setEffect(1, 0, 'reverb')),
      onMaster: await render((m) => m.setEffect(0, 9, 'reverb')),
      // Tres pasos a 120 son 375 ms.
      delay: await render((m) => {
        m.bpm = 120;
        m.setEffect(1, 3, 'delay');
      }),
      off: await render((m) => {
        m.setEffect(1, 0, 'reverb');
        m.changeEffect(1, 0, { on: false });
      }),
    };
  });
  expect(r.none).toEqual([0.25, 0, 0]);
  expect(r.off).toEqual([0.25, 0, 0]);
  expect(r.reverb[1]).toBeGreaterThan(0.005);
  expect(r.onMaster[1]).toBeGreaterThan(0.005);
  expect(r.delay[1]).toBeLessThan(1e-4);
  expect(r.delay[2]).toBeGreaterThan(0.05);
});

test('se añade un efecto, se ajusta en su ventana, se deshace y se guarda', async ({ page }) => {
  await start(page);
  await openMixer(page);
  await expect(page.locator('.slots-title span')).toHaveText('Efectos: Pista 1');
  await add(page, 0, 'Reverb');
  await expect(strip(page, 1)).toHaveClass(/fx/);
  const time = effect(page, 'Reverb').getByRole('slider', { name: 'Duración' });
  await expect(time).toHaveAttribute('aria-valuetext', '2 s');
  await time.press('ArrowUp');
  const changed = (await time.getAttribute('aria-valuetext'))!;
  expect(changed).not.toBe('2 s');
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+z');
  // La ventana sigue abierta, con el valor de antes.
  await expect(time).toHaveAttribute('aria-valuetext', '2 s');
  await page.keyboard.press('Control+y');
  await expect(time).toHaveAttribute('aria-valuetext', changed);
  await page.keyboard.press('Control+z');
  await expect(time).toHaveAttribute('aria-valuetext', '2 s');
  await page.keyboard.press('Control+z');
  await expect(effect(page, 'Reverb')).toHaveCount(0);
  await expect(strip(page, 1)).not.toHaveClass(/fx/);
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Control+y');
  await expect(strip(page, 1)).toHaveClass(/fx/);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await openMixer(page);
  await slot(page, 0).getByRole('button', { name: /^Reverb/ }).click();
  await expect(time).toHaveAttribute('aria-valuetext', changed);
});

test('cada pista tiene los suyos, que se apagan, se mueven, se cambian y se quitan', async ({ page }) => {
  await start(page);
  await openMixer(page);
  await strip(page, 0).locator('.strip-name').click();
  await expect(page.locator('.slots-title span')).toHaveText('Efectos: Master');
  await add(page, 0, 'Distorsión');
  const shape = effect(page, 'Distorsión').locator('.select-box');
  await shape.click();
  await menu(page, 'Válvula');
  await expect(shape).toHaveText('Válvula');
  await slot(page, 0).locator('.led').click();
  await expect(effect(page, 'Distorsión').locator('.led')).toHaveAttribute('aria-pressed', 'false');
  const onSlot = async (i: number, item: string) => {
    await slot(page, i).locator('.slot-name').click({ button: 'right' });
    await menu(page, item);
  };
  await onSlot(0, 'Bajar');
  await expect(slot(page, 1)).toContainText('Distorsión');
  await expect(slot(page, 0)).toHaveClass(/empty/);
  await expect(effect(page, 'Distorsión')).toBeVisible();
  await onSlot(1, 'Ecualizador');
  await expect(effect(page, 'Distorsión')).toHaveCount(0);
  await expect(effect(page, 'Ecualizador')).toBeVisible();
  // Al elegir un canal se ven los de su pista.
  await page.locator('.channel').nth(1).locator('.select').dispatchEvent('click');
  await expect(page.locator('.slots-title span')).toHaveText('Efectos: Pista 2');
  await expect(page.locator('.slot.empty')).toHaveCount(10);
  await strip(page, 0).locator('.strip-name').click();
  await onSlot(1, 'Eliminar');
  await expect(page.locator('.slot.empty')).toHaveCount(10);
  await expect(effect(page, 'Ecualizador')).toHaveCount(0);
});

test('los efectos se ordenan arrastrando y se quitan con su botón', async ({ page }) => {
  await start(page);
  await openMixer(page);
  for (const [i, name] of ['Reverb', 'Distorsión', 'Delay'].entries()) {
    await add(page, i, name);
    await effect(page, name).getByRole('button', { name: 'Cerrar' }).click();
  }
  const order = async () => (await page.locator('.slot:not(.empty) .slot-name').allTextContents()).join();
  const drag = async (handle: string, from: number, to: number) => {
    const a = (await slot(page, from).locator(handle).boundingBox())!;
    const b = (await slot(page, to).boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  await drag('.slot-grip', 2, 0);
  await expect.poll(order).toBe('Delay,Reverb,Distorsión');
  // También desde el nombre, sin que al soltar se abra su ventana.
  await drag('.slot-name', 0, 1);
  await expect.poll(order).toBe('Reverb,Delay,Distorsión');
  await expect(page.locator('.effect')).toHaveCount(0);
  await slot(page, 2).locator('.slot-grip').press('ArrowUp');
  await expect.poll(order).toBe('Reverb,Distorsión,Delay');
  await expect(slot(page, 1).locator('.slot-grip')).toBeFocused();
  await page.waitForTimeout(700);
  await slot(page, 1).getByRole('button', { name: 'Eliminar' }).click();
  await expect.poll(order).toBe('Reverb,Delay');
  await page.waitForTimeout(700);
  // Un arrastre entero se deshace de una vez.
  await page.keyboard.press('Control+z');
  await expect.poll(order).toBe('Reverb,Distorsión,Delay');
  await slot(page, 0).locator('.slot-name').press('Delete');
  await expect.poll(order).toBe('Distorsión,Delay');
});

for (const [name, width, height] of [['vertical', 320, 568], ['apaisado', 740, 330], ['tablet', 800, 1180]] as const) {
  test(`en una pantalla pequeña cabe todo y se vuelve al mezclador: ${name}`, async ({ page }) => {
    // Abre diecisiete ventanas: sola tarda seis segundos, y con otras a la vez pasaba de los quince.
    test.slow();
    await page.setViewportSize({ width, height });
    await start(page);
    const tab = page.locator('#tab-mixer');
    await tab.click();
    await expect(page.locator('.slot')).toHaveCount(10);
    const fits = (selector: string) => page.locator(selector).evaluateAll((all) => all.every((el) => {
      const b = el.getBoundingClientRect();
      return b.left >= 0 && b.right <= innerWidth;
    }));
    const all = ['Reverb', 'Distorsión', 'Delay', 'Ecualizador', 'Repetidor', 'Compresor', 'Chorus', 'Flanger', 'Phaser',
      'Filtro con LFO', 'Puerta de ruido', 'De-esser', 'Limitador', 'Vocoder', 'Corte', 'Analizador', 'Afinador'];
    for (const [n, item] of all.entries()) {
      // Llenas las 10 ranuras de la pista, lo que queda va a otra.
      if (n === 10) await strip(page, 5).locator('.strip-name').click();
      await add(page, n % 10, item);
      expect(await fits('.effect *')).toBe(true);
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
      await tab.click();
      await slot(page, 0).locator('.slot-name').click({ trial: true });
    }
    expect(await fits('.slot *')).toBe(true);
    await strip(page, 1).locator('.strip-name').click();
    await page.getByRole('tab', { name: 'Salida' }).click();
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Enviar también a…' }).click();
      await page.getByRole('menuitem').filter({ hasText: i ? 'Pista 3' : 'Pista 2' }).click();
    }
    await expect(page.locator('.send')).toHaveCount(3);
    expect(await fits('.routing *')).toBe(true);
    await page.locator('.send .slot-remove').last().click();
    await expect(page.locator('.send')).toHaveCount(2);
    expect((await strip(page, 1).locator('.fader').boundingBox())!.height).toBeGreaterThan(50);
    await page.locator('#tab-rack').click();
    await expect(page.locator('.window')).toHaveCount(0);
  });
}
