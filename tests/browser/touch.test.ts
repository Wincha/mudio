import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ hasTouch: true });
test.skip(({ browserName }) => browserName !== 'chromium', 'solo Chromium deja simular un dedo que se queda quieto');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

/** Un dedo que se apoya en `x`, `y`, pasa por `path`, espera y se levanta. */
async function finger(page: Page, x: number, y: number, hold: number, path: [number, number][] = []) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x, y }]);
  for (const [dx, dy] of path) await touch('touchMove', [{ x: x + dx, y: y + dy }]);
  await page.waitForTimeout(hold);
  await touch('touchEnd', []);
}

/** Centro de la celda que está a esa distancia de la esquina visible de la rejilla. */
async function cell(lanes: Locator, x: number, y: number) {
  const box = (await lanes.locator('xpath=..').boundingBox())!;
  return [box.x + x, box.y + y] as const;
}

test('en el piano roll, mantener el dedo sobre una nota la borra; un toque o arrastrarla, no', async ({ page }) => {
  await page.locator('#open-roll').click();
  const lanes = page.locator('.roll .lanes');
  const notes = page.locator('.roll .note');
  const [x, y] = await cell(lanes, 250, 120);
  // Crear una nota dejando el dedo apoyado no la borra.
  await finger(page, x, y, 800);
  await expect(notes).toHaveCount(1);
  await finger(page, x + 4, y, 50);
  await expect(notes).toHaveCount(1);
  const start = Number(await notes.getAttribute('data-start'));
  await finger(page, x + 4, y, 800, [[20, 0], [64, 0]]);
  await expect(notes).toHaveCount(1);
  await expect(notes).toHaveAttribute('data-start', String(start + 4));
  // Un dedo nunca está quieto del todo.
  await finger(page, x + 70, y, 800, [[2, 1], [1, 2]]);
  await expect(notes).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(notes).toHaveCount(1);
});

test('en el playlist, mantener el dedo sobre un clip lo borra', async ({ page }) => {
  await page.locator('#open-playlist').click();
  const [x, y] = await cell(page.locator('.playlist .lanes'), 130, 70);
  const clips = page.locator('.clip');
  await finger(page, x, y, 800);
  await expect(clips).toHaveCount(1);
  await finger(page, x, y, 800);
  await expect(clips).toHaveCount(0);
});
