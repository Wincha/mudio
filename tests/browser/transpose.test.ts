import { expect, test, type Page } from '@playwright/test';
import type { ProjectState } from '../../src/core/project-state.ts';
import { saved } from './stored.ts';

const notes = async (page: Page) => {
  await saved(page);
  const state = await page.evaluate(() => new Promise<string>((resolve, reject) => {
    const opening = indexedDB.open('web-studio');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const reading = db.transaction('session').objectStore('session').get('current');
      reading.onerror = () => reject(reading.error);
      reading.onsuccess = () => {
        db.close();
        resolve(reading.result.state);
      };
    };
  }));
  const { patterns, markers = [] } = JSON.parse(state) as ProjectState;
  return { all: patterns[0].notes, chords: markers.map((m) => m.name) };
};
async function open(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.getByRole('dialog', { name: '3 Osc' }).getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('.channel').nth(4).locator('.step').first().click();
  await page.locator('.channel').nth(0).locator('.step').first().click();
}

test('la canción sube sin la batería, se oye antes y queda en un solo paso', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Playlist' }).click();
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  const lanes = (await playlist.locator('.lanes').boundingBox())!;
  const ruler = (await playlist.locator('.ruler').boundingBox())!;
  const menu = () => page.mouse.click(lanes.x + 2, ruler.y + 8, { button: 'right' });
  await menu();
  await page.getByRole('menuitem', { name: 'Progresión de acordes…' }).click();
  await page.getByRole('menuitem', { name: /^Pop/ }).click();
  await page.getByRole('menuitem', { name: 'A', exact: true }).click();
  await expect.poll(async () => (await notes(page)).chords).toEqual(['A', 'E', 'F#m', 'D']);

  await menu();
  await page.getByRole('menuitem', { name: 'Transportar la canción…' }).click();
  const box = page.getByRole('dialog', { name: 'Transportar la canción' });
  await expect(box.getByRole('button', { name: /^Kick/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(box.getByRole('button', { name: /^3 Osc/ })).toHaveAttribute('aria-pressed', 'true');
  const up = box.getByRole('button', { name: 'Transportar +1' });
  await up.click();
  await up.click();
  await expect(box.locator('.practice-now strong')).toHaveText('+2 semitonos');
  await expect(box.getByRole('status')).toHaveText('A → B');
  await expect.poll(async () => { const { all, chords } = await notes(page); return [all[5][0][2], all[1][0][2], chords]; }).toEqual([62, 60, ['B', 'F#', 'G#m', 'E']]);

  // Cerrarla sin aceptar lo devuelve.
  await box.getByRole('button', { name: 'Cancelar' }).click();
  await expect.poll(async () => { const { all, chords } = await notes(page); return [all[5][0][2], chords[0]]; }).toEqual([60, 'A']);

  // Lo que se toca mientras tanto no se pierde, y aceptar deja un solo paso.
  await menu();
  await page.getByRole('menuitem', { name: 'Transportar la canción…' }).click();
  const down = box.getByRole('button', { name: 'Transportar −1' });
  await down.click();
  await expect.poll(async () => (await notes(page)).all[5][0][2]).toBe(59);
  await page.locator('.channel').nth(1).locator('.step').nth(4).evaluate((el) => (el as HTMLElement).click());
  await expect.poll(async () => (await notes(page)).all[2]?.length).toBe(1);
  await down.click();
  await expect.poll(async () => { const { all } = await notes(page); return [all[5][0][2], all[2].length]; }).toEqual([58, 1]);
  await box.getByRole('button', { name: 'Aceptar' }).click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => { const { all, chords } = await notes(page); return [all[5][0][2], chords[0]]; }).toEqual([60, 'A']);
});

test('la ventana cabe en un móvil', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#tab-roll').click();
  await page.getByRole('button', { name: 'Herramientas' }).click();
  await page.getByRole('menuitem', { name: 'Transportar la canción…' }).click();
  const box = page.getByRole('dialog', { name: 'Transportar la canción' });
  for (const name of ['Transportar +1', 'Cancelar', 'Aceptar']) {
    const button = box.getByRole('button', { name });
    await button.scrollIntoViewIfNeeded();
    const at = (await button.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(320);
    expect(at.height).toBeGreaterThanOrEqual(24);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.screenshot({ path: 'test-results/z-transpose.png' });
});
