import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await expect(page.locator('.channel')).toHaveCount(4);
});

const step = (page: Page, i: number, label: number) =>
  page.locator('.channel').nth(i).getByRole('button', { name: `Paso ${label}`, exact: true });
const bar = (page: Page) => page.getByRole('scrollbar', { name: 'Pasos a la vista' });

test('la barra de abajo enseña más pasos, y los de antes se conservan', async ({ page }) => {
  await step(page, 0, 1).click();
  const width = (await page.locator('.rack').boundingBox())!.width;
  await page.getByRole('button', { name: 'Pasos siguientes' }).click();
  await expect(step(page, 0, 5)).toBeVisible();
  await expect(step(page, 0, 1)).toHaveCount(0);
  await expect(page.locator('.channel').first().locator('.step')).toHaveCount(16);
  await step(page, 0, 20).click();
  await expect(step(page, 0, 20)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Pasos anteriores' }).click();
  await expect(step(page, 0, 1)).toHaveAttribute('aria-pressed', 'true');
  expect((await page.locator('.rack').boundingBox())!.width).toBe(width);

  const box = (await bar(page).boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 50, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(step(page, 3, 512)).toBeVisible();
  await bar(page).click({ button: 'right' });
  await expect(step(page, 3, 1)).toBeVisible();
});

test('la barra se aclara al pasar el ratón', async ({ page }) => {
  const color = () => bar(page).locator('.thumb').evaluate((e) => getComputedStyle(e).backgroundColor);
  const before = await color();
  await bar(page).hover();
  await expect.poll(color).not.toBe(before);
});

test('un paso en el segundo compás alarga el patrón de todos los canales', async ({ page }) => {
  // Lo que se envía al hilo de audio: cuántos pasos da cada canal antes de repetir.
  await page.evaluate(() => {
    const lengths: number[] = [];
    Object.assign(window, { lengths });
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, m: { type: string; sequence: { length: number } }, o?: StructuredSerializeOptions | Transferable[]) {
      if (m.type === 'steps') lengths.push(m.sequence.length);
      post.call(this, m, o as StructuredSerializeOptions);
    };
  });
  const sent = () => page.evaluate(() => (window as unknown as { lengths: number[] }).lengths.splice(0));
  await step(page, 1, 1).click();
  expect(await sent()).toEqual([16]);
  await page.getByRole('button', { name: 'Pasos siguientes' }).click();
  await step(page, 0, 17).click();
  expect((await sent()).filter((n) => n === 32)).toHaveLength(4);
  // Rellenar usa la duración del patrón, no los 512 pasos.
  await page.locator('.channel .name').nth(2).click({ button: 'right' });
  await page.getByText('Rellenar cada 4 pasos').click();
  expect(await sent()).toEqual([32]);
  await expect(step(page, 2, 17)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.channel .name').nth(2).click({ button: 'right' });
  await page.getByText('Cortar pasos').click();
  await sent();
  await step(page, 0, 17).click();
  expect((await sent()).filter((n) => n === 16)).toHaveLength(4);
});

const outside = (page: Page) => page.locator('.channel').first().locator('.step.outside');

async function choose(page: Page, item: string) {
  await page.locator('#pattern').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duración…' }).click();
  await expect(page.getByRole('menu', { name: 'Duración de Patrón 1' })).toBeVisible();
  await page.getByRole('menuitemcheckbox', { name: item, exact: true }).click();
}

test('la duración de un patrón se fija a mano, se nota en el rack y en el reloj, se deshace y se guarda', async ({ page }) => {
  const clock = page.locator('#console').getByRole('button', { name: 'Tiempo de la canción' });
  // Lo que queda: un patrón de 16 pasos a 130 dura 1,84 s.
  await clock.click();
  await expect(clock).toHaveText('−0:01:84');
  await expect(outside(page)).toHaveCount(0);

  await choose(page, '3 tiempos');
  await expect(outside(page)).toHaveCount(4);
  await expect(clock).toHaveText('−0:01:38');
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+z');
  await expect(outside(page)).toHaveCount(0);
  await expect(clock).toHaveText('−0:01:84');
  await page.keyboard.press('Control+y');
  await expect(outside(page)).toHaveCount(4);

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(outside(page)).toHaveCount(4);
  await page.locator('#pattern').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duración…' }).click();
  await expect(page.getByRole('menuitemcheckbox', { checked: true })).toHaveText('3 tiempos');
  await page.getByRole('menuitemcheckbox', { name: 'Automática', exact: true }).click();
  await expect(outside(page)).toHaveCount(0);
});
