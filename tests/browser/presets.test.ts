import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { environmentHas, reload } from './stored.ts';

const win = (page: Page, name = 'Reverb') => page.getByRole('dialog', { name, exact: true });
const bar = (page: Page, name?: string) => win(page, name).getByRole('group', { name: 'Presets' });
const shown = (page: Page) => bar(page).locator('.preset-name');
const time = (page: Page) => win(page).getByRole('slider', { name: 'Duración' });
const choose = async (page: Page, item: string) => {
  await shown(page).click();
  await page.getByRole('menu').getByText(item, { exact: true }).click();
};
const saved = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');

async function open(page: Page, effect = 'Reverb') {
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText(effect, { exact: true }).click();
  await expect(win(page, effect)).toBeVisible();
}
async function start(page: Page, mixer = '#open-mixer') {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator(mixer).click();
}

test('los presets están en el título: se recorren, se eligen por categorías y se deshacen', async ({ page }) => {
  await start(page);
  await open(page);
  await expect(shown(page)).toHaveText('De fábrica');
  await saved(page);
  await win(page).getByRole('slider', { name: 'Mezcla' }).press('ArrowUp');
  await shown(page).click();
  await expect(page.getByRole('menu').getByRole('group', { name: 'Espacios' }).getByRole('menuitemcheckbox')).toHaveText(['Habitación', 'Sala de conciertos', 'Catedral', 'Cámara', 'Ambiente', 'Estadio']);
  await page.getByRole('menu').getByText('Estadio', { exact: true }).click();
  await expect(shown(page)).toHaveText('Estadio');
  // La mezcla es cosa de cada pista.
  await expect(win(page).getByRole('slider', { name: 'Mezcla' })).toHaveAttribute('aria-valuetext', '31 %');
  await bar(page).getByRole('button', { name: 'Preset siguiente' }).click();
  await expect(shown(page)).toHaveText('Placa');
  await saved(page);
  await bar(page).getByRole('button', { name: 'Preset anterior' }).click();
  await expect(shown(page)).toHaveText('Estadio');
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(shown(page)).toHaveText('Placa');
  // Al mover un mando deja de ser ese, pero se sigue desde ahí.
  await time(page).press('ArrowUp');
  await expect(shown(page)).toHaveText('Placa *');
  await bar(page).getByRole('button', { name: 'Preset siguiente' }).click();
  await expect(shown(page)).toHaveText('Para caja');
});

test('el elegido va con el proyecto: tras retocarlo y recargar, se sabe cuál era y se puede volver a él', async ({ page }) => {
  await start(page);
  await open(page);
  await choose(page, 'Estadio');
  await time(page).press('ArrowUp');
  await expect(shown(page)).toHaveText('Estadio *');
  await page.keyboard.press('Escape');
  // Y un sintetizador, que además le pone su nombre al canal mientras no tenga otro.
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc' }).click();
  const name = page.locator('.channel .name').nth(4);
  await expect(name).toHaveText('3 Osc');
  await name.click();
  const synth = page.locator('.window', { has: page.locator('.synth-group') });
  const shownIn = synth.locator('.preset-name');
  await shownIn.click();
  await page.getByRole('menu').getByText('Ácido', { exact: true }).click();
  await expect(name).toHaveText('Ácido');
  await shownIn.click();
  await page.getByRole('menu').getByText('Guardar como preset…', { exact: true }).click();
  await page.getByLabel('Nombre').fill('Lija');
  await page.keyboard.press('Enter');
  await expect(name).toHaveText('Lija');
  await synth.locator('.synth-group').getByRole('slider', { name: 'Volumen' }).first().press('ArrowUp');
  await expect(shownIn).toHaveText('Lija *');
  await saved(page);
  await reload(page);
  await page.locator('#open-mixer').click();
  await page.locator('.slot-name').first().click();
  await expect(shown(page)).toHaveText('Estadio *');
  await time(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Como en el preset/ }).click();
  await expect(shown(page)).toHaveText('Estadio');
  await win(page).getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('#open-mixer').click();
  await name.click();
  await expect(shownIn).toHaveText('Lija *');
  // Con un nombre puesto a mano, no se toca.
  await name.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Renombrar y color…' }).click();
  await page.getByLabel('Nombre').fill('Mío');
  await page.keyboard.press('Enter');
  await shownIn.click();
  await page.getByRole('menu').getByText('Ácido', { exact: true }).click();
  await expect(shownIn).toHaveText('Ácido');
  await expect(name).toHaveText('Mío');
});

