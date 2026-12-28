import { expect, test, type Page } from '@playwright/test';

const row = (page: Page) => page.locator('.channel').nth(4);
const viewer = (page: Page) => page.getByRole('dialog', { name: 'Vídeo', exact: true });
/** Cuántas filas del visor tienen algo pintado: la onda plana ocupa muy pocas. */
const litRows = (page: Page) => viewer(page).locator('canvas').evaluate((c: HTMLCanvasElement) => {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  let rows = 0;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (Math.max(data[i], data[i + 1], data[i + 2]) > 80) {
        rows++;
        break;
      }
    }
  }
  return rows;
});
/** Cuántos puntos del visor tienen algo pintado. */
const litPixels = (page: Page) => viewer(page).locator('canvas').evaluate((c: HTMLCanvasElement) => {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  let lit = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) > 80) lit++;
  return lit;
});

async function addVideo(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Visualizador', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
}

test('un canal de vídeo: sus notas son acciones en el piano roll y el visor las pinta al tocar', async ({ page }) => {
  await addVideo(page);

  // No tiene sample, pero no está vacío: su nombre se lee como los demás.
  await expect(row(page)).not.toHaveClass(/empty/);

  // Los pasos del rack son la primera acción, la onda.
  for (const step of [0, 3, 6, 9]) await row(page).locator('.step').nth(step).click();
  await row(page).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Piano roll' }).click();
  const roll = page.getByRole('dialog', { name: 'Piano roll' });
  await expect(roll.locator('.note')).toHaveCount(4);
  await expect(roll.locator('.note').first()).toHaveText('Onda');
  await expect(roll.locator('.piano-key.action')).toHaveCount(10);
  await expect(roll.locator('.piano-key[data-note="64"]')).toHaveText('Título');
  await roll.getByRole('button', { name: 'Cerrar' }).click();

  // Su ventana: los ajustes, qué hace cada nota y el botón del visor.
  const win = page.getByRole('dialog', { name: 'Visualizador' });
  await expect(win.getByRole('slider', { name: 'Estela' })).toBeVisible();
  await expect(win.locator('.visual-actions li')).toHaveCount(10);
  await expect(win.locator('.visual-actions li').first()).toContainText('Onda');
  await win.getByRole('button', { name: 'Ver el vídeo' }).click();
  await expect(viewer(page)).toBeVisible();
  await expect(viewer(page).locator('.video-empty')).toBeHidden();

  // Parada, la onda es plana; tocando, se mueve con lo que suena.
  expect(await litRows(page)).toBeLessThan(8);
  for (const step of [0, 2, 4, 6, 8, 10, 12, 14]) await page.locator('.channel').nth(0).locator('.step').nth(step).dispatchEvent('click');
  await page.locator('#play').click();
  await expect.poll(() => litRows(page), { timeout: 5000 }).toBeGreaterThan(20);
  await page.locator('#play').click();
});

test('el visor sin canales de vídeo lo dice, y silenciado no pinta', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Visualizador', exact: true }).click();
  await row(page).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ver el vídeo' }).click();
  await expect(viewer(page).locator('.video-empty')).toBeHidden();
  await row(page).locator('.led').click();
  await expect(viewer(page).locator('.video-empty')).toBeVisible();
  await expect(viewer(page).locator('.video-empty')).toHaveText('Añade un canal de vídeo para ver algo aquí.');
});

test('los rótulos enseñan la información del proyecto mientras dura su nota', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.getByRole('button', { name: 'Información del proyecto…' }).click();
  const info = page.getByRole('dialog', { name: 'Información del proyecto' });
  await info.getByLabel('Título').fill('Mi tema');
  await info.getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('button', { name: 'Navegador' }).click();
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Rótulos', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  // Sin notas, nada.
  await row(page).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ver el vídeo' }).click();
  await expect(viewer(page).locator('.video-empty')).toBeHidden();
  await page.locator('#play').click();
  await page.waitForTimeout(400);
  expect(await litRows(page)).toBe(0);
  await page.locator('#play').click();
  // Cada paso del rack es el título.
  for (let step = 0; step < 16; step++) await row(page).locator('.step').nth(step).dispatchEvent('click');
  await page.locator('#play').click();
  await expect.poll(() => litRows(page), { timeout: 5000 }).toBeGreaterThan(10);
  await page.locator('#play').click();
});

