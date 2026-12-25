import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });
const window = (page: Page) => page.getByRole('dialog', { name: 'Kick · Volumen' });

async function addCurve(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const volume = page.locator('.channel').first().getByRole('slider', { name: 'Volumen' });
  await volume.press('ArrowUp');
  await page.locator('#record').click();
  await page.getByRole('button', { name: 'Ver los eventos grabados' }).click();
  await page.getByRole('button', { name: 'Clip de automatización de «Kick · Volumen»' }).click();
  await expect(window(page)).toBeVisible();
  return volume;
}

test('un clip de automatización se crea desde un mando, se dibuja y lo mueve en la canción', async ({ page }) => {
  const volume = await addCurve(page);
  const clip = playlist(page).locator('.clip');
  await expect(clip).toContainText('Kick · Volumen');
  await expect(clip).toHaveAttribute('data-length', '64');
  const flat = await clip.locator('path').getAttribute('d');

  // El último punto, abajo del todo; y uno nuevo en medio.
  const svg = window(page).locator('.lfo-editor');
  const box = (await svg.boundingBox())!;
  const points = svg.locator('.lfo-point:not([hidden])');
  await expect(points).toHaveCount(2);
  const last = (await points.nth(1).boundingBox())!;
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width / 2, box.y + box.height - 9, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => clip.locator('path').getAttribute('d')).not.toBe(flat);
  await page.mouse.click(box.x + box.width / 2, box.y + 9);
  await expect(points).toHaveCount(3);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  // Sonando, el mando sube con la curva.
  const before = Number(await volume.getAttribute('aria-valuenow'));
  await page.locator('#mode-song').click();
  await page.locator('#play').click();
  await expect.poll(async () => Number(await volume.getAttribute('aria-valuenow'))).toBeGreaterThan(before + 2);
  await page.locator('#stop').click();
  await expect.poll(async () => Number(await volume.getAttribute('aria-valuenow'))).toBe(before);

  // Vuelve al recargar, y desde el playlist se abre otra vez.
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Playlist' }).click();
  await playlist(page).locator('.pick', { hasText: 'Kick · Volumen' }).click();
  await playlist(page).getByRole('button', { name: 'Dibujar la curva…' }).click();
  await expect(window(page).locator('.lfo-point:not([hidden])')).toHaveCount(3);
});

test('con el playlist abierto, el botón hace el clip del último mando tocado', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Playlist' }).click();
  await expect(playlist(page).getByRole('button', { name: /^Clip de automatización/ })).toHaveCount(0);
  await page.locator('.channel').first().getByRole('slider', { name: 'Volumen' }).press('ArrowUp');
  await playlist(page).getByRole('button', { name: 'Clip de automatización de «Kick · Volumen»' }).click();
  await expect(window(page)).toBeVisible();
  await expect(playlist(page).locator('.clip')).toHaveCount(1);
  // Con él elegido, el mismo botón lo abre.
  await expect(playlist(page).getByRole('button', { name: 'Dibujar la curva…' })).toBeVisible();
});

test('al quitar el canal se van su clip y su ventana, y la curva cabe en un móvil', async ({ page }) => {
  await addCurve(page);
  await page.locator('.channel .name').first().evaluate((el) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 120 })));
  await page.getByRole('menuitem', { name: 'Eliminar' }).click();
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(3);
  await expect(window(page)).toHaveCount(0);
  await expect(playlist(page).locator('.clip')).toHaveCount(0);

  await page.keyboard.press('Control+z');
  await expect(playlist(page).locator('.clip')).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('#tab-playlist').click();
  await playlist(page).locator('.pick', { hasText: 'Kick · Volumen' }).click();
  await playlist(page).getByRole('button', { name: 'Dibujar la curva…' }).click();
  await expect(window(page)).toBeVisible();
  // Lo que se sale por la derecha, y de quién es.
  await expect.poll(() => page.evaluate(() => {
    const out = [...document.querySelectorAll('.curve *, .timeline-tools *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1);
    return out.map((e) => `${e.tagName} ${e.getAttribute('class')} ${Math.round(e.getBoundingClientRect().right)}`);
  })).toEqual([]);
});

test('la curva del tempo se lee en BPM, a la escala de lo que hay, y el valor de un punto se escribe', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('90');
  await page.locator('#bpm').press('Enter');
  await page.getByRole('button', { name: 'Playlist' }).click();
  await playlist(page).getByRole('button', { name: 'Clip de automatización de «Tempo»' }).click();
  const win = page.getByRole('dialog', { name: 'Tempo', exact: true });
  await expect(win.locator('.lfo-mark')).toHaveText(['110 BPM', '70 BPM']);
  const points = win.locator('.lfo-point:not([hidden])');
  const last = (await points.nth(1).boundingBox())!;
  await page.mouse.click(last.x + last.width / 2, last.y + last.height / 2);
  const value = win.locator('.curve-value');
  await expect(value).toHaveText('90 BPM');
  await value.click();
  await page.keyboard.type('110');
  await page.keyboard.press('Enter');
  await expect(value).toHaveText('110 BPM');
  await expect(win.locator('.lfo-mark')).toHaveText(['150 BPM', '70 BPM']);
  // Al recargar vuelve donde estaba.
  await saved(page);
  await page.reload();
  await expect(win.locator('.lfo-mark')).toHaveText(['150 BPM', '70 BPM']);
});
