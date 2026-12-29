import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const names = (page: Page) => page.locator('.channel .name').allTextContents();
const row = (page: Page, name: string) => page.locator('.channel').filter({ has: page.locator('.name', { hasText: name }) }).first();
const marked = (page: Page) => page.locator('.channel.marked .name').allTextContents();
const press = (page: Page, name: string, key: 'ControlOrMeta' | 'Shift') => row(page, name).locator('.name').click({ modifiers: [key] });
const menu = async (page: Page, name: string, item: RegExp) => {
  await row(page, name).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: item }).or(page.getByRole('menuitemcheckbox', { name: item })).click();
};
const lights = (page: Page) => page.locator('.channel .led').evaluateAll((all) => all.map((b) => b.getAttribute('aria-pressed') === 'true'));

test('con varios canales marcados, la luz, el volumen y la pista valen para todos', async ({ page }) => {
  // Kick es el elegido: marcar otro lo marca también a él, y no abre ninguna ventana.
  await row(page, 'Kick').locator('.select').click();
  await press(page, 'Clap', 'ControlOrMeta');
  await expect.poll(() => marked(page)).toEqual(['Kick', 'Clap']);
  await expect(page.locator('.window')).toHaveCount(0);
  await expect(page.locator('#hint')).toContainText('Canales marcados: 2');

  await row(page, 'Clap').locator('.led').click();
  await expect.poll(() => lights(page)).toEqual([false, false, true, true]);
  await row(page, 'Kick').locator('.led').click();
  await expect.poll(() => lights(page)).toEqual([true, true, true, true]);

  const volumes = () => page.locator('.channel').getByRole('slider', { name: 'Volumen' }).evaluateAll((all) => all.map((k) => Number(k.getAttribute('aria-valuenow'))));
  const before = await volumes();
  const box = (await row(page, 'Kick').getByRole('slider', { name: 'Volumen' }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
  const after = await volumes();
  expect(after[0]).toBeLessThan(before[0]);
  expect(after[1]).toBe(after[0]);
  expect(after.slice(2)).toEqual(before.slice(2));

  // Con Mayús, hasta ahí; un clic sin nada los quita.
  await press(page, 'Hat', 'Shift');
  await expect.poll(() => marked(page)).toEqual(['Kick', 'Clap', 'Hat']);
  await row(page, 'Hat').locator('.select').click();
  await expect.poll(() => marked(page)).toEqual([]);
  // El botón derecho en la luz de elegir también marca.
  await row(page, 'Hat').locator('.select').click({ button: 'right' });
  await expect.poll(() => marked(page)).toEqual(['Hat']);
});

test('el menú de un marcado agrupa, mueve, clona y elimina los que lo están, en un solo paso de deshacer', async ({ page }) => {
  const all = await names(page);
  await row(page, all[2]).locator('.select').click();
  await press(page, all[3], 'ControlOrMeta');
  await menu(page, all[3], /^Subir en el rack \(2\)/);
  await expect.poll(() => names(page)).toEqual([all[0], all[2], all[3], all[1]]);
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => names(page)).toEqual(all);

  await menu(page, all[3], /^Grupo del rack… \(2\)/);
  await page.getByRole('menuitem', { name: 'Grupo nuevo…' }).click();
  await page.getByLabel('Nombre').fill('Los dos');
  await page.keyboard.press('Enter');
  await page.locator('#rack-filter').click();
  await page.getByRole('menuitemcheckbox', { name: 'Los dos', exact: true }).click();
  await expect(page.locator('.channel:visible')).toHaveCount(2);
  await page.locator('#rack-filter').click();
  await page.getByRole('menuitemcheckbox', { name: 'Todos', exact: true }).click();

  await menu(page, all[3], /^Clonar \(2\)/);
  await expect(page.locator('.channel')).toHaveCount(6);
  await saved(page);
  await menu(page, all[2], /^Eliminar… \(2\)/);
  await expect(page.getByText('¿Eliminar 2 canales y sus pasos?')).toBeVisible();
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(4);
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(6);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(6);
  await expect(page.locator('.channel.marked')).toHaveCount(0);
});

test('el botón derecho en la luz de un canal deja oír solo ese, y repetirlo los deja como estaban', async ({ page }) => {
  await row(page, 'Hat').locator('.led').click();
  const before = await lights(page);
  await row(page, 'Kick').locator('.led').click({ button: 'right' });
  await expect.poll(() => lights(page)).toEqual([true, false, false, false]);
  await row(page, 'Kick').locator('.led').click({ button: 'right' });
  await expect.poll(() => lights(page)).toEqual(before);
});
