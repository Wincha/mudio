import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { MOD } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await expect(page.locator('.channel')).toHaveCount(4);
});

const area = async (page: Page) => (await page.locator('#workspace').boundingBox())!;

/** Arrastra por el título hasta dejar la esquina superior izquierda en ese punto. */
async function moveTo(page: Page, el: Locator, x: number, y: number) {
  const box = (await el.boundingBox())!;
  await page.mouse.move(box.x + 120, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 12, { steps: 4 });
  await page.mouse.up();
  return (await el.boundingBox())!;
}

for (const which of ['rack', 'ventana']) {
  test(`se mueve y se pega a las esquinas del espacio de trabajo: ${which}`, async ({ page }) => {
    const a = await area(page);
    let el = page.locator('.rack');
    if (which === 'ventana') {
      await page.locator('.channel .name').first().click();
      el = page.locator('.window');
    }
    const free = await moveTo(page, el, a.x + 100, a.y + 60);
    expect([free.x, free.y]).toEqual([a.x + 100, a.y + 60]);
    const topLeft = await moveTo(page, el, a.x + 7, a.y + 8);
    expect([topLeft.x, topLeft.y]).toEqual([a.x, a.y]);
    const bottomRight = await moveTo(page, el, a.x + a.width - free.width - 6, a.y + a.height - free.height + 7);
    expect(bottomRight.x + bottomRight.width).toBeCloseTo(a.x + a.width, 0);
    expect(bottomRight.y + bottomRight.height).toBeCloseTo(a.y + a.height, 0);
  });
}

test('el rack no se pierde: ni por encima de la consola ni al encoger el navegador', async ({ page }) => {
  const a = await area(page);
  const rack = page.locator('.rack');
  expect((await moveTo(page, rack, a.x + 100, 0)).y).toBe(a.y);
  await moveTo(page, rack, a.x + 700, a.y + 300);
  await page.setViewportSize({ width: 970, height: 300 });
  await expect.poll(async () => {
    const b = (await rack.boundingBox())!;
    return b.x <= 970 - 80 && b.y <= 300 - 20;
  }).toBe(true);
});

test('las ventanas se abren centradas y enteras a la vista, sin taparse el título', async ({ page }) => {
  const view = page.viewportSize()!;
  const { y: top } = await area(page);
  const seen: { x: number; y: number }[] = [];
  for (const id of ['#open-roll', '#settings', '#open-playlist', '#open-jam']) {
    await page.locator(id).first().click({ force: true });
    const box = (await page.locator('.window').last().boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(top);
    expect(box.y + box.height).toBeLessThanOrEqual(view.height + 2 * 28);
    expect(Math.abs(box.x + box.width / 2 - view.width / 2)).toBeLessThanOrEqual(2 * 28 + 1);
    expect(seen.some((s) => Math.abs(s.x - box.x) < 28 && Math.abs(s.y - box.y) < 28)).toBe(false);
    seen.push(box);
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(2 * 28);
});

test('al pulsar el rack pasa delante de una ventana que lo tapaba', async ({ page }) => {
  await page.locator('.channel .name').first().click();
  const a = await area(page);
  await moveTo(page, page.locator('.window'), a.x + 300, a.y + 60);
  const top = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)!.closest('.rack, .window')!.classList[0], { x: a.x + 400, y: a.y + 120 });
  expect(await top()).toBe('window');
  const rack = (await page.locator('.rack').boundingBox())!;
  await page.mouse.click(rack.x + 120, rack.y + 12);
  expect(await top()).toBe('rack');
});

test('el piloto del canal se enciende con cada sonido, del teclado o de los pasos', async ({ page }) => {
  await page.evaluate(() => {
    const flashes = [0, 0, 0, 0];
    Object.assign(window, { flashes });
    document.querySelectorAll<HTMLElement>('.pilot').forEach((light, i) =>
      new MutationObserver(() => { if (light.style.opacity === '0.99') flashes[i]++; }).observe(light, { attributeFilter: ['style'] }));
  });
  const flashes = () => page.evaluate(() => (window as unknown as { flashes: number[] }).flashes);
  await page.keyboard.press('z');
  expect(await flashes()).toEqual([1, 0, 0, 0]);

  const row = (i: number) => page.locator('.channel').nth(i);
  await row(1).locator('.step').nth(0).click();
  await row(1).locator('.step').nth(1).click();
  // Silenciado: sus pasos no suenan y no encienden nada.
  await row(2).locator('.step').nth(0).click();
  await row(2).locator('.led').click();
  await page.locator('#play').click();
  await expect.poll(flashes, { intervals: [50] }).toEqual([1, 2, 0, 0]);
});

