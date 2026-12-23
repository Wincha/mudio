import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

const tools = (page: Page) => page.locator('.roll').getByRole('button', { name: 'Herramientas' });
const item = (page: Page, name: string) => page.getByRole('menu').getByText(name, { exact: true });
const notes = (page: Page) => page.locator('.roll .note').evaluateAll((all) => all.map((e) => Number((e as HTMLElement).dataset.note)).sort());

test('con una tonalidad, el piano roll la enseña, dibuja dentro y lleva a ella lo que se salga', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-roll').click();
  const lanes = page.locator('.roll .lanes');
  const click = async (note: number, step: number) => {
    const box = (await lanes.boundingBox())!;
    const [row, px] = await lanes.evaluate((e) => ['--row', '--px'].map((x) => Number(getComputedStyle(e).getPropertyValue(x))));
    await page.mouse.click(box.x + (step + 0.5) * px, box.y + (127 - note + 0.5) * row);
  };
  await click(61, 0);
  expect(await notes(page)).toEqual([61]);

  await tools(page).click();
  await item(page, 'Sin tonalidad').click();
  await item(page, 'A').click();
  await tools(page).click();
  await item(page, 'Escala: Mayor').click();
  await item(page, 'Menor natural').click();
  await expect(page.locator('.roll .heads .out').first()).toBeAttached();
  await expect.poll(() => page.locator('.key-layer').evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('repeating-linear-gradient');
  await tools(page).click();
  await item(page, 'Llevar a la escala').click();
  expect(await notes(page)).toEqual([60]);
  await tools(page).click();
  await item(page, 'Dibujar solo en la escala').click();
  // Un fa sostenido, en la menor, es un fa.
  await click(66, 8);
  expect(await notes(page)).toEqual([60, 65]);

  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-roll').click();
  await tools(page).click();
  await expect(item(page, 'Escala: Menor natural')).toBeVisible();
  if (process.env.SHOT) {
    await page.keyboard.press('Escape');
    await page.screenshot({ path: process.env.SHOT });
  }
});
