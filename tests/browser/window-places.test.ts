import { expect, test, type Locator, type Page } from '@playwright/test';

/** Arrastra por su título. */
async function drag(page: Page, title: Locator, dx: number, dy: number) {
  const box = (await title.boundingBox())!;
  const [x, y] = [box.x + 40, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}
const at = async (el: Locator) => {
  const { x, y } = (await el.boundingBox())!;
  return [Math.round(x), Math.round(y)];
};

test('el rack y las ventanas vuelven donde estaban al recargar, y moverlos no es un paso que deshacer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const rack = page.locator('#rack');
  const start = await at(rack);
  await drag(page, page.locator('#rack-title'), 160, 70);
  const moved = await at(rack);
  expect(moved).not.toEqual(start);

  await page.keyboard.press('F9');
  const mixer = page.getByRole('dialog', { name: 'Mixer' });
  await expect(mixer).toBeVisible();
  const opened = await at(mixer);
  await drag(page, mixer.locator('.window-title'), -90, 60);
  const there = await at(mixer);
  expect(there).not.toEqual(opened);
  await expect(page.locator('#undo')).toBeDisabled();

  await page.waitForTimeout(800);
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect.poll(() => at(rack)).toEqual(moved);
  await expect(mixer).toBeVisible();
  await expect.poll(() => at(mixer)).toEqual(there);
});

test('el archivo del proyecto lleva dónde estaba el rack, y al abrirlo vuelve allí', async ({ page }) => {
  // Sin el selector nativo, que un test no puede manejar, se guarda como descarga.
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const rack = page.locator('#rack');
  await drag(page, page.locator('#rack-title'), 200, 90);
  const saved = await at(rack);
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nombre').fill('sitio');
  await page.keyboard.press('Enter');
  const path = await (await download).path();

  await drag(page, page.locator('#rack-title'), -150, 120);
  expect(await at(rack)).not.toEqual(saved);
  // Mover no es un cambio: abre sin preguntar.
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(path);
  await expect.poll(() => at(rack)).toEqual(saved);
});

const ready = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
};
const saveAs = async (page: Page, name: string) => {
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nombre').fill(name);
  await page.keyboard.press('Enter');
  return (await download).path();
};
const openFile = async (page: Page, path: string) => {
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(path);
};
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

test('el proyecto lleva las ventanas abiertas, con su sitio y su tamaño, y al abrirlo vuelven', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot-name').first().click();
  await page.getByRole('menuitemcheckbox', { name: 'Reverb', exact: true }).click();
  await page.locator('.channel .name').first().click();
  await expect(dialog(page, 'Kick')).toBeVisible();
  await page.locator('#open-playlist').click();
  await page.locator('.playlist').evaluate((el) => { el.style.width = '620px'; el.style.height = '300px'; });
  await drag(page, dialog(page, 'Playlist').locator('.window-title'), -60, 90);
  const playlist = await at(dialog(page, 'Playlist'));
  const effect = await at(dialog(page, 'Reverb'));
  const path = await saveAs(page, 'ventanas');

  // Otro proyecto, con otras: las de antes se van.
  for (const name of ['Mixer', 'Reverb', 'Kick', 'Playlist']) await dialog(page, name).getByRole('button', { name: 'Cerrar', exact: true }).evaluate((b) => (b as HTMLElement).click());
  await page.locator('#open-roll').click();
  await openFile(page, path);
  for (const name of ['Mixer', 'Reverb', 'Kick', 'Playlist']) await expect(dialog(page, name)).toBeVisible();
  await expect(dialog(page, 'Piano roll')).toHaveCount(0);
  await expect.poll(() => at(dialog(page, 'Playlist'))).toEqual(playlist);
  await expect.poll(() => at(dialog(page, 'Reverb'))).toEqual(effect);
  expect(await page.locator('.playlist').evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight])).toEqual([620, 300]);
});

test('en un móvil se abre la de delante, y las demás esperan en la tira de abajo', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(page);
  await page.locator('.channel .name').first().click();
  await page.locator('.channel .name').nth(1).click();
  const path = await saveAs(page, 'movil');
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(dialog(page, 'Clap')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await openFile(page, path);
  const dock = page.locator('#dock');
  await expect(dialog(page, 'Clap')).toBeVisible();
  await expect(dialog(page, 'Kick')).toHaveCount(0);
  await expect(dock.locator('.dock-name')).toHaveText(['Kick', 'Clap']);
  await dock.getByRole('button', { name: 'Kick', exact: true }).click();
  await expect(dialog(page, 'Kick')).toBeVisible();
  await expect(dialog(page, 'Clap')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // En el rack siguen a mano, y se quitan de una en una.
  await page.locator('#tab-rack').click();
  await expect(page.locator('#rack')).toBeVisible();
  await expect(dialog(page, 'Kick')).toHaveCount(0);
  await dock.getByRole('button', { name: 'Quitar Clap' }).click();
  await expect(dock.locator('.dock-name')).toHaveText(['Kick']);
  for (const [width, height] of [[320, 568], [700, 330]]) {
    await page.setViewportSize({ width, height });
    await expect(dock).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.body.getBoundingClientRect().bottom <= innerHeight + 1)).toBe(true);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', `-${width}.png`) });
  }
  // Con sitio de sobra, vuelve como ventana.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dock).toBeHidden();
  await expect(dialog(page, 'Kick')).toBeVisible();
});
