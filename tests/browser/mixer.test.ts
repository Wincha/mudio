import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';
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

test('caben más de cien canales en el mismo nodo, y los que se cierran callan', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, createMaster, synthSample } = window.studio;
    const render = async (keep: number) => {
      const ctx = new OfflineAudioContext(2, 9600, 48000);
      const master = await createMaster(ctx);
      const sample = synthSample(() => 0.004, 1);
      const channels = await Promise.all(Array.from({ length: 130 }, () => Channel.create(ctx, '', sample, master)));
      channels.forEach((c, i) => { c.volume = 1; c.mixerTrack = i % 126; c.noteOn(60); });
      channels.slice(keep).forEach((c) => c.dispose());
      await channels[0].flush();
      return (await ctx.startRendering()).getChannelData(0)[9000];
    };
    return [await render(130), await render(50)];
  });
  expect(r[0]).toBeCloseTo(0.52, 3);
  expect(r[1]).toBeCloseTo(0.2, 3);
});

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
      // La 1 va solo a la 5, a la mitad de su nivel, y sale cambiada de fase: se resta de la 2.
      bus: await render((m) => {
        m.sendOnly(1, 5);
        m.change(5, { volume: 0.5 ** (1 / 2.89), inverted: true });
      }),
      parallel: await render((m) => m.setSend(1, 5, 1)),
      direct: await render((m, c) => { c.mixerTrack = 0; m.solo(9); }),
    };
  });
  const close = (now: number[], want: number[]) => now.forEach((x, i) => expect(x).toBeCloseTo(want[i], 4));
  close(r.plain, [0.5, 0.5]);
  close(r.pan, [0.5, 0.25]);
  close(r.muted, [0.25, 0.25]);
  close(r.master, [0, 0]);
  close(r.solo, [0.25 * 1.25 ** 2.89, 0.25 * 1.25 ** 2.89]);
  close(r.bus, [0.125, 0.125]);
  close(r.parallel, [0.75, 0.75]);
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
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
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

const output = (page: Page) => page.locator('.routing');
const pick = (page: Page, i: number) => strip(page, i).locator('.strip-name').click();

