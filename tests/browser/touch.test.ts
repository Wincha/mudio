import { expect, test, type Locator, type Page } from '@playwright/test';
import { snapToBeats } from './stored.ts';

test.use({ hasTouch: true });
test.skip(({ browserName }) => browserName !== 'chromium', 'solo Chromium deja simular un dedo que se queda quieto');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

/** Un dedo que se apoya en `x`, `y`, pasa por `path`, espera y se levanta. */
async function finger(page: Page, x: number, y: number, hold: number, path: [number, number][] = []) {
  const cdp = await page.context().newCDPSession(page);
  // Cada toque con su hora, a 16 ms del anterior como un dedo de verdad: con la máquina cargada, los mensajes llegan más espaciados.
  let time = Date.now() / 1000;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[], after = 0.016) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points, timestamp: (time += after) });
  await touch('touchStart', [{ x, y }], 0);
  for (const [dx, dy] of path) await touch('touchMove', [{ x: x + dx, y: y + dy }]);
  await page.waitForTimeout(hold);
  await touch('touchEnd', [], Math.max(0.016, hold / 1000));
}

/** Centro de la celda que está a esa distancia de la esquina visible de la rejilla. */
async function cell(lanes: Locator, x: number, y: number) {
  const box = (await lanes.locator('xpath=..').boundingBox())!;
  return [box.x + x, box.y + y] as const;
}

test('en el rack entran todos los toques seguidos', async ({ page }) => {
  const steps = page.locator('.channel').first().locator('.step');
  for (const i of [0, 4, 8, 12]) await steps.nth(i).tap();
  const on = () => steps.evaluateAll((all) => all.flatMap((b, i) => (b.getAttribute('aria-pressed') === 'true' ? [i] : [])));
  expect(await on()).toEqual([0, 4, 8, 12]);
  for (const i of [4, 8]) await steps.nth(i).tap();
  expect(await on()).toEqual([0, 12]);
});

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

/** Dos dedos que pasan de unas posiciones a otras. */
async function pinch(page: Page, from: [number, number][], to: [number, number][]) {
  const cdp = await page.context().newCDPSession(page);
  const points = (k: number) => from.map(([x, y], i) => ({ x: x + (to[i][0] - x) * k, y: y + (to[i][1] - y) * k, id: i }));
  // El primer dedo llega siempre un poco antes.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0).slice(0, 1) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
  for (const k of [0.25, 0.5, 0.75, 1]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(k) });
    await page.waitForTimeout(20);
  }
  await page.waitForTimeout(50);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