test('los del usuario se guardan, sirven en otro efecto igual, van con el entorno y se eliminan', async ({ page }) => {
  await page.addInitScript(() => { for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x); });
  await start(page);
  await open(page);
  await time(page).press('ArrowUp');
  const mine = (await time(page).getAttribute('aria-valuetext'))!;
  await choose(page, 'Guardar como preset…');
  await page.getByLabel('Nombre').fill('La mía');
  await page.keyboard.press('Enter');
  await expect(shown(page)).toHaveText('La mía');
  await environmentHas(page, 'La mía');
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip-name').nth(2).click();
  await open(page);
  await expect(shown(page)).toHaveText('De fábrica');
  await choose(page, 'La mía');
  await expect(time(page)).toHaveAttribute('aria-valuetext', mine);
  // Solo salen en el suyo.
  await open(page, 'Delay');
  await bar(page, 'Delay').locator('.preset-name').click();
  await expect(page.getByRole('menu')).toContainText('Corcheas');
  await expect(page.getByRole('menu')).not.toContainText('La mía');
  await page.keyboard.press('Escape');

  await page.locator('#settings').click();
  const settings = page.getByRole('dialog', { name: 'Configuración' });
  const download = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Guardar entorno…' }).click();
  const file = await readFile(await (await download).path());
  await settings.getByRole('button', { name: 'Cerrar' }).click();
  await win(page, 'Delay').getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('.slot-name', { hasText: 'Reverb' }).click(); // La trae al frente.
  await choose(page, 'Eliminar «La mía»');
  // Pregunta: no se puede deshacer.
  await expect(shown(page)).toHaveText('La mía');
  await page.locator('.popup').getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(shown(page)).toHaveText('Sin preset');
  await page.locator('#settings').click();
  const chooser = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'Cargar entorno…' }).click();
  await (await chooser).setFiles({ name: 'x.mdenv', mimeType: 'application/zip', buffer: file });
  await expect(shown(page)).toHaveText('La mía');
});

for (const [name, width, height] of [['vertical', 320, 568], ['apaisado', 740, 330]] as const) {
  test(`en una pantalla pequeña, los presets caben en el título: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await start(page, '#tab-mixer');
    await open(page, 'Distorsión');
    await bar(page, 'Distorsión').locator('.preset-name').click();
    await page.getByRole('menu').getByText('Saturada', { exact: true }).click();
    await expect(bar(page, 'Distorsión').locator('.preset-name')).toHaveText('Saturada');
    const inside = await win(page, 'Distorsión').locator('.window-title, .window-title *').evaluateAll((all) => all.every((el) => {
      const b = el.getBoundingClientRect();
      return b.left >= 0 && b.right <= innerWidth;
    }));
    expect(inside).toBe(true);
    await win(page, 'Distorsión').getByRole('button', { name: 'Cerrar' }).click();
    await expect(win(page, 'Distorsión')).toHaveCount(0);
  });
}

test('los presets numerados van plegados por familias, y se prueban sin cerrar el menú', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await page.locator('.channel .name').nth(4).click();
  const win = page.locator('.window:has(.window-controls)');
  const name = win.locator('.preset-name');
  await name.click();
  const menu = page.getByRole('menu', { name: 'Presets' });
  const family = menu.getByRole('menuitem', { name: 'Makina · Bajos' });
  const third = menu.getByRole('menuitemcheckbox', { name: 'Bajo 3', exact: true });
  await expect(family).toHaveAttribute('aria-expanded', 'false');
  await expect(third).toBeHidden();
  await family.click();
  await third.click();
  await expect(name).toHaveText('Bajo 3');
  await expect(third).toHaveAttribute('aria-checked', 'true');
  await menu.getByRole('menuitemcheckbox', { name: 'Bajo 4', exact: true }).click();
  await expect(third).toHaveAttribute('aria-checked', 'false');
  await expect(name).toHaveText('Bajo 4');
  // Al volver, la familia del que está puesto sale abierta.
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await name.click();
  await expect(family).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Bajo 4', exact: true })).toBeInViewport();
});
