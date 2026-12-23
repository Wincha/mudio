import { expect, test, type Page } from '@playwright/test';
import { environmentHas, reload } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const row = (page: Page, i: number) => page.locator('.channel').nth(i);
const step = (page: Page, i: number, label: number) => row(page, i).getByRole('button', { name: `Paso ${label}`, exact: true });
const tool = async (page: Page, group: string, name: string) => {
  await page.getByRole('dialog', { name: 'Piano roll' }).getByRole('button', { name: 'Herramientas' }).click();
  const menu = page.getByRole('menu', { name: 'Herramientas' });
  await menu.getByRole('group', { name: group }).getByText(name, { exact: true }).click();
};

async function openRoll(page: Page, i: number) {
  await row(page, i).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Piano roll' }).click();
  const win = page.getByRole('dialog', { name: 'Piano roll' });
  const lanes = win.locator('.lanes');
  await expect(lanes).toBeVisible();
  const css = (name: string) => lanes.evaluate((e, n) => Number(getComputedStyle(e).getPropertyValue(n)), name);
  const [px, height] = [await css('--px'), await css('--row')];
  const at = async (s: number, note: number) => {
    const box = (await lanes.boundingBox())!;
    return [box.x + s * px, box.y + (127 - note + 0.5) * height] as const;
  };
  /** Las notas, ordenadas: inicio, duración y nota. */
  const notes = () => win.locator('.note').evaluateAll((all) => all.map((e) => {
    const { start, length, note } = (e as HTMLElement).dataset;
    return [Number(start), Number(length), Number(note)];
  }).sort((a, b) => a[0] - b[0] || a[2] - b[2]));
  return { win, at, notes };
}

