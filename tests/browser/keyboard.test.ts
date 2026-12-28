import { expect, test, type Page } from '@playwright/test';

/** Lo que hace quien no usa ratón: tabulador, flechas y un lector de pantalla que lee lo que se anuncia. */
const open = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
};
const said = (page: Page) => page.locator('#said');
const channel = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

test('una ventana abierta con el teclado se lleva el foco, y al cerrarla vuelve a donde estaba', async ({ page }) => {
  await open(page);
  const kick = page.getByRole('button', { name: 'Kick', exact: true });
  await kick.press('Enter');
  const win = page.getByRole('dialog', { name: 'Kick' });
  await expect(win).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(win.locator(':focus')).toHaveCount(1);
  await win.getByRole('button', { name: 'Cerrar', exact: true }).press('Enter');
  await expect(win).toHaveCount(0);
  await expect(kick).toBeFocused();
  // Con el ratón, el foco no se mueve.
  await kick.click();
  await expect(win).toBeVisible();
  await expect(win).not.toBeFocused();
});

test('las ventanas que no son de la canción se cierran con Escape', async ({ page }) => {
  await open(page);
  await page.locator('#settings').press('Enter');
  const settings = page.getByRole('dialog', { name: 'Configuración' });
  await expect(settings).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(page.locator('#settings')).toBeFocused();
});

test('Ctrl+F6 va de una ventana a otra y al rack', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F9');
  await expect(page.getByRole('dialog', { name: 'Mixer' })).toBeFocused();
  await page.keyboard.press('F7');
  await expect(page.locator('.roll .lanes')).toBeFocused();
  await page.keyboard.press('Control+F6');
  await expect(page.locator('.channel.selected .name')).toBeFocused();
  await page.keyboard.press('Control+F6');
  await expect(page.getByRole('dialog', { name: 'Mixer' })).toBeFocused();
  await page.keyboard.press('Control+Shift+F6');
  await expect(page.locator('.channel.selected .name')).toBeFocused();
});

test('Mayús+F10 abre el menú de lo que tiene el foco', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Clap', exact: true }).press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Clap' });
  await expect(menu).toBeVisible();
  await expect(page.locator('.window')).toHaveCount(0);
  // De un extremo al otro.
  await page.keyboard.press('End');
  await expect(menu.locator('button:enabled').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(menu.locator('button:enabled').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Clap', exact: true })).toBeFocused();
});

test('los pasos se recorren con las flechas, y cada canal es una sola parada del tabulador', async ({ page }) => {
  await open(page);
  const kick = channel(page, 'Kick');
  await kick.getByRole('button', { name: 'Paso 1', exact: true }).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(kick.getByRole('button', { name: 'Paso 5', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(kick.getByRole('button', { name: 'Paso 5', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(channel(page, 'Clap').getByRole('button', { name: 'Paso 5', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(channel(page, 'Clap').getByRole('button', { name: 'Paso 16', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(channel(page, 'Hat').getByRole('button', { name: 'Canal encendido' })).toBeFocused();
});

test('en el mixer, las flechas cambian de pista y el tabulador entra solo en la elegida', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F9');
  const names = page.locator('.strip-name');
  await names.nth(1).focus();
  await page.keyboard.press('ArrowRight');
  await expect(names.nth(2)).toBeFocused();
  await expect(page.locator('.strip').nth(2)).toHaveClass(/selected/);
  await page.keyboard.press('Home');
  await expect(names.nth(0)).toBeFocused();
  await expect(page.locator('.strip [tabindex="0"], .strip button:not([tabindex="-1"])')).toHaveCount(4);
});

test('el piano roll y el playlist dicen dónde está el cursor y qué hay', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F7');
  const roll = page.getByRole('application', { name: 'Piano roll' });
  await expect(roll).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(said(page)).toHaveText(/^[A-G]#?\d, compás 1, paso 1$/);
  await page.keyboard.press('Enter');
  await expect(said(page)).toHaveText(/^[A-G]#?\d, compás 1, paso 1: nota, largo \d+, elegido$/);
  await page.keyboard.press('Shift+ArrowRight');
  await expect(said(page)).toHaveText(/compás 1, paso 2: nota/);
  await page.keyboard.press('Delete');
  await expect(said(page)).toHaveText('Borrado');
  await page.keyboard.press('PageDown');
  await expect(said(page)).toHaveText(/compás 2, paso 1$/);
  await page.keyboard.press('F8');
  await expect(page.getByRole('application', { name: 'Playlist' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(said(page)).toHaveText(/^Pista \d, compás 1, paso 1$/);
  await page.keyboard.press('Enter');
  await expect(said(page)).toHaveText(/^Pista \d, compás 1, paso 1: Patrón 1, largo 16, elegido$/);
});

test('se dice lo que se deshace y los cambios de modo y de patrón', async ({ page }) => {
  await open(page);
  await channel(page, 'Kick').getByRole('button', { name: 'Paso 1', exact: true }).press('Enter');
  await page.keyboard.press('Control+z');
  await expect(said(page)).toHaveText(/^Deshacer: .*Kick/);
  await page.keyboard.press('Control+y');
  await expect(said(page)).toHaveText(/^Rehacer: .*Kick/);
  await page.keyboard.press('l');
  await expect(said(page)).toHaveText('Modo canción');
  await page.keyboard.press('F4');
  await page.keyboard.press('-');
  await expect(said(page)).toHaveText('Patrón 1');
  // Se dice, pero no ocupa sitio en la página.
  const box = (await said(page).boundingBox())!;
  expect(box.width * box.height).toBeLessThanOrEqual(1);
});

test('un mando va a saltos con Re Pág y Av Pág, y a sus extremos con Inicio y Fin', async ({ page }) => {
  await open(page);
  const volume = channel(page, 'Kick').getByRole('slider', { name: 'Volumen' });
  const value = async () => Number(await volume.getAttribute('aria-valuenow'));
  const before = await value();
  await volume.press('PageDown');
  expect(before - await value()).toBeGreaterThanOrEqual(5);
  await volume.press('Home');
  await expect(volume).toHaveAttribute('aria-valuenow', (await volume.getAttribute('aria-valuemin'))!);
  await volume.press('End');
  await expect(volume).toHaveAttribute('aria-valuenow', (await volume.getAttribute('aria-valuemax'))!);
});

test('las pistas del playlist son una sola parada, y se recorren con las flechas', async ({ page }) => {
  await open(page);
  await page.keyboard.press('F8');
  const leds = page.locator('.playlist .head .led');
  const stops = () => page.locator('.playlist .head button').evaluateAll((all) => all.filter((b) => (b as HTMLElement).tabIndex === 0).length);
  expect(await stops()).toBe(1);
  await leds.first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(leds.nth(2)).toBeFocused();
  expect(await stops()).toBe(1);
  await page.keyboard.press('Enter');
  await expect(leds.nth(2)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Home');
  await expect(leds.first()).toBeFocused();
});