test('en la pestaña Salida se manda una pista a otra, se deshace y se guarda', async ({ page }) => {
  await page.locator('#open-mixer').click();
  await page.getByRole('tab', { name: 'Salida' }).click();
  await expect(page.locator('.slots-title span')).toHaveText('Salida: Pista 1');
  const sends = output(page).locator('.send > span');
  await expect(sends).toHaveText(['Master']);
  await output(page).getByRole('button', { name: 'Enviar también a…' }).click();
  await expect(page.getByRole('menuitem', { name: 'Master' })).toBeDisabled();
  await page.getByRole('menuitem', { name: 'Pista 5 (libre)' }).click();
  await expect(sends).toHaveText(['Master', 'Pista 5']);
  await expect(strip(page, 5)).toHaveClass(/target/);
  await expect(page.getByRole('tab', { name: 'Salida' })).toHaveClass(/used/);
  const amount = output(page).getByRole('slider', { name: 'Nivel del envío' }).nth(1);
  await page.waitForTimeout(700);
  await amount.press('ArrowDown');
  await expect(amount).toHaveAttribute('aria-valuetext', '99 %');
  // Suena en las dos.
  await page.keyboard.press('KeyZ');
  await expect.poll(() => level(page, 5), { intervals: [10] }).toBeGreaterThan(0.5);
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+z');
  await expect(amount).toHaveAttribute('aria-valuetext', '100 %');
  await output(page).getByRole('button', { name: 'Eliminar' }).first().click();
  await expect(sends).toHaveText(['Pista 5']);
  await expect(strip(page, 5)).toContainText('← 1');
  await pick(page, 5);
  await expect(output(page)).toContainText('Recibe de: Pista 1 · Kick');
  await expect(strip(page, 1)).toHaveClass(/source/);
  // De vuelta no se puede: sería un círculo.
  await output(page).getByRole('button', { name: 'Enviar también a…' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pista 1 · Kick' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await output(page).getByRole('slider', { name: 'Separación' }).press('ArrowDown');
  await output(page).getByRole('button', { name: 'Invertir la fase' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.getByRole('tab', { name: 'Salida' }).click();
  await expect(sends).toHaveText(['Pista 5']);
  await pick(page, 5);
  await expect(output(page).getByRole('slider', { name: 'Separación' })).toHaveAttribute('aria-valuetext', '1 % hacia mono');
  await expect(output(page).getByRole('button', { name: 'Invertir la fase' })).toHaveAttribute('aria-pressed', 'true');
});

test('desde el menú de una pista se le manda la elegida, también para hacer un grupo', async ({ page }) => {
  await page.locator('#open-mixer').click();
  await page.getByRole('tab', { name: 'Salida' }).click();
  const onto = async (i: number, item: string) => {
    await strip(page, i).locator('.strip-name').click({ button: 'right' });
    await page.getByRole('menu').getByText(item, { exact: true }).click();
  };
  await pick(page, 2);
  await onto(40, 'Enviar aquí «Pista 2»');
  await expect(output(page).locator('.send')).toHaveCount(2);
  await onto(40, 'Llevar «Pista 2» solo aquí');
  await expect(output(page).locator('.send > span')).toHaveText(['Pista 40']);
  await onto(40, 'Enviar aquí «Pista 2»');
  await expect(output(page)).toContainText('No va a ningún sitio');
});

test('un canal nuevo va a la primera pista libre', async ({ page }) => {
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Sample', exact: true }).click();
  await expect(page.locator('.channel .track').nth(4)).toHaveText('5');
});

test('al abrir el mezclador o un compresor con todo parado, los medidores no enseñan lo que sonó antes', async ({ page }) => {
  const mixer = page.locator('#open-mixer');
  const compressor = page.getByRole('dialog', { name: 'Compresor', exact: true });
  /** Suena un poco, para, y espera a que se haya callado del todo. */
  const playAndStop = async () => {
    await page.locator('#play').click();
    const main = page.locator('#console').getByRole('meter');
    await expect.poll(async () => Number(await main.getAttribute('aria-valuenow')), { intervals: [70, 110, 130] }).toBeGreaterThan(-12);
    await page.locator('#stop').click();
    await expect(main).toHaveAttribute('aria-valuenow', '-60');
  };
  /** Lo más que marca un medidor en el medio segundo de después de pulsar ahí. */
  const most = (button: string, read: string) => page.evaluate(async ([button, read]) => {
    document.querySelector<HTMLElement>(button)!.click();
    let most = 0;
    for (const from = performance.now(); performance.now() - from < 500;) {
      await new Promise(requestAnimationFrame);
      for (const el of document.querySelectorAll(read)) {
        most = Math.max(most, el.matches('.meter-cover') ? 1 - new DOMMatrix(getComputedStyle(el).transform).d : Number(el.getAttribute('aria-valuenow')));
      }
    }
    return most;
  }, [button, read] as const);

  for (const n of [0, 4, 8, 12]) await page.locator('.channel').first().locator('.step').nth(n).click();
  await playAndStop();
  expect(await most('#open-mixer', '.strip .meter-cover')).toBe(0);

  await strip(page, 0).locator('.strip-name').click();
  await page.locator('.slot').first().locator('.slot-name').click();
  await page.getByRole('menu').getByText('Compresor', { exact: true }).click();
  await expect(compressor).toBeVisible();
  await page.locator('#play').click();
  await expect.poll(async () => Number(await compressor.getByRole('meter').getAttribute('aria-valuenow'))).toBeGreaterThan(1);
  await page.locator('#stop').click();
  await compressor.locator('.window-title > .window-button').last().click();
  await expect(compressor).toBeHidden();
  await playAndStop();
  expect(await most('.slot .slot-name', '.reduction-bar')).toBeLessThan(0.1);
  await mixer.click();
});

test('varias pistas marcadas se mueven, se apagan y se agrupan a la vez', async ({ page }) => {
  await page.keyboard.press('F9');
  const name = (i: number) => strip(page, i).locator('.strip-name');
  await name(1).click();
  await name(3).click({ modifiers: ['Shift'] });
  await expect(page.locator('.strip.marked')).toHaveCount(3);
  await name(2).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.strip.marked')).toHaveCount(2);
  await volume(page, 1).press('PageDown');
  const at = (i: number) => volume(page, i).getAttribute('aria-valuenow');
  await expect.poll(async () => await at(3) === await at(1)).toBe(true);
  expect([Number(await at(1)) < 100, await at(2)]).toEqual([true, '100']);
  await led(page, 3).click();
  await expect(led(page, 1)).toHaveAttribute('aria-pressed', 'false');
  await expect(led(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await led(page, 3).click();
  await name(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Agrupar en una pista nueva… (2)' }).click();
  await page.getByLabel('Nombre').fill('Batería');
  await page.keyboard.press('Enter');
  await expect(page.locator('.strip.selected .strip-label')).toHaveText('Batería');
  await expect(page.locator('.strip.source')).toHaveCount(2);
  await expect(page.locator('.strip.marked')).toHaveCount(0);
  // Todo eso se deshace.
  for (let i = 0; i < 6 && await page.locator('.strip.source').count() > 0; i++) await page.keyboard.press('Control+z');
  await expect(page.locator('.strip-label', { hasText: 'Batería' })).toHaveCount(0);
});

test('los efectos de una pista se copian a otras, y se apagan todos a la vez para comparar', async ({ page }) => {
  await page.keyboard.press('F9');
  const name = (i: number) => strip(page, i).locator('.strip-name');
  const choose = async (i: number, label: string | RegExp) => {
    await name(i).click({ button: 'right' });
    await page.getByRole('menuitem', { name: label }).or(page.getByRole('menuitemcheckbox', { name: label })).click();
  };
  await name(1).click();
  await page.locator('.slot-name').first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Reverb', exact: true }).or(page.getByRole('menuitem', { name: 'Reverb', exact: true })).click();
  await choose(1, 'Copiar los efectos');
  await name(2).click();
  await name(3).click({ modifiers: ['Shift'] });
  await choose(3, /^Pegar los efectos de .*\(2\)$/);
  await expect(page.locator('.strip.fx')).toHaveCount(3);
  const power = page.locator('.slots-title .led');
  await name(1).click();
  await expect(power).toHaveAttribute('aria-pressed', 'true');
  await power.click();
  await expect(strip(page, 1)).toHaveClass(/bypassed/);
  await expect(strip(page, 2)).not.toHaveClass(/bypassed/);
  await saved(page);
  await reload(page);
  await page.keyboard.press('F9');
  await expect(strip(page, 1)).toHaveClass(/bypassed/);
});