test('las notas de los otros canales se ven detrás, sin cogerse, y se pueden quitar', async ({ page }) => {
  await step(page, 1, 1).click();
  await step(page, 1, 5).click();
  await step(page, 3, 9).click();
  const { win, at, notes } = await openRoll(page, 0);
  const ghosts = win.locator('.ghost');
  await expect(ghosts).toHaveCount(3);
  // Encima de una no se coge: se crea una nota del canal.
  await page.mouse.click(...await at(4.5, 60));
  expect(await notes()).toEqual([[4, 4, 60]]);

  await win.getByRole('button', { name: 'Herramientas' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Notas de otros canales' }).click();
  await expect(ghosts).toHaveCount(0);
  // Se recuerda: es del programa. Se guarda sin esperar: recargar antes lo perdería.
  await environmentHas(page, '"ghosts":false');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  const again = await openRoll(page, 0);
  await expect(again.win.locator('.ghost')).toHaveCount(0);
  await again.win.getByRole('button', { name: 'Herramientas' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Notas de otros canales' }).click();
  await expect(again.win.locator('.ghost')).toHaveCount(3);
});

test('cuantizar, legato, acordes, rasgueo, voltear y trocear, sobre lo elegido o todo, y cada uno se deshace', async ({ page }) => {
  const { win, at, notes } = await openRoll(page, 0);
  await page.mouse.click(...await at(0.5, 60));
  await page.mouse.click(...await at(8.5, 64));
  expect(await notes()).toEqual([[0, 4, 60], [8, 4, 64]]);

  await win.locator('.lanes').focus();
  await page.keyboard.press('Control+l');
  expect(await notes()).toEqual([[0, 8, 60], [8, 4, 64]]);

  await tool(page, 'Acorde', 'Mayor');
  expect(await notes()).toEqual([[0, 8, 60], [0, 8, 64], [0, 8, 67], [8, 4, 64], [8, 4, 68], [8, 4, 71]]);
  await tool(page, 'Rasgueo', 'Hacia arriba');
  // De cuatro en cuatro «ticks», de 24 por paso.
  expect((await notes()).map((n) => Math.round(n[0] * 24))).toEqual([0, 4, 8, 192, 196, 200]);
  await win.locator('.lanes').focus();
  await page.keyboard.press('Control+q');
  expect((await notes()).map((n) => n[0])).toEqual([0, 0, 0, 8, 8, 8]);
  await tool(page, 'Voltear', 'En altura');
  expect((await notes()).map((n) => n[2])).toEqual([64, 67, 71, 60, 63, 67]);

  // Solo lo elegido: la nota de abajo del primer acorde.
  await page.mouse.click(...await at(0.5, 64));
  await tool(page, 'Trocear', 'A la rejilla');
  expect((await notes()).filter((n) => n[2] === 64)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((s) => [s, 1, 64]));
  expect(await notes()).toHaveLength(13);

  await page.keyboard.press('Control+z');
  expect(await notes()).toHaveLength(6);
  await page.keyboard.press('Control+z');
  expect((await notes()).map((n) => n[2])).toEqual([60, 64, 67, 64, 68, 71]);
});

test('unir, duplicar detrás, arpegiar, flam y quitar solapes, con sus atajos', async ({ page }) => {
  const { win, at, notes } = await openRoll(page, 0);
  await page.mouse.click(...await at(0.5, 60));
  await page.mouse.click(...await at(4.5, 60));
  expect(await notes()).toEqual([[0, 4, 60], [4, 4, 60]]);
  await win.locator('.lanes').focus();
  await page.keyboard.press('Control+g');
  expect(await notes()).toEqual([[0, 8, 60]]);
  await page.keyboard.press('Control+b');
  expect(await notes()).toEqual([[0, 8, 60], [8, 8, 60]]);

  await tool(page, 'Acorde', 'Mayor');
  await tool(page, 'Arpegiar', 'Hacia arriba');
  // Un paso cada una, mientras dura cada acorde.
  const arp = await notes();
  expect(arp).toHaveLength(16);
  expect(arp.slice(0, 4)).toEqual([[0, 1, 60], [1, 1, 64], [2, 1, 67], [3, 1, 60]]);
  await page.keyboard.press('Control+z');
  expect(await notes()).toHaveLength(6);

  await win.getByRole('button', { name: 'Herramientas' }).click();
  await page.getByRole('menu', { name: 'Herramientas' }).getByText('Flam', { exact: true }).click();
  // Las del principio no caben antes.
  expect((await notes()).filter((n) => n[0] < 8).map((n) => Math.round(n[0] * 24))).toEqual([0, 0, 0, 186, 186, 186]);
  await win.getByRole('button', { name: 'Herramientas' }).click();
  await page.getByRole('menu', { name: 'Herramientas' }).getByText('Quitar solapes', { exact: true }).click();
  // Las del flam cortan las de antes de su tecla.
  expect((await notes()).filter((n) => n[0] === 0).map((n) => Math.round(n[1] * 24))).toEqual([186, 186, 186]);
});

test('la regla del piano roll elige dónde empieza el patrón, y al parar vuelve ahí', async ({ page }) => {
  const { win, at } = await openRoll(page, 0);
  const head = win.locator('.playhead');
  const step = () => head.evaluate((e) => Number((e as HTMLElement).dataset.step));
  await expect(head).toBeHidden();
  const [x] = await at(8.5, 60);
  const ruler = (await win.locator('.ruler').boundingBox())!;
  await page.mouse.click(x, ruler.y + ruler.height / 2);
  await expect(head).toBeVisible();
  expect(await step()).toBe(8);
  await page.keyboard.press('Space');
  // Desde ahí, no desde el principio. Medido en la página, menos de cuatro pasos: antes de que dé la vuelta.
  const seen = await head.evaluate((e) => new Promise<number[]>((done) => {
    const out: number[] = [];
    const end = performance.now() + 400;
    const tick = () => {
      out.push(Number((e as HTMLElement).dataset.step));
      if (performance.now() < end) requestAnimationFrame(tick);
      else done(out);
    };
    tick();
  }));
  expect(Math.min(...seen)).toBeGreaterThanOrEqual(8);
  await expect.poll(step, { intervals: [20] }).toBeGreaterThan(9);
  await page.keyboard.press('Space');
  await expect.poll(step).toBe(8);
});
