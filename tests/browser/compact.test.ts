import { expect, test, type Page } from '@playwright/test';
import { openDialog, saved } from './stored.ts';

const PHONE = { width: 360, height: 640 };
const LANDSCAPE = { width: 740, height: 330 };

const start = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
};
const tab = (page: Page, name: string) => page.locator('#tabs').getByRole('button', { name });
/** Lo que se sale de la pantalla por los lados, en píxeles. */
const overflow = (page: Page) => page.evaluate(() =>
  Math.max(0, ...[...document.querySelectorAll<HTMLElement>('#console > *, #tabs > *, .fx-row *, .export *, .browser *, .channel > *, .step, .foot *, .window-header *, .box, .item-bar *, .timeline-tools *')]
    .filter((el) => el.checkVisibility() && !el.closest('.piano, .hint'))
    .map((el) => el.getBoundingClientRect())
    .map((b) => Math.max(b.right - innerWidth, -b.left))));

test.describe('teléfono', () => {
  test.use({ viewport: PHONE });
  test.beforeEach(async ({ page }) => start(page));

  test('todo cabe a lo ancho y la página no se desplaza', async ({ page }) => {
    for (const size of [PHONE, { width: 320, height: 568 }, LANDSCAPE, { width: 800, height: 1180 }]) {
      await page.setViewportSize(size);
      await expect.poll(() => overflow(page)).toBeLessThan(1);
      expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0]);
    }
  });

  test('lo que más se pulsa tiene sitio para el dedo, y el canal nuevo queda a la vista', async ({ page }) => {
    for (const id of ['#undo', '#redo', '#play', '#record', '#pattern-add']) {
      const { width, height } = (await page.locator(id).boundingBox())!;
      expect(width, id).toBeGreaterThanOrEqual(id === '#pattern-add' ? 32 : 36);
      expect(height, id).toBeGreaterThanOrEqual(34);
    }
    await page.locator('#add').click();
    await page.getByRole('menuitem', { name: 'Kick Synth', exact: true }).click();
    await tab(page, 'Rack').click();
    await expect(page.locator('.channel').nth(4).locator('.name')).toBeInViewport({ ratio: 1 });
  });

  test('«Notas» abre las del canal de la ventana que se ve', async ({ page }) => {
    await page.locator('.channel .name').nth(2).click();
    await saved(page);
    await page.reload();
    await expect(page.locator('.window')).toContainText('Hat');
    await tab(page, 'Notas').click();
    await expect(page.getByRole('dialog', { name: 'Piano roll' })).toContainText('Hat');
  });

  test('«atrás» cierra lo de delante, y sin nada abierto se va de la página', async ({ page }) => {
    await page.goto('about:blank');
    await start(page);
    await page.locator('.channel .name').nth(2).click();
    await expect(page.locator('.window')).toContainText('Hat');
    await page.locator('.window .preset-name').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('.window')).toHaveCount(1);
    await page.goBack();
    await expect(page.locator('.window')).toHaveCount(0);
    // Lo que se cierra con su botón no deja nada pendiente.
    await tab(page, 'Notas').click();
    await page.locator('.window').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.locator('.window')).toHaveCount(0);
    await page.goBack();
    await expect.poll(() => page.url()).toBe('about:blank');
  });

  test('los pasos van en dos filas de ocho, con sitio para el dedo', async ({ page }) => {
    const boxes = await page.locator('.channel').first().locator('.step').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON()));
    expect(new Set(boxes.slice(0, 8).map((b) => b.top)).size).toBe(1);
    expect(new Set(boxes.slice(8).map((b) => b.top)).size).toBe(1);
    expect(boxes[8].top).toBeGreaterThan(boxes[0].top);
    expect(boxes[8].left).toBe(boxes[0].left);
    for (const b of boxes) expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(36);
  });

  test('las pestañas cambian de pantalla y cada una ocupa todo el hueco', async ({ page }) => {
    const bar = (await page.locator('#console').boundingBox())!;
    const tabs = (await page.locator('#tabs').boundingBox())!;
    await expect(tab(page, 'Rack')).toHaveAttribute('aria-pressed', 'true');
    for (const [name, inside] of [['Notas', '.roll'], ['Playlist', '.playlist'], ['Mixer', '.mixer'], ['Archivos', '.browser'], ['Ajustes', '.settings']]) {
      await tab(page, name).click();
      await expect(page.locator(inside)).toBeVisible();
      await expect(page.locator('.window')).toHaveCount(1);
      await expect(tab(page, name)).toHaveAttribute('aria-pressed', 'true');
      await expect(tab(page, 'Rack')).toHaveAttribute('aria-pressed', 'false');
      expect(await page.locator('.window').boundingBox()).toEqual({ x: 0, y: bar.height, width: PHONE.width, height: tabs.y - bar.height });
      expect(await overflow(page)).toBeLessThan(1);
      // Volver a pulsarla no la cierra.
      await tab(page, name).click();
      await expect(page.locator(inside)).toBeVisible();
    }
    await tab(page, 'Rack').click();
    await expect(page.locator('.window')).toHaveCount(0);
    await expect(tab(page, 'Rack')).toHaveAttribute('aria-pressed', 'true');
  });

  test('la ventana del canal se abre entera y al cerrarla se vuelve al rack', async ({ page }) => {
    await page.locator('.channel .name').nth(1).click();
    await expect(page.locator('.window')).toBeVisible();
    for (const size of [{ width: 320, height: 568 }, LANDSCAPE, PHONE]) {
      await page.setViewportSize(size);
      await expect.poll(() => overflow(page)).toBeLessThan(1);
      await page.getByRole('tab', { name: 'Herramientas' }).click();
      await expect.poll(() => overflow(page)).toBeLessThan(1);
      await page.getByRole('tab', { name: 'Efectos' }).click();
      const pogo = page.getByRole('slider', { name: 'Pogo' });
      await pogo.scrollIntoViewIfNeeded();
      await expect(pogo).toBeInViewport();
    }
    await page.getByRole('tab', { name: 'Envolvente' }).click();
    const graph = (await page.locator('.envelope').boundingBox())!;
    expect(graph.x + graph.width).toBeLessThanOrEqual(PHONE.width);
    expect(await overflow(page)).toBeLessThan(1);
    await page.locator('.window').getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.locator('.window')).toHaveCount(0);
    await expect(tab(page, 'Rack')).toHaveAttribute('aria-pressed', 'true');
  });

  test('tocar una fila elige su canal, que es el que se abre en Notas', async ({ page }) => {
    const row = page.locator('.channel').nth(2);
    await row.locator('.step').nth(3).click();
    await expect(row).toHaveClass(/selected/);
    await tab(page, 'Notas').click();
    await expect(page.locator('.window-title')).toContainText((await row.getAttribute('aria-label'))!);
  });

  test('el graph editor se abre desde el pie y ocupa el ancho de los pasos', async ({ page }) => {
    await page.locator('#foot').getByRole('button', { name: 'Graph editor' }).click();
    const steps = (await page.locator('.steps-cell').first().boundingBox())!;
    const graph = (await page.locator('.graph-area').boundingBox())!;
    expect(Math.abs(graph.x - steps.x)).toBeLessThan(2);
    expect(Math.abs(graph.width - steps.width)).toBeLessThan(2);
    // El del último canal también se ve entero, por encima del pie.
    await page.locator('.channel').last().locator('.step').first().click();
    const tabs = (await page.locator('.graph-tabs').boundingBox())!;
    expect(tabs.y + tabs.height).toBeLessThanOrEqual((await page.locator('#foot').boundingBox())!.y);
  });

  test('la línea de compás cae donde empieza el siguiente', async ({ page }) => {
    const row = page.locator('.channel').first();
    for (const first of [4, 8, 12]) {
      await page.locator('#foot').getByRole('button', { name: 'Pasos siguientes' }).click();
      const line = (await row.locator('.bar-line').boundingBox())!;
      const step = (await row.locator('.step').nth(16 - first).boundingBox())!;
      expect(step.x - line.x).toBeGreaterThan(0);
      expect(step.x - line.x).toBeLessThan(14);
      expect(line.y).toBeLessThanOrEqual(step.y);
      expect(line.y + line.height).toBeGreaterThanOrEqual(step.y + step.height - 1);
    }
  });

  test('las pestañas de la guitarra, pedales incluidos, caben a lo ancho', async ({ page }) => {
    await page.locator('#add').click();
    await page.getByRole('menuitem', { name: 'Guitar Synth' }).click();
    const win = page.getByRole('dialog', { name: 'Guitar Synth', exact: true });
    const wide = () => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll<HTMLElement>('.window *')]
      .filter((el) => el.checkVisibility() && !el.closest('.piano, .hint'))
      .map((el) => el.getBoundingClientRect())
      .map((b) => Math.max(b.right - innerWidth, -b.left))));
    for (const size of [{ width: 320, height: 568 }, LANDSCAPE]) {
      await page.setViewportSize(size);
      for (const name of ['Cuerda y púa', 'Caja y ampli', 'Pedales', 'Varios']) {
        await win.getByRole('tab', { name, exact: true }).click();
        await expect.poll(wide, { message: `${name} a ${size.width}` }).toBeLessThan(1);
      }
    }
  });

  test('el panel de grabar, con sus cuatro opciones, cabe a lo ancho', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator('#record').click();
    const panel = page.getByRole('dialog', { name: 'Grabar' });
    await expect(panel.getByRole('button', { name: 'Audio de entrada' })).toBeVisible();
    for (const b of await panel.getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  });

  test('los avisos salen sobre la consola y se van solos', async ({ page }) => {
    const hint = page.locator('#hint');
    await expect(hint).toBeHidden();
    const knob = (await page.locator('.channel .knob').first().boundingBox())!;
    await page.mouse.move(knob.x + 5, knob.y + 5);
    await page.mouse.down();
    await page.mouse.move(knob.x + 5, knob.y - 20);
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('Balance');
    await page.mouse.up();
    await expect(hint).toBeHidden({ timeout: 8000 });
  });
});

