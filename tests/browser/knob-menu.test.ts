import { expect, test, type Page } from '@playwright/test';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';

const row = (page: Page) => page.locator('.channel').first();
const volume = (page: Page) => row(page).getByRole('slider', { name: 'Volumen' });
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Teclado');`);
  await page.goto('/');
  await expect(row(page)).toBeVisible();
});

test('el menú de un mando escribe su valor y lo devuelve al de fábrica, y se puede deshacer', async ({ page }) => {
  await volume(page).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Volumen: 78 %' })).toBeVisible();
  // Nada se mueve por abrirlo.
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '78');
  await item(page, 'Escribir el valor…').click();
  const field = page.getByLabel('Volumen, de 0 % a 100 %');
  await expect(field).toHaveValue('78 %');
  await field.fill('mucho');
  await field.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'mucho' })).toBeVisible();
  await field.fill('45');
  await field.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '45');
  await volume(page).click({ button: 'right' });
  await item(page, 'De fábrica: 78 %').click();
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '78');
  await page.locator('#undo').click();
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '45');
  // Con el teclado, Intro lo escribe sin pasar por el menú.
  await volume(page).focus();
  await page.keyboard.press('Enter');
  await field.fill('60');
  await field.press('Enter');
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '60');
});

test('desde el menú de un mando se dibuja su automatización y se enlaza con uno de un equipo', async ({ page }) => {
  await page.locator('#settings').click();
  await page.locator('.box.midi').getByRole('button', { name: 'Conectar' }).click();
  await expect(page.locator('.midi-device')).toHaveCount(1);
  await page.getByRole('dialog', { name: 'Configuración' }).getByRole('button', { name: 'Cerrar' }).click();
  const send = (...data: number[]) => page.evaluate((data) => (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.play('Teclado', ...data), data);

  await volume(page).click({ button: 'right' });
  await item(page, 'Enlazar con un mando MIDI…').click();
  await expect(page.locator('.link-bar')).toContainText('«Kick · Volumen»');
  await send(0xb0, 21, 127);
  // Era solo para este: acaba solo.
  await expect(page.locator('.link-bar')).toHaveCount(0);
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '100');
  await volume(page).click({ button: 'right' });
  await item(page, 'Quitar enlace').click();
  await send(0xb0, 21, 0);
  await page.waitForTimeout(100);
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '100');

  await volume(page).click({ button: 'right' });
  await item(page, 'Automatizar con un clip').click();
  await expect(page.locator('.clip')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: /Kick · Volumen/ })).toBeVisible();
});

test('un mando vuelve a como lo dejó el preset elegido', async ({ page }) => {
  await page.locator('#add').click();
  await item(page, '3 Osc').click();
  await page.locator('.channel .name').nth(4).click();
  const win = page.locator('.window:has(.window-controls)');
  await win.locator('.preset-name').click();
  await page.getByRole('menuitemcheckbox', { name: 'Ácido', exact: true }).click();
  const dial = win.locator('.synth-group').getByRole('slider', { name: 'Volumen' }).first();
  const before = (await dial.getAttribute('aria-valuenow'))!;
  await dial.focus();
  for (let i = 0; i < 3; i++) await dial.press(before === '0' ? 'ArrowUp' : 'ArrowDown');
  await expect(dial).not.toHaveAttribute('aria-valuenow', before);
  await dial.click({ button: 'right' });
  await item(page, /^Como en el preset: /).click();
  await expect(dial).toHaveAttribute('aria-valuenow', before);
});

test('los mandos del título del rack se arrastran, y el rack se queda donde está', async ({ page }) => {
  for (const name of ['Tono general', 'Swing']) {
    const dial = page.locator('#rack-title').getByRole('slider', { name });
    const rack = (await page.locator('#rack').boundingBox())!;
    const box = (await dial.boundingBox())!;
    const now = Number(await dial.getAttribute('aria-valuenow'));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 40, { steps: 4 });
    await page.mouse.up();
    expect(Number(await dial.getAttribute('aria-valuenow'))).toBeGreaterThan(now);
    expect(await page.locator('#rack').boundingBox()).toEqual(rack);
    await dial.dblclick();
    await expect(dial).toHaveAttribute('aria-valuenow', String(now));
  }
});

test('con el dedo, el menú sale al mantener pulsado y el mando no se mueve', async ({ page }) => {
  const box = (await volume(page).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await volume(page).evaluate((el, [x, y]) => {
    const at = (type: string, dy = 0) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', button: 0, clientX: x, clientY: y + dy }));
    el.setPointerCapture = () => {};
    el.hasPointerCapture = () => true;
    at('pointerdown');
    at('pointermove', -6);
  }, [x, y]);
  await expect(page.getByRole('menu', { name: 'Volumen: 78 %' })).toBeVisible();
  await expect(volume(page)).toHaveAttribute('aria-valuenow', '78');
});