for (const { name, button, root, item, px } of [
  { name: 'piano roll', button: '#open-roll', root: '.roll', item: '.note', px: 16 },
  { name: 'playlist', button: '#open-playlist', root: '.playlist', item: '.clip', px: 4 },
]) {
  test.describe(name, () => {
    const items = (page: Page) => page.locator(`${root} ${item}`);
    const data = (page: Page, key: string) => items(page).evaluateAll((all, k) => all.map((e) => Number((e as HTMLElement).dataset[k])), key);
    const bar = (page: Page) => page.locator(`${root} .item-bar`);
    const zoom = (page: Page) => page.locator(`${root} .timeline`).evaluate((e) => Number(e.style.getPropertyValue('--px')));

    test.beforeEach(async ({ page }) => {
      await page.locator(button).click();
      if (name === 'playlist') await snapToBeats(page);
    });

    test('el tirador y la barra cambian la duración', async ({ page }) => {
      const [x, y] = await cell(page.locator(`${root} .lanes`), 250, 110);
      const grip = page.locator(`${root} .grip`);
      await expect(grip).toBeHidden();
      await finger(page, x, y, 30);
      await expect(items(page)).toHaveCount(1);
      await expect(bar(page)).toBeVisible();
      const [length] = await data(page, 'length');
      const box = (await grip.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(36);
      await finger(page, box.x + box.width / 2, box.y + box.height / 2, 30, [[15, 0], [8 * px, 0]]);
      await expect.poll(() => data(page, 'length')).toEqual([length + 8]);
      await bar(page).getByRole('button', { name: 'Acortar' }).tap();
      await expect.poll(async () => (await data(page, 'length'))[0]).toBeLessThan(length + 8);
      await bar(page).getByRole('button', { name: 'Alargar' }).tap();
      await expect.poll(() => data(page, 'length')).toEqual([length + 8]);
      await bar(page).getByRole('button', { name: '2', exact: true }).tap();
      await expect.poll(() => data(page, 'length')).toEqual([root === '.roll' ? 2 : 32]);
      await bar(page).getByRole('button', { name: 'Duplicar' }).tap();
      await expect(items(page)).toHaveCount(2);
      const starts = await data(page, 'start');
      expect(starts[1] - starts[0]).toBe(root === '.roll' ? 2 : 32);
      await bar(page).getByRole('button', { name: 'Eliminar' }).tap();
      await expect(items(page)).toHaveCount(1);
      await expect(bar(page)).toBeHidden();
    });

    test('un toque en el tirador es un toque en lo que tapa: ahí va el siguiente', async ({ page }) => {
      const [x, y] = await cell(page.locator(`${root} .lanes`), 250, 110);
      await finger(page, x, y, 30);
      await expect(items(page)).toHaveCount(1);
      const [[start], [length]] = [await data(page, 'start'), await data(page, 'length')];
      for (const n of [1, 2]) {
        const box = (await page.locator(`${root} .grip`).boundingBox())!;
        // Un dedo nunca está quieto del todo.
        await finger(page, box.x + 8, box.y + box.height / 2, 30, [[2, 1]]);
        await expect(items(page)).toHaveCount(n + 1);
      }
      expect(await data(page, 'start')).toEqual([start, start + length, start + 2 * length]);
      expect(await data(page, 'length')).toEqual([length, length, length]);
    });

    test('con dos dedos se amplía y se desplaza, sin crear ni mover nada', async ({ page }) => {
      const [x, y] = await cell(page.locator(`${root} .lanes`), 300, 60);
      await pinch(page, [[x - 40, y], [x + 40, y]], [[x - 80, y], [x + 80, y]]);
      expect(await zoom(page)).toBeCloseTo(px * 2, 0);
      const scroll = () => page.locator(`${root} .timeline`).evaluate((e) => [e.scrollLeft, e.scrollTop]);
      const [left, top] = await scroll();
      await pinch(page, [[x - 40, y + 60], [x + 40, y + 60]], [[x - 100, y], [x - 20, y]]);
      const [right, down] = await scroll();
      expect(Math.abs(right - left - 60)).toBeLessThan(3);
      expect(Math.abs(down - top - 60)).toBeLessThan(3);
      await expect(items(page)).toHaveCount(0);
      // Con un dedo se sigue dibujando.
      await finger(page, x, y, 30);
      await expect(items(page)).toHaveCount(1);
    });

    const scrolled = (page: Page) => page.locator(`${root} .timeline`).evaluate((e) => [e.scrollLeft, e.scrollTop]);

    test('con un dedo se desplaza, sin crear ni mover nada', async ({ page }) => {
      const [x, y] = await cell(page.locator(`${root} .lanes`), 300, 110);
      const before = await scrolled(page);
      await finger(page, x, y, 120, [[-20, -10], [-60, -30], [-90, -50], [-90, -50]]);
      await expect(items(page)).toHaveCount(0);
      const after = await scrolled(page);
      expect(after[0] - before[0]).toBeGreaterThan(60);
      expect(after[1] - before[1]).toBeGreaterThan(30);

      // Lo que no está elegido tampoco se mueve: la primera de dos.
      await finger(page, x - 120, y, 30);
      await expect(items(page)).toHaveCount(1);
      await finger(page, x, y, 30);
      await expect(items(page)).toHaveCount(2);
      const starts = await data(page, 'start');
      await finger(page, x - 116, y, 120, [[40, 0], [80, 0], [80, 0]]);
      expect(await data(page, 'start')).toEqual(starts);
      expect((await scrolled(page))[0]).toBeLessThan(after[0] - 50);
    });

    test('al soltar de golpe sigue un poco, y el toque que lo para no crea nada', async ({ page }) => {
      const [x, y] = await cell(page.locator(`${root} .lanes`), 300, 60);
      const [before] = await scrolled(page);
      await finger(page, x, y, 0, [[-30, 0], [-60, 0], [-90, 0], [-120, 0]]);
      // Más de lo que movió el dedo, aunque la inercia ya haya acabado al mirar.
      await expect.poll(async () => (await scrolled(page))[0]).toBeGreaterThan(before + 125);
      await finger(page, x, y, 20);
      const [stopped] = await scrolled(page);
      await page.waitForTimeout(150);
      expect((await scrolled(page))[0]).toBe(stopped);
      await expect(items(page)).toHaveCount(0);
    });

    test('las barras de desplazamiento se cogen con el dedo', async ({ page }) => {
      const across = (await page.locator(`${root} .scroll-x`).boundingBox())!;
      const down = (await page.locator(`${root} .scroll-y`).boundingBox())!;
      expect(across.height).toBeGreaterThanOrEqual(22);
      expect(down.width).toBeGreaterThanOrEqual(22);
      const before = await scrolled(page);
      const thumb = (await page.locator(`${root} .scroll-x i`).boundingBox())!;
      expect(thumb.width).toBeGreaterThanOrEqual(40);
      await finger(page, thumb.x + 20, across.y + across.height / 2, 30, [[30, 0], [60, 0]]);
      const right = await scrolled(page);
      expect(right[0]).toBeGreaterThan(before[0] + 60);
      expect(right[1]).toBe(before[1]);
      // El mando va con el dedo.
      expect(Math.abs((await page.locator(`${root} .scroll-x i`).boundingBox())!.x - thumb.x - 60)).toBeLessThan(3);
      // Tocar en la barra lleva ahí.
      await finger(page, down.x + down.width / 2, down.y + down.height - 4, 30);
      const end = await page.locator(`${root} .timeline`).evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop);
      expect(end).toBeLessThan(2);
      await expect(items(page)).toHaveCount(0);
    });

    test('los botones de zoom y el de elegir varias sirven también con el ratón', async ({ page }) => {
      await page.locator(root).getByRole('button', { name: 'Ampliar' }).click();
      expect(await zoom(page)).toBe(px * 2);
      await page.locator(root).getByRole('button', { name: 'Reducir' }).click();
      expect(await zoom(page)).toBe(px);
      const [x, y] = await cell(page.locator(`${root} .lanes`), 200, 60);
      for (const i of [0, 1, 2]) await page.mouse.click(x + i * 100, y);
      await expect(items(page)).toHaveCount(3);
      await expect(page.locator(`${root} .grip`)).toBeHidden();
      await page.locator(root).getByRole('button', { name: 'Elegir varias' }).click();
      const chosen = page.locator(`${root} ${item}.chosen`);
      const before = await chosen.count();
      await page.mouse.click(x + 5, y);
      await page.mouse.click(x + 205, y);
      await expect(chosen).toHaveCount(before + 2);
      await page.mouse.click(x + 205, y);
      await expect(chosen).toHaveCount(before + 1);
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Control+c');
      await page.keyboard.press('Control+v');
      await expect(items(page)).toHaveCount(6);
      await page.keyboard.press('Delete');
      await expect(items(page)).toHaveCount(3);
    });
  });
}