for (const locale of ['en', 'ca', 'gl', 'eu', 'fr', 'it', 'pt', 'zh', 'ja', 'ko']) {
  test.describe(locale, () => {
    test.use({ locale });
    test('cabe todo a lo ancho', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await start(page);
      for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
        await page.setViewportSize(size);
        for (const open of ['#tab-rack', '.channel .name', '#tab-roll', '#tab-playlist', '#tab-mixer', '#tab-browser', '#tab-settings']) {
          if (open === '.channel .name') await page.locator('#tab-rack').click();
          await page.locator(open).first().click();
          await expect.poll(() => overflow(page), { message: `${open} a ${size.width}` }).toBeLessThan(1);
        }
      }
    });
  });
}

test('al ensanchar la pantalla vuelven las ventanas, y el rack y lo abierto quedan a la vista', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await start(page);
  await tab(page, 'Notas').click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator('#tabs')).toBeHidden();
  const bar = (await page.locator('#console').boundingBox())!;
  const rack = (await page.locator('.rack').boundingBox())!;
  expect([rack.x, rack.y]).toEqual([24, bar.height + 16]);
  const window = (await page.locator('.window').boundingBox())!;
  expect(Math.abs(window.x + window.width / 2 - 640)).toBeLessThan(2);
  expect(window.y).toBeGreaterThanOrEqual(bar.height);
});

