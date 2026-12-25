import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await expect(page.locator('.channel')).toHaveCount(4);
});

const row = (page: Page, i: number) => page.locator('.channel').nth(i);
const step = (page: Page, i: number, label: number) =>
  row(page, i).getByRole('button', { name: `Paso ${label}`, exact: true });
const graph = (page: Page) => page.getByRole('group', { name: 'Graph editor' });

/** Arrastra de un punto a otro de una caja; `x` e `y` van de 0 a 1. */
async function drag(page: Page, box: { x: number; y: number; width: number; height: number }, from: number[], to: number[]) {
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 6 });
  await page.mouse.up();
}

test('el graph editor se abre bajo la fila y cambia los valores de cada paso', async ({ page }) => {
  for (const n of [1, 3, 4]) await step(page, 1, n).click();
  await row(page, 1).locator('.select').click();
  await page.getByRole('button', { name: 'Graph editor' }).click();
  const r = (await row(page, 1).boundingBox())!;
  const g = (await graph(page).boundingBox())!;
  expect(Math.abs(g.y - (r.y + r.height))).toBeLessThan(2);
  // Cada columna, justo debajo de su paso.
  const column = (n: number) => graph(page).getByRole('slider', { name: `Paso ${n}`, exact: true });
  expect((await column(3).boundingBox())!.x).toBeCloseTo((await step(page, 1, 3).boundingBox())!.x, 0);
  await expect(column(1)).toHaveAttribute('aria-valuenow', '78');
  await expect(graph(page).getByRole('slider')).toHaveCount(3);

  // Un trazo de izquierda a derecha cambia todos los pasos encendidos por los que pasa.
  const area = (await graph(page).locator('.graph-area').boundingBox())!;
  await drag(page, area, [0.5 / 16, 0.75], [3.5 / 16, 0.25]);
  const value = async (n: number) => Number(await column(n).getAttribute('aria-valuenow'));
  expect(await value(1)).toBeCloseTo(25, -1);
  expect(await value(4)).toBeCloseTo(75, -1);
  expect(await value(3)).toBeGreaterThan(await value(1));
  await column(1).click({ button: 'right' });
  expect(await value(1)).toBe(78);

  await graph(page).getByRole('tab', { name: 'Balance' }).click();
  await expect(column(4)).toHaveAttribute('aria-valuenow', '0');
  await column(4).focus();
  await page.keyboard.press('ArrowDown');
  expect(await value(4)).toBe(-1);
  await graph(page).getByRole('tab', { name: 'Vel' }).click();
  expect(await value(4)).toBeCloseTo(75, -1);

  // Sigue al canal elegido, y se cierra con su atajo.
  await row(page, 0).locator('.select').click();
  await expect(graph(page).getByRole('slider')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(graph(page)).toHaveCount(0);
});

test('los valores del graph editor se oyen', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Transport, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000, 48000);
    const transport = new Transport(ctx, 150);
    const c = await Channel.create(ctx, 'P', synthSample((i) => (i < 100 ? 0.5 : 0), 0.01), ctx.destination);
    c.volume = 1;
    c.setStep(0, true);
    c.setStep(2, true);
    Object.assign(c.notes[1], { start: 2.5, velocity: 0.39, pan: 1 });
    c.edited();
    transport.play();
    c.follow(transport.segment);
    await c.flush();
    const buffer = await ctx.startRendering();
    const [left, right] = [0, 1].map((ch) => buffer.getChannelData(ch));
    const at = (s: number) => Math.round(transport.segment!.time * 48000 + s * 4800) + 50;
    return [left[at(0)], right[at(0)], left[at(2)], left[at(2.5)], right[at(2.5)]];
  });
  expect(r).toEqual([0.5, 0.5, 0, 0, 0.25]);
});

