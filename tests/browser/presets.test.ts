import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { environmentHas } from './stored.ts';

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
  await expect(page.getByRole('menu').getByRole('group', { name: 'Espacios' }).getByRole('menuitemcheckbox')).toHaveText(['Habitación', 'Sala de conciertos', 'Catedral']);
  await page.getByRole('menu').getByText('Catedral', { exact: true }).click();
  await expect(shown(page)).toHaveText('Catedral');
  await expect(time(page)).toHaveAttribute('aria-valuetext', '7 s');
  // La mezcla es cosa de cada pista.
  await expect(win(page).getByRole('slider', { name: 'Mezcla' })).toHaveAttribute('aria-valuetext', '31 %');
  await bar(page).getByRole('button', { name: 'Preset siguiente' }).click();
  await expect(shown(page)).toHaveText('Placa');
  await saved(page);
  await bar(page).getByRole('button', { name: 'Preset anterior' }).click();
  await expect(shown(page)).toHaveText('Catedral');
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(shown(page)).toHaveText('Placa');
  // Al mover un mando deja de ser ese, pero se sigue desde ahí.
  await time(page).press('ArrowUp');
  await expect(shown(page)).toHaveText('Placa *');
  await bar(page).getByRole('button', { name: 'Preset siguiente' }).click();
  await expect(shown(page)).toHaveText('Para caja');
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
  await page.reload();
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