test('una ventana que ya tenía su sitio lo recupera aunque se abra con la pantalla estrecha', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await start(page);
  const box = async () => { const b = (await page.locator('.window').boundingBox())!; return [Math.round(b.x), Math.round(b.y)]; };
  await page.locator('.channel .name').first().click();
  const centre = await box();
  const title = page.locator('.window .window-title');
  const { x, y } = (await title.boundingBox())!;
  await page.mouse.move(x + 40, y + 10);
  await page.mouse.down();
  await page.mouse.move(x - 160, y + 90, { steps: 5 });
  await page.mouse.up();
  const there = await box();
  expect(there).not.toEqual(centre);
  await page.locator('.window').getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.setViewportSize(PHONE);
  await page.locator('.channel .name').first().click();
  await expect(page.locator('.window')).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('#tabs')).toBeHidden();
  await expect.poll(box).toEqual(there);
});

test('en una tablet apaisada la consola cabe entera', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 });
  await start(page);
  await expect(page.locator('#tabs')).toBeHidden();
  const gear = (await page.locator('#settings').boundingBox())!;
  expect(gear.x + gear.width).toBeLessThanOrEqual(960);
});

test.describe('con el dedo', () => {
  test.use({ viewport: PHONE, hasTouch: true });
  test.skip(({ browserName }) => browserName !== 'chromium', 'solo Chromium deja simular el recorrido de un dedo');
  test.beforeEach(async ({ page }) => start(page));

  const drag = async (page: Page, x: number, y: number, dx: number, dy: number, hold = 0, still = 0) => {
    const cdp = await page.context().newCDPSession(page);
    // Cada toque con su hora: con la máquina cargada, los mensajes llegan más espaciados y un gesto rápido parecería lento.
    let time = Date.now() / 1000;
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number }[], after = 0) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: (time += Math.max(0.01, after / 1000)) });
    await send('touchStart', [{ x, y }]);
    await page.waitForTimeout(still);
    for (let i = 1; i <= 10 && (dx || dy); i++) await send('touchMove', [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }], i === 1 ? still : 0);
    await page.waitForTimeout(hold);
    await send('touchEnd', [], hold);
  };
  const on = (page: Page) => page.locator('.step[aria-pressed=true]').count();

  test('deslizar hacia arriba desplaza el rack sin encender pasos; hacia un lado, los enciende', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 480 });
    const before = await on(page);
    const step = (await page.locator('.channel').nth(1).locator('.step').nth(1).boundingBox())!;
    const [x, y] = [step.x + step.width / 2, step.y + step.height / 2];
    // Quieto antes de soltar: con inercia seguiría moviéndose bajo el dedo siguiente.
    await drag(page, x, y, 0, -120, 150);
    await expect.poll(() => page.locator('#workspace').evaluate((el) => el.scrollTop)).toBeGreaterThan(40);
    expect(await on(page)).toBe(before);
    await page.locator('#workspace').evaluate((el) => { el.scrollTop = 0; });
    await drag(page, x, y, step.width * 2, 0);
    await expect.poll(() => on(page)).toBe(before + 3);
  });

  test('en el teléfono se exporta en MP3, que es para mandarlo', async ({ page }) => {
    await tab(page, 'Archivos').click();
    await page.getByRole('button', { name: 'Exportar…' }).click();
    await expect(page.getByRole('dialog', { name: 'Exportar', exact: true }).getByRole('button', { name: 'Formato' })).toContainText('MP3');
  });

  test('deslizar sobre un mando desplaza la ventana; de lado, o esperando un poco, lo gira', async ({ page }) => {
    await page.locator('.channel .name').first().click();
    const pages = page.locator('.window .window-pages');
    const start = page.locator('.window').getByRole('slider', { name: 'Fin', exact: true }).first();
    const value = async () => Number(await start.getAttribute('aria-valuenow'));
    const center = async () => { const b = (await start.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
    const before = await value();
    await drag(page, ...await center(), 0, -100, 150);
    await expect.poll(() => pages.evaluate((el) => el.scrollTop)).toBeGreaterThan(30);
    expect(await value()).toBe(before);
    await pages.evaluate((el) => { el.scrollTop = 0; });
    await drag(page, ...await center(), -60, 0);
    const turned = await value();
    expect(turned).toBeLessThan(before);
    await drag(page, ...await center(), 0, 40, 0, 250);
    expect(await value()).toBeLessThan(turned);
    expect(await pages.evaluate((el) => el.scrollTop)).toBe(0);
  });

  test('donde se escribe, la letra no es tan pequeña como para que un iPhone amplíe la página', async ({ page }) => {
    const fields = () => page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('input, textarea, select')]
      .filter((el) => el.checkVisibility() && !['checkbox', 'radio', 'range', 'color', 'file'].includes(el.type))
      .map((el) => [el.getAttribute('aria-label') ?? el.labels?.[0]?.textContent ?? el.id, getComputedStyle(el).fontSize]));
    const seen: string[][] = await fields();
    await page.locator('#tab-browser').click();
    seen.push(...await fields());
    await page.locator('#tab-rack').click();
    for (const name of ['Karaoke', 'Voz']) {
      await page.locator('#add').click();
      await page.getByRole('menuitem', { name, exact: true }).click();
      await expect(page.locator('.window textarea').first()).toBeVisible();
      seen.push(...await fields());
      await page.locator('#tab-rack').click();
    }
    await page.locator('.channel .name').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Renombrar y color…' }).click();
    seen.push(...await fields());
    expect(new Set(seen.map(([name]) => name)).size).toBeGreaterThan(4);
    expect(seen.filter(([, size]) => parseFloat(size) < 16)).toEqual([]);
  });

  test('la bienvenida no ofrece atajos de teclado', async ({ page }) => {
    await page.locator('#tab-settings').click();
    await page.getByRole('button', { name: 'Bienvenida a mudio' }).click();
    const welcome = page.getByRole('dialog', { name: 'Bienvenida a mudio' });
    await expect(welcome.getByRole('button', { name: 'Trap' })).toBeVisible();
    await expect(welcome.getByRole('button', { name: 'Atajos de teclado' })).toBeHidden();
  });

  test('mantener el dedo en un canal o en el patrón abre su menú, y nada más', async ({ page }) => {
    for (const el of [page.locator('.channel .name').first(), page.locator('#pattern')]) {
      const box = (await el.boundingBox())!;
      await drag(page, box.x + 20, box.y + 10, 0, 0, 800);
      await expect(page.getByRole('menu')).toHaveCount(1);
      await expect(page.getByRole('menuitem', { name: 'Clonar' })).toBeVisible();
      await expect(page.locator('.window')).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
  });
});

