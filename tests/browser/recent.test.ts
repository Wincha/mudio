import { expect, type Page } from '@playwright/test';
import { test } from './files.ts';
import { saved } from './stored.ts';

// Los selectores de archivos de verdad no se pueden manejar desde un test: estos dan archivos del
// almacenamiento privado del navegador, que se guardan y se recuerdan como los de verdad.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const root = () => navigator.storage.getDirectory();
    const as = window as unknown as { saveName?: string };
    Object.assign(window, {
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) =>
        (await root()).getFileHandle(as.saveName ?? suggestedName, { create: true }),
      showOpenFilePicker: async () => { throw new DOMException('', 'AbortError'); },
    });
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-browser').click();
});

const recent = (page: Page) => page.locator('.file-bar').getByRole('button', { name: 'Recientes' });
const items = (page: Page) => page.getByRole('menu', { name: 'Recientes' }).getByRole('menuitem');
const step = (page: Page, i: number) => page.locator('.channel').first().locator('.step').nth(i);

async function saveAs(page: Page, name: string): Promise<void> {
  await page.evaluate((n) => { (window as unknown as { saveName?: string }).saveName = n; }, name);
  await page.keyboard.press('Control+Shift+S');
  await expect(page).toHaveTitle(`mudio · ${name.replace('.mudio', '')}`);
}

test('los proyectos guardados o abiertos se vuelven a abrir desde «Recientes», también tras recargar', async ({ page }) => {
  await expect(recent(page)).toBeHidden();
  await step(page, 0).click();
  await saveAs(page, 'Uno.mudio');
  await step(page, 0).click();
  await step(page, 1).click();
  await saveAs(page, 'Dos.mudio');

  await saved(page);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  // El panel sigue abierto: se recuerda.
  await expect(page.locator('.file-bar')).toBeVisible();
  await page.locator('.file-bar').getByRole('button', { name: 'Nuevo', exact: true }).click();
  await expect(page).toHaveTitle('mudio');
  await expect(step(page, 1)).toHaveAttribute('aria-pressed', 'false');
  await recent(page).click();
  await expect(items(page)).toHaveText(['Dos', 'Uno']);
  await items(page).nth(1).click();
  await expect(page).toHaveTitle('mudio · Uno');
  await expect(step(page, 0)).toHaveAttribute('aria-pressed', 'true');
  await expect(step(page, 1)).toHaveAttribute('aria-pressed', 'false');
  // El último abierto pasa a ser el primero.
  await recent(page).click();
  await expect(items(page)).toHaveText(['Uno', 'Dos']);
  await page.keyboard.press('Escape');

  // Si ya no está, lo dice y lo quita de la lista.
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('Dos.mudio'));
  await recent(page).click();
  await items(page).nth(1).click();
  await expect(page.locator('#hint')).toContainText('Dos');
  await recent(page).click();
  await expect(items(page)).toHaveText(['Uno']);
});