test('en el teléfono, el playlist pasa a lo siguiente en cuanto el cabezal llega a la barra de desplazamiento', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.locator('#tab-browser').click();
  await page.locator('.browser .entry', { hasText: 'Canciones de fábrica' }).click();
  await page.locator('.browser-file .entry', { has: page.locator('.entry-genre') }).first().click();
  const list = page.locator('.playlist');
  await expect(list).toBeVisible();
  await list.getByRole('button', { name: 'Ampliar' }).click();
  await list.getByRole('button', { name: 'Ampliar' }).click();
  await page.locator('#play').click();
  /** Hasta dónde llega el cabezal, contado desde la barra, fotograma a fotograma: nunca se mete debajo. */
  const { under, turns } = await list.locator('.timeline').evaluate((scroll) => new Promise<{ under: number; turns: number }>((done) => {
    const [head, bar] = ['.playhead', '.scroll-y'].map((s) => scroll.querySelector(s)!);
    let [under, turns, left] = [-Infinity, 0, scroll.scrollLeft];
    const until = performance.now() + 9000;
    const look = () => {
      under = Math.max(under, head.getBoundingClientRect().left - bar.getBoundingClientRect().left);
      if (scroll.scrollLeft > left) turns++;
      left = scroll.scrollLeft;
      if (turns === 2 || performance.now() > until) done({ under, turns });
      else requestAnimationFrame(look);
    };
    look();
  }));
  await page.locator('#play').click();
  expect(turns).toBe(2);
  expect(under).toBeLessThanOrEqual(0);
});