test.describe('tableta apaisada, con el dedo', () => {
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  test.skip(({ browserName }) => browserName !== 'chromium', 'en los demás, un dedo simulado no cuenta como tal');
  test.beforeEach(async ({ page }) => start(page));

  /** Lo que se pulsa y responde en menos de 24 píxeles a lo ancho o a lo alto, mirando dónde responde de verdad. */
  const small = (page: Page, within: string) => page.evaluate((within) => {
    const names = new Set<string>();
    for (const el of document.querySelector(within)!.querySelectorAll<HTMLElement>('button, [role=slider], [role=tab], input, .entry')) {
      if (!el.checkVisibility({ visibilityProperty: true }) || el.matches('.marker')) continue;
      const box = el.getBoundingClientRect();
      // Lo que corta el borde de lo que se desplaza parecería más pequeño.
      const frame = el.closest('.strips, .slots-list, .tree, .window-pages')?.getBoundingClientRect();
      if (frame && (box.left < frame.left || box.right > frame.right || box.top < frame.top || box.bottom > frame.bottom)) continue;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      const mine = (dx: number, dy: number) => {
        const at = document.elementFromPoint(x + dx, y + dy);
        return at !== null && (el.contains(at) || at.closest('label')?.control === el);
      };
      if (!mine(0, 0)) continue;
      const reach = (dx: number, dy: number) => { let n = 0; while (n < 24 && mine(dx * (n + 1), dy * (n + 1))) n++; return n; };
      const size = [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1];
      if (Math.min(...size) < 24) names.add(`${el.ariaLabel ?? el.textContent ?? el.className}: ${size.join(' × ')}`);
    }
    return [...names];
  }, within);
  /** Cuánto se sale por la derecha lo que haya abierto. */
  const beyond = (page: Page) => page.evaluate(() =>
    Math.max(...[...document.querySelectorAll('.window, .rack, #console > *')].filter((el) => el.checkVisibility()).map((el) => el.getBoundingClientRect().right - document.documentElement.clientWidth)));

  for (const width of [1180, 960]) {
    test(`con ${width} de ancho y el navegador abierto, lo que se pulsa no es más pequeño que un dedo y las ventanas caben`, async ({ page }) => {
      await page.setViewportSize({ width, height: 768 });
      await page.locator('#open-browser').click();
      await expect.poll(() => beyond(page)).toBeLessThanOrEqual(0);
      expect(await small(page, 'body')).toEqual([]);
      for (const open of ['.channel .name', '#open-roll', '#open-playlist', '#open-mixer', '#open-jam', '#settings']) {
        await page.locator(open).first().click();
        await expect(page.locator('.window')).toHaveCount(1);
        await expect.poll(() => beyond(page), open).toBeLessThanOrEqual(0);
        expect(await small(page, '.window'), open).toEqual([]);
        await page.locator('.window').getByRole('button', { name: 'Cerrar', exact: true }).click();
      }
    });
  }

  test('la ayuda no tapa los botones de la consola, ni un aviso a la ayuda', async ({ page }) => {
    const box = (selector: string) => page.locator(selector).evaluate((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom };
    });
    await page.locator('.channel [role=slider]').first().press('ArrowUp');
    await expect(page.locator('#hint')).toBeVisible();
    const help = await box('#hint');
    const covered = await page.locator('#console button').evaluateAll((all, help) => all.filter((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return el.checkVisibility() && left < help.right && right > help.left && top < help.bottom && bottom > help.top;
    }).map((el) => el.ariaLabel), help);
    expect(covered).toEqual([]);

    await page.evaluate(() => { Reflect.deleteProperty(window, 'showOpenFilePicker'); });
    await (await openDialog(page)).setFiles({ name: 'roto.mudio', mimeType: '', buffer: Buffer.from('nada') });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('#hint')).toBeVisible();
    expect((await box('.notice')).bottom).toBeLessThanOrEqual((await box('#hint')).top);
  });

  for (const [open, frame] of [['#open-roll', '.roll'], ['#open-playlist', '.playlist']]) {
    test(`${frame}: aprovecha el alto de la pantalla y cabe entero`, async ({ page }) => {
      for (const height of [820, 768]) {
        await page.setViewportSize({ width: 1180, height });
        await page.locator(open).click();
        expect((await page.locator(frame).boundingBox())!.height).toBeGreaterThan(height / 2);
        const all = (await page.locator('.window').boundingBox())!;
        expect(all.y + all.height).toBeLessThanOrEqual(height);
        await page.locator('.window').getByRole('button', { name: 'Cerrar', exact: true }).click();
      }
    });
  }

  test('una ventana que se queda fuera al estrecharse la pantalla vuelve a caber', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.locator('.channel .name').first().click();
    const title = (await page.locator('.window-title').boundingBox())!;
    await page.mouse.move(title.x + 150, title.y + 10);
    await page.mouse.down();
    await page.mouse.move(1366, title.y + 10, { steps: 4 });
    await page.mouse.up();
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect.poll(() => beyond(page)).toBeLessThanOrEqual(0);
  });

  test('la consola cabe entera en cualquier ancho', async ({ page }) => {
    const over: string[] = [];
    for (const width of [960, 1079, 1080, 1119, 1120, 1133, 1194, 1265, 1266, 1366, 1399, 1400, 1440, 1599, 1600]) {
      await page.setViewportSize({ width, height: 768 });
      const most = await beyond(page);
      if (most > 0) over.push(`${width}: ${most}`);
    }
    expect(over).toEqual([]);
  });
});
