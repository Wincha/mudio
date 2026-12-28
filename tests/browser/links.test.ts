import { expect, test, type Page } from '@playwright/test';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';
import { environmentHas, reload } from './stored.ts';

async function open(page: Page) {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Teclado');`);
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await midi(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(page.locator('.midi-device')).toHaveCount(1);
}
const midi = (page: Page) => page.locator('.box.midi');
const send = (page: Page, ...data: number[]) => page.evaluate((data) =>
  (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.play('Teclado', ...data), data);
const volume = (page: Page) => page.locator('.channel').first().getByRole('slider', { name: 'Volumen' });
const bar = (page: Page) => page.locator('.link-bar');

test('un mando del teclado se enlaza tocando el de mudio, lo mueve, se guarda y se quita', async ({ page }) => {
  await open(page);
  await midi(page).getByRole('button', { name: 'Enlazar mandos' }).click();
  await expect(page.getByRole('dialog', { name: 'Configuración' })).toHaveCount(0);
  await expect(bar(page)).toContainText('Toca el mando o el botón de mudio');
  await volume(page).click();
  await expect(bar(page)).toContainText('«Kick · Volumen»');
  await expect(volume(page)).toHaveAttribute('data-chosen');
  await send(page, 0xb0, 21, 127);
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '100');
  // Sigue, para enlazar otro: un piloto, que no cambia al tocarlo.
  const led = page.locator('.channel').nth(1).locator('.led');
  await led.click();
  await expect(led).toHaveAttribute('aria-pressed', 'true');
  await send(page, 0xb0, 22, 0);
  await expect(led).toHaveAttribute('aria-pressed', 'false');
  await bar(page).getByRole('button', { name: 'Terminar' }).click();
  await expect(bar(page)).toHaveCount(0);
  await send(page, 0xb0, 21, 0);
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '0');
  await send(page, 0xb0, 22, 127);
  await expect(led).toHaveAttribute('aria-pressed', 'true');

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '0');
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await expect(page.locator('.link-name')).toHaveText(['Kick · Volumen', 'Clap · Activo']);
  await expect(page.locator('.midi-device')).toHaveCount(1);
  await send(page, 0xb0, 21, 64);
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '50');
  await midi(page).getByRole('button', { name: 'Quitar el enlace de «Kick · Volumen»' }).click();
  await expect(page.locator('.link-name')).toHaveCount(1);
  await send(page, 0xb0, 21, 127);
  await page.waitForTimeout(100);
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '50');
});

test('lo que se mueve desde el teclado, también la rueda de tono, se graba como eventos', async ({ page }) => {
  await open(page);
  await midi(page).getByRole('button', { name: 'Enlazar mandos' }).click();
  await volume(page).click();
  await send(page, 0xb0, 21, 100);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await page.locator('#record').click();
  await page.getByRole('dialog', { name: 'Grabar' }).getByLabel('Cuenta atrás').uncheck();
  await page.getByRole('button', { name: 'Empezar a grabar' }).click();
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(300);
  for (const v of [80, 40, 10]) {
    await send(page, 0xb0, 21, v);
    await send(page, 0xe0, 0, v);
    await page.waitForTimeout(60);
  }
  await send(page, 0xe0, 0, 64);
  await page.waitForTimeout(600);
  await page.locator('#record').click();
  await page.keyboard.press('Space');
  await page.locator('#record').click();
  await page.getByRole('button', { name: 'Ver los eventos grabados' }).click();
  await expect(page.locator('.event-name span')).toHaveText(['Kick · Volumen', 'Kick · Tono']);
  // El principio, los tres de la rueda y la vuelta al centro.
  const line = (await page.locator('.event-graph .line').nth(1).getAttribute('d'))!;
  expect(line.match(/V/g)).toHaveLength(5);
  expect(line).toMatch(/V0\.5000H1$/);
  // El mando se queda como estaba.
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '79');
});