test('el bailarín se ve en el visor aunque esté parado, y sus notas son sitios y pasos de baile', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Bailarín', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await row(page).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Piano roll' }).click();
  const roll = page.getByRole('dialog', { name: 'Piano roll' });
  await expect(roll.locator('.piano-key.action')).toHaveCount(19);
  await expect(roll.locator('.piano-key[data-note="61"]')).toHaveText('A la izquierda');
  await expect(roll.locator('.piano-key[data-note="66"]')).toHaveText('Brazos arriba');
  await roll.getByRole('button', { name: 'Cerrar' }).click();
  await row(page).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ver el vídeo' }).click();
  await expect.poll(() => litRows(page)).toBeGreaterThan(100);
  // Con otro personaje: la flamenca, con su falda, ocupa mucho más.
  const mannequin = await litPixels(page);
  const look = page.getByRole('dialog', { name: 'Bailarín', exact: true });
  await look.locator('.window-title').click({ position: { x: 600, y: 10 } });
  await look.getByRole('button', { name: 'Personaje', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Flamenca', exact: true }).click();
  await expect.poll(() => litPixels(page)).toBeGreaterThan(mannequin * 1.3);
});

for (const native of [true, false]) {
  test(`el visor a pantalla completa${native ? '' : ', donde el navegador no la tiene'}: ocupa todo, toca y para, y vuelve a su sitio`, async ({ page }) => {
    // En un iPhone solo la tienen los vídeos.
    if (!native) await page.addInitScript(() => { Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }); });
    await addVideo(page);
    await page.getByRole('dialog', { name: 'Visualizador' }).getByRole('button', { name: 'Ver el vídeo' }).click();
    const view = viewer(page).locator('.video-view');
    const before = await view.boundingBox();
    const button = (name: string) => view.getByRole('button', { name, exact: true });
    await expect(button('Reproducir')).toBeHidden();
    await button('Pantalla completa').click();
    await expect(button('Pantalla completa')).toHaveAttribute('aria-pressed', 'true');
    // En Firefox mide lo que la pantalla, y no lo que la página de la prueba.
    await expect.poll(() => view.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width - innerWidth, height - innerHeight];
    })).toEqual([0, 0, 0, 0]);
    // Nada de la página queda encima.
    expect(await page.evaluate(() => [[5, 5], [innerWidth / 2, 60], [innerWidth - 5, 5]].map(([x, y]) => document.elementFromPoint(x, y)?.closest('.video-view') !== null))).toEqual([true, true, true]);
    await button('Reproducir').click();
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
    // Los botones se van solos y vuelven al mover el ratón.
    const bar = view.locator('.video-bar');
    await page.mouse.move(300, 300);
    await expect(bar).toHaveCSS('opacity', '0');
    await page.mouse.move(320, 300);
    await expect(bar).toHaveCSS('opacity', '1');
    await button('Reproducir').click();
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
    // Con doble clic, como cualquier vídeo.
    await view.locator('canvas').dblclick({ position: { x: 300, y: 300 } });
    await expect(button('Pantalla completa')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => view.boundingBox()).toEqual(before);
  });
}

test.describe('con el dedo', () => {
  test.use({ hasTouch: true });
  test('a pantalla completa, con los botones escondidos, el primer toque solo los trae', async ({ page }) => {
    await addVideo(page);
    await page.getByRole('dialog', { name: 'Visualizador' }).getByRole('button', { name: 'Ver el vídeo' }).click();
    const view = viewer(page).locator('.video-view');
    const full = view.getByRole('button', { name: 'Pantalla completa' });
    await full.tap();
    await expect(full).toHaveAttribute('aria-pressed', 'true');
    const { x, y } = (await full.boundingBox())!;
    await expect(view).toHaveClass(/idle/);
    await page.touchscreen.tap(x + 10, y + 10);
    await expect(view).not.toHaveClass(/idle/);
    await expect(full).toHaveAttribute('aria-pressed', 'true');
    await page.touchscreen.tap(x + 10, y + 10);
    await expect(full).toHaveAttribute('aria-pressed', 'false');
  });
});