test('la ayuda que no cabe se desplaza sola hasta el final, aunque el ratón se siga moviendo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.getByRole('button', { name: 'Piano roll' }).click();
  const box = (await page.locator('.roll .timeline').boundingBox())!;
  // Cuánto texto queda por la derecha sin verse.
  const hidden = () => page.locator('#hint').evaluate((el) =>
    el.firstElementChild!.getBoundingClientRect().right - el.getBoundingClientRect().right);
  await page.mouse.move(box.x + 200, box.y + 100);
  await expect.poll(hidden).toBeGreaterThan(10);
  let y = 100;
  // A la velocidad de leerlo, son unos diez segundos.
  test.slow();
  await expect.poll(async () => {
    y = y === 100 ? 140 : 100;
    await page.mouse.move(box.x + 200, box.y + y);
    return hidden();
  }, { timeout: 40_000, intervals: [300] }).toBeLessThan(0);
  // Un texto que cabe se queda quieto y entero.
  await page.locator('#undo').hover();
  await expect(page.locator('#hint')).toHaveText(`Deshacer (${MOD}+Z)`);
  expect(await hidden()).toBeLessThan(0);
});

test('la consola lleva la versión y la firma a la izquierda de la tuerca, y cabe entera', async ({ page }) => {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  await expect(page.locator('.author')).toHaveText(`v${version} by Dj'Wincha`);
  const author = (await page.locator('.author').boundingBox())!;
  const gear = (await page.locator('#settings').boundingBox())!;
  expect(author.x + author.width).toBeLessThanOrEqual(gear.x);
  expect(gear.x - author.x - author.width).toBeLessThan(10);
  expect(gear.x + gear.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('la consola cabe entera en cualquier ancho, a los dos lados de cada corte', async ({ page }) => {
  const widths = [960, 1079, 1080, 1265, 1266, 1280, 1366, 1399, 1400, 1409, 1410, 1439, 1440, 1449, 1450, 1519, 1520, 1560, 1599,
    1600, 1601, 1680, 1719, 1720, 1920];
  const over: string[] = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 700 });
    const gear = (await page.locator('#settings').boundingBox())!;
    // Con su margen: si no, la página se desplazaría de lado unos píxeles.
    const end = Math.max(gear.x + gear.width, await page.evaluate(() => document.documentElement.scrollWidth));
    if (end > width) over.push(`${width}: ${Math.round(end)}`);
  }
  expect(over).toEqual([]);
});

test('el fondo y la consola llegan hasta donde llegue la página', async ({ page }) => {
  // Solo si se ha elegido que crezca.
  await page.evaluate(() => document.documentElement.toggleAttribute('data-overflow', true));
  await page.setViewportSize({ width: 1000, height: 500 });
  await page.locator('#open-roll').click();
  const title = (await page.locator('.window-title').boundingBox())!;
  await page.mouse.move(title.x + 200, title.y + 10);
  await page.mouse.down();
  await page.mouse.move(title.x + 500, 480, { steps: 4 });
  await page.mouse.up();
  const [background, bar] = await page.evaluate(() => ['--background', '--bar'].map((n) => document.documentElement.style.getPropertyValue(n)));
  /** El color de ese punto de la pantalla. */
  const color = async (x: number, y: number) => {
    const png = (await page.screenshot({ clip: { x, y, width: 2, height: 2 } })).toString('base64');
    return page.evaluate(async (src) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
      const g = new OffscreenCanvas(2, 2).getContext('2d')!;
      g.drawImage(image, 0, 0);
      return '#' + [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('');
    }, png);
  };
  await page.evaluate(() => scrollTo(1e4, 0));
  expect(await color(995, 200)).toBe(background);
  const right = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth - scrollX);
  expect(right).toBeLessThan(2);
  expect(await color(997, 4)).toBe(bar);
  await page.evaluate(() => scrollTo(0, 1e4));
  expect(await color(5, 495)).toBe(background);
});
