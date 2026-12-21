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
  await page.keyboard.press('F9');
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
