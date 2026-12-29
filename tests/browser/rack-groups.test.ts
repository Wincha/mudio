import { expect, test, type Page } from '@playwright/test';
import { reload, saved } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const seen = (page: Page) => page.locator('.channel:visible .name').allTextContents();
const filter = (page: Page) => page.locator('#rack-filter');
const group = async (page: Page, channel: string, pick: string | { new: string }) => {
  await page.locator('.channel .name', { hasText: channel }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Grupo del rack/ }).or(page.getByRole('menuitemcheckbox', { name: /^Grupo del rack/ })).click();
  if (typeof pick === 'string') return page.getByRole('menuitemcheckbox', { name: pick, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Grupo nuevo…' }).click();
  await page.getByLabel('Nombre').fill(pick.new);
  await page.keyboard.press('Enter');
};
const show = async (page: Page, name: string) => {
  await filter(page).click();
  await page.getByRole('menuitemcheckbox', { name, exact: true }).click();
};

test('los canales se agrupan, el rack enseña solo un grupo, y se guarda con la canción', async ({ page }) => {
  // Sin nada que filtrar, no estorba.
  await expect(filter(page)).toBeHidden();
  await group(page, 'Hat', { new: 'Platos' });
  await group(page, 'Clap', 'Platos');
  await expect(filter(page)).toHaveText('Todos');
  await show(page, 'Platos');
  await expect.poll(() => seen(page)).toEqual(['Clap', 'Hat']);
  // Uno nuevo entra en lo que se está viendo.
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Kick Synth' }).click();
  await expect.poll(async () => (await seen(page)).length).toBe(3);
  await show(page, 'Sin grupo');
  await expect.poll(async () => (await seen(page)).filter((n) => n !== 'Kick Synth')).toEqual(['Kick', 'Snare']);
  await show(page, 'Todos');
  await expect.poll(async () => (await seen(page)).length).toBe(5);
  await saved(page);
  await reload(page);
  await show(page, 'Platos');
  await expect.poll(async () => (await seen(page)).filter((n) => n === 'Clap' || n === 'Hat')).toEqual(['Clap', 'Hat']);
});