test('una nota con probabilidad suena unas veces sí y otras no, y lo mismo cada vez', async ({ page }) => {
  await page.goto('/bench.html');
  const heard = (chance: number) => page.evaluate(async (chance) => {
    const { Channel, Transport, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(1, 48000 * 2, 48000);
    const transport = new Transport(ctx, 150);
    const c = await Channel.create(ctx, 'P', synthSample((i) => (i < 100 ? 0.5 : 0), 0.01), ctx.destination);
    for (let s = 0; s < 16; s++) c.setStep(s, true);
    for (const n of c.notes) n.chance = chance;
    c.edited();
    transport.play();
    c.follow(transport.segment);
    await c.flush();
    const data = (await ctx.startRendering()).getChannelData(0);
    const at = (s: number) => Math.round(transport.segment!.time * 48000 + s * 4800) + 50;
    return Array.from({ length: 16 }, (_, s) => (data[at(s)] > 0.1 ? 1 : 0)).join('');
  }, chance);
  expect(await heard(1)).toBe('1'.repeat(16));
  expect(await heard(0)).toBe('0'.repeat(16));
  const half = await heard(0.5);
  const count = [...half].filter((x) => x === '1').length;
  expect(count).toBeGreaterThan(2);
  expect(count).toBeLessThan(14);
  expect(await heard(0.5)).toBe(half);
});

test('la probabilidad de cada paso se cambia en el graph editor y se ve en el piano roll', async ({ page }) => {
  for (const n of [1, 2]) await step(page, 0, n).click();
  await row(page, 0).locator('.select').click();
  await page.getByRole('button', { name: 'Graph editor' }).click();
  await graph(page).getByRole('tab', { name: 'Probabilidad' }).click();
  const column = (n: number) => graph(page).getByRole('slider', { name: `Paso ${n}`, exact: true });
  await expect(column(1)).toHaveAttribute('aria-valuenow', '100');
  await expect(column(1)).toHaveAttribute('aria-valuetext', '100 %');
  await column(1).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(column(1)).toHaveAttribute('aria-valuenow', '97');
  // Con el clic derecho vuelve a ser segura.
  await column(2).focus();
  await page.keyboard.press('ArrowDown');
  await column(2).click({ button: 'right' });
  await expect(column(2)).toHaveAttribute('aria-valuenow', '100');
  const { win } = await openRoll(page, 0);
  await expect(win.locator('.note')).toHaveCount(2);
  await expect(win.locator('.note.maybe')).toHaveCount(1);
});

async function openRoll(page: Page, i: number) {
  await row(page, i).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Piano roll' }).click();
  const win = page.getByRole('dialog', { name: 'Piano roll' });
  const lanes = win.locator('.lanes');
  await expect(lanes).toBeVisible();
  const css = (name: string) => lanes.evaluate((e, n) => Number(getComputedStyle(e).getPropertyValue(n)), name);
  const [px, height] = [await css('--px'), await css('--row')];
  /** Punto del lienzo: paso y nota MIDI. */
  const at = async (s: number, note: number) => {
    const box = (await lanes.boundingBox())!;
    return [box.x + s * px, box.y + (127 - note + 0.5) * height] as const;
  };
  const notes = () => win.locator('.note').evaluateAll((all) => all.map((e) => {
    const { start, length, note } = (e as HTMLElement).dataset;
    return [Number(start), Number(length), Number(note)];
  }));
  const pull = async (from: readonly number[], to: readonly number[]) => {
    await page.mouse.move(from[0], from[1]);
    await page.mouse.down();
    await page.mouse.move(to[0], to[1], { steps: 5 });
    await page.mouse.up();
  };
  return { win, at, notes, pull };
}

test('en el piano roll se dibujan, mueven, alargan y borran notas', async ({ page }) => {
  await step(page, 0, 1).click();
  const { win, at, notes, pull } = await openRoll(page, 0);
  // El paso del rack ya está ahí, en C5.
  expect(await notes()).toEqual([[0, 0, 60]]);
  await page.mouse.click(...await at(4.4, 64));
  expect(await notes()).toEqual([[0, 0, 60], [4, 4, 64]]);
  await pull(await at(5, 64), await at(7, 66));
  expect((await notes())[1]).toEqual([6, 4, 66]);
  await pull(await at(9.9, 66), await at(14, 66));
  expect((await notes())[1]).toEqual([6, 8, 66]);
  // La siguiente sale con la última duración usada.
  await page.mouse.click(...await at(16.5, 62));
  expect((await notes())[2]).toEqual([16, 8, 62]);
  // Con notas que duran, la fila enseña el dibujo en vez de los pasos.
  await expect(row(page, 0).locator('.steps')).toBeHidden();
  await expect(row(page, 0).getByRole('button', { name: 'Abrir piano roll' })).toBeVisible();

  await page.keyboard.press('Control+a');
  await page.keyboard.press('Shift+ArrowUp');
  expect((await notes()).map((n) => n[2])).toEqual([61, 67, 63]);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  expect(await notes()).toHaveLength(6);
  expect((await notes()).slice(3).map((n) => n[0])).toEqual([32, 38, 48]);
  // Lo pegado queda elegido.
  await page.keyboard.press('Delete');
  expect(await notes()).toHaveLength(3);
  await page.mouse.click(...await at(17, 63), { button: 'right' });
  await page.mouse.click(...await at(7, 67), { button: 'right' });
  expect(await notes()).toEqual([[0, 0, 61]]);
  await expect(row(page, 0).locator('.steps')).toBeVisible();
  await expect(win.locator('.note')).toHaveCount(1);
});

test('el piano roll elige con un recuadro y mueve el grupo entero', async ({ page }) => {
  const { at, notes, pull } = await openRoll(page, 1);
  for (const [s, n] of [[0, 60], [4, 62], [12, 66]]) await page.mouse.click(...await at(s + 0.5, n));
  await page.keyboard.down('Control');
  await pull(await at(0.2, 64), await at(7, 59));
  await page.keyboard.up('Control');
  await pull(await at(5, 62), await at(7, 61));
  expect(await notes()).toEqual([[2, 4, 59], [6, 4, 61], [12, 4, 66]]);
  // El grupo no se deshace contra el borde.
  await pull(await at(7, 61), await at(0, 61));
  expect(await notes()).toEqual([[0, 4, 59], [4, 4, 61], [12, 4, 66]]);
});

test('el carril de abajo cambia la velocidad de cada nota', async ({ page }) => {
  const { win, at } = await openRoll(page, 1);
  await page.mouse.click(...await at(4.5, 62));
  await page.mouse.click(...await at(12.5, 62));
  const stem = win.locator('.stem').first();
  await expect(stem).toHaveAttribute('data-value', '78');
  const values = (await win.locator('.values-area').boundingBox())!;
  const s = (await stem.boundingBox())!;
  await page.mouse.click(s.x + 1, values.y + values.height * 0.7);
  expect(Number(await stem.getAttribute('data-value'))).toBeCloseTo(30, -1);
  await expect(win.locator('.stem').nth(1)).toHaveAttribute('data-value', '78');
  await page.mouse.click(s.x + 1, values.y + 5, { button: 'right' });
  await expect(stem).toHaveAttribute('data-value', '78');
});

test('el teclado del piano roll suena y la ventana sigue al canal elegido', async ({ page }) => {
  const { win, at } = await openRoll(page, 0);
  await page.mouse.click(...await at(4.5, 62));
  await page.evaluate(() => {
    const sent: unknown[] = [];
    Object.assign(window, { sent });
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, m: { type: string; note?: { note: number }; id?: number }, o?: StructuredSerializeOptions | Transferable[]) {
      if (m.type === 'note') sent.push(m.note!.note);
      post.call(this, m, o as StructuredSerializeOptions);
    };
  });
  await win.locator('.piano-key[data-note="64"]').click();
  expect(await page.evaluate(() => (window as unknown as { sent: unknown[] }).sent)).toEqual([64]);
  await expect(win).toContainText('Kick');
  // La ventana, centrada, tapa el botón.
  await row(page, 2).locator('.select').dispatchEvent('click');
  await expect(win).toContainText('Hat');
  await expect(win.locator('.note')).toHaveCount(0);
});

test('al pasar a otro canal, el piano roll va a sus notas si no se ve ninguna', async ({ page }) => {
  const { win, at } = await openRoll(page, 0);
  await page.mouse.click(...await at(0.5, 60));
  await expect(win.locator('.note')).toHaveCount(1);
  const scroll = win.locator('.timeline');
  await scroll.evaluate((el) => { el.scrollTop = 0; });
  await row(page, 2).locator('.select').dispatchEvent('click');
  // Sin notas, la vista no se mueve.
  await expect(win).toContainText('Hat');
  expect(await scroll.evaluate((el) => el.scrollTop)).toBe(0);
  await row(page, 0).locator('.select').dispatchEvent('click');
  await expect(win.locator('.note')).toBeInViewport();
});

test('Ctrl+A con el piano roll recién abierto elige sus notas, no el texto de la página', async ({ page }) => {
  for (const n of [1, 5]) await step(page, 0, n).click();
  await page.keyboard.press('Control+a');
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
  await page.keyboard.press('F7');
  const win = page.getByRole('dialog', { name: 'Piano roll' });
  await expect(win.locator('.note')).toHaveCount(2);
  await page.keyboard.press('Control+a');
  await expect(win.locator('.note.chosen')).toHaveCount(2);
});