test('el volumen general, el swing y los mandos de tiempo y de notas de un canal también se enlazan y se graban', async ({ page }) => {
  // Más estrecha, la consola no enseña el volumen general.
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Teclado');`);
  await page.goto('/');
  await page.locator('.channel').first().locator('.name').click();
  const win = page.getByRole('dialog', { name: 'Kick', exact: true });
  await win.getByRole('tab', { name: 'Varios' }).click();
  const echoes = win.getByRole('slider', { name: 'Cuántos ecos' });
  const shift = win.getByRole('slider', { name: 'Retraso de las notas' });
  const main = page.getByRole('slider', { name: 'Volumen general' });
  const swing = page.getByRole('slider', { name: 'Swing', exact: true });
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await midi(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(page.locator('.midi-device')).toHaveCount(1);
  await midi(page).getByRole('button', { name: 'Enlazar mandos' }).click();
  const knobs = [[main, 'Volumen general'], [swing, 'Swing'], [echoes, 'Kick · Cuántos ecos'], [shift, 'Kick · Retraso de las notas']] as const;
  for (const [i, [knob, name]] of knobs.entries()) {
    await knob.click();
    await expect(bar(page)).toContainText(`«${name}»`);
    await send(page, 0xb0, 21 + i, 0);
  }
  await bar(page).getByRole('button', { name: 'Terminar' }).click();
  for (const i of knobs.keys()) await send(page, 0xb0, 21 + i, 127);
  await expect(main).toHaveAttribute('aria-valuenow', '100');
  await expect(swing).toHaveAttribute('aria-valuenow', '100');
  await expect(echoes).toHaveAttribute('aria-valuenow', '10');
  await expect(shift).toHaveAttribute('aria-valuenow', '100');

  await page.locator('#record').click();
  await page.getByRole('dialog', { name: 'Grabar' }).getByLabel('Cuenta atrás').uncheck();
  await page.getByRole('button', { name: 'Empezar a grabar' }).click();
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(300);
  for (const v of [80, 40]) {
    await send(page, 0xb0, 21, v);
    await send(page, 0xb0, 22, v);
    await send(page, 0xb0, 24, v);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(600);
  await page.locator('#record').click();
  await page.keyboard.press('Space');
  await page.locator('#record').click();
  await page.getByRole('button', { name: 'Ver los eventos grabados' }).click();
  await expect(page.locator('.event-name span')).toHaveText(['Volumen general', 'Swing', 'Kick · Retraso de las notas']);
  // Los mandos se quedan como estaban.
  await expect(main).toHaveAttribute('aria-valuenow', '100');
  await expect(swing).toHaveAttribute('aria-valuenow', '100');
});

test('un pad enciende un efecto y un botón reproduce: lo de la canción va con ella, y las órdenes, con el programa', async ({ page }) => {
  await open(page);
  await page.getByRole('dialog', { name: 'Configuración' }).getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot-name').first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Delay', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delay', exact: true }).getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await midi(page).getByRole('button', { name: 'Enlazar mandos' }).click();
  const led = page.locator('.slot').first().locator('.led');
  await led.click();
  await expect(bar(page)).toContainText('Delay · Activo');
  await expect(led).toHaveAttribute('aria-pressed', 'true');
  // Enlazar el pad ya es pulsarlo: apagado.
  await send(page, 0x99, 40, 100);
  await send(page, 0x89, 40, 0);
  await expect(led).toHaveAttribute('aria-pressed', 'false');
  const play = page.locator('#play');
  await play.click();
  await expect(bar(page)).toContainText('«Reproducir');
  await send(page, 0xb0, 30, 127);
  await send(page, 0xb0, 30, 0);
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await bar(page).getByRole('button', { name: 'Terminar' }).click();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await send(page, 0xb0, 30, 127);
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await send(page, 0xb0, 30, 0);
  // Mantenido, solo mientras se pulsa.
  await page.waitForTimeout(900);
  await send(page, 0x99, 40, 100);
  await expect(led).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(400);
  await send(page, 0x89, 40, 0);
  await expect(led).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#stop').click();

  await environmentHas(page, 'do.play');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await page.locator('#open-browser').click();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await expect(page.locator('.midi-device')).toHaveCount(1);
  await expect(page.locator('.link-name')).toHaveText([/Delay · Activo$/]);
  const order = page.locator('.orders li').filter({ has: page.locator('.order-name', { hasText: /^Reproducir$/ }) });
  await expect(order.getByRole('button', { name: /^Quitar/ })).toHaveCount(1);
  // Con la configuración a la vista, otra canción cambia lo que enseña.
  await page.locator('.file-bar').getByRole('button', { name: 'Nuevo', exact: true }).click();
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect(page.locator('.link-name')).toHaveCount(0);
  await expect(order.getByRole('button', { name: /^Quitar/ })).toHaveCount(1);
});
