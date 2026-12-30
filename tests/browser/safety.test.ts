import { expect, test, type Page } from '@playwright/test';
import { environmentHas, saved } from './stored.ts';

const step = (page: Page, channel: number, n: number) => page.locator('.channel').nth(channel).getByRole('button', { name: `Paso ${n}`, exact: true });
const on = async (page: Page, channel: number) => page.locator('.channel').nth(channel).locator('.step[aria-pressed=true]').count();
const files = async (page: Page, name: string) => {
  if (!await page.locator('.file-bar').isVisible()) await page.locator('#open-browser').click();
  await page.locator('.file-bar').getByRole('button', { name, exact: true }).click();
};
async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
}

test('con una ventana de edición abierta se guarda igual, y todo lo suyo es un solo paso', async ({ page }) => {
  await open(page);
  await step(page, 1, 5).click();
  await saved(page);
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Relleno avanzado…' }).click();
  await expect.poll(() => on(page, 0)).toBe(5);
  await saved(page);
  await page.getByRole('dialog').locator('.fill-steps .step').nth(1).click();
  await expect.poll(() => on(page, 0)).toBeGreaterThan(5);
  const many = await on(page, 0);
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await expect(page).toHaveTitle(/^• /);
  // Sin cerrarla: deshacer quita lo del relleno, y no lo de antes.
  await page.getByRole('dialog').locator('.window-title').click();
  await page.keyboard.press('Control+z');
  await expect.poll(() => on(page, 0)).toBe(0);
  expect(await on(page, 1)).toBe(1);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => on(page, 0)).toBe(many);
  await saved(page);
  await page.reload();
  await expect.poll(() => on(page, 0)).toBe(many);
});

test('se le pide al navegador que no borre lo guardado; a Firefox no, que lo preguntaría', async ({ page, browserName }) => {
  await page.addInitScript(() => {
    Object.assign(window, { asked: 0 });
    StorageManager.prototype.persist = async () => (window as unknown as { asked: number }).asked++ >= 0;
    // Safari no puede guardar encima de un archivo: ahí, lo que guarda el navegador importa más.
    Reflect.deleteProperty(window, 'showSaveFilePicker');
  });
  await open(page);
  await step(page, 0, 1).click();
  await saved(page);
  expect(await page.evaluate('asked')).toBe(browserName === 'firefox' ? 0 : 1);
});

test('dos pestañas no se pisan, y lo que se cambia del programa en una lo sabe la otra', async ({ page, context }) => {
  // Cuatro cargas de la página.
  test.slow();
  await open(page);
  await step(page, 0, 1).click();
  await saved(page);
  const other = await context.newPage();
  await open(other);
  await expect(other.locator('#hint')).toContainText('otra pestaña');
  expect(await on(other, 0)).toBe(0);
  await step(other, 0, 3).click();
  await step(other, 0, 5).click();
  await saved(other);
  // Cada una vuelve a lo suyo.
  await page.reload();
  await expect.poll(() => on(page, 0)).toBe(1);
  await other.reload();
  await expect.poll(() => on(other, 0)).toBe(2);

  await page.locator('#open-playlist').click();
  await page.getByRole('button', { name: 'Seguir la reproducción' }).click();
  await page.locator('.menu').getByText('No seguir').click();
  await environmentHas(page, '"follow":"off"');
  await other.locator('.clock').click();
  await environmentHas(other, '"clock":"');
  await environmentHas(other, '"follow":"off"');

  // Al cerrarla, lo suyo queda de copia para la siguiente vez.
  await other.close();
  // El navegador tarda un poco en dar por cerrada la otra pestaña.
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).held!.length)).toBe(1);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await files(page, 'Recientes');
  await expect(page.getByRole('menuitem', { name: /Sin título/ })).toHaveCount(1);
});

test('lo que se descarta se puede recuperar', async ({ page }) => {
  await open(page);
  await step(page, 2, 7).click();
  await files(page, 'Nuevo');
  await expect(page.getByRole('button', { name: 'Guardar y seguir' })).toBeVisible();
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect.poll(() => on(page, 2)).toBe(0);
  await files(page, 'Recientes');
  await page.getByRole('menuitem', { name: /Sin título/ }).click();
  await expect.poll(() => on(page, 2)).toBe(1);
  await expect(page).toHaveTitle(/^• /);
});

test('una sesión que no se puede leer se aparta, y no se le escribe encima', async ({ page }) => {
  await open(page);
  await step(page, 0, 1).click();
  await saved(page);
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open('web-studio');
    opening.onsuccess = () => {
      const t = opening.result.transaction('session', 'readwrite');
      const store = t.objectStore('session');
      const reading = store.get('current');
      reading.onsuccess = () => store.put({ ...reading.result, state: '{"version":99999}', name: 'del futuro' }, 'current');
      t.oncomplete = () => { opening.result.close(); resolve(); };
      t.onerror = () => reject(t.error);
    };
  }));
  await page.reload();
  await expect(page.locator('#hint')).toContainText('No se pudo recuperar');
  await expect(page.locator('.channel')).toHaveCount(4);
  await step(page, 1, 2).click();
  await saved(page);
  await files(page, 'Recientes');
  await expect(page.getByRole('menuitem', { name: /del futuro/ })).toHaveCount(1);
});

test('un error se queda a la vista aunque se mueva el ratón, y se puede cerrar', async ({ page }) => {
  await open(page);
  await page.locator('.channel .name').first().click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  await (await chooser).setFiles({ name: 'roto.wav', mimeType: 'audio/wav', buffer: Buffer.from('nada') });
  const notice = page.getByRole('alert');
  await expect(notice).toContainText('roto.wav');
  await page.locator('#play').hover();
  await expect(page.locator('#hint')).not.toContainText('roto.wav');
  await expect(notice).toContainText('roto.wav');
  await notice.getByRole('button', { name: 'Cerrar' }).click();
  await expect(notice).toBeHidden();
});

test('los atajos valen con Cmd y por su letra, y el espacio marca la casilla que tenga el foco', async ({ page }) => {
  await open(page);
  for (const n of [1, 5]) await step(page, 0, n).click();
  await page.locator('#open-roll').click();
  const notes = page.locator('.roll .note');
  await expect(notes).toHaveCount(2);
  await page.locator('.roll .lanes').focus();
  // En un teclado francés la A está donde la Q.
  const press = (key: string, code: string) => page.evaluate(({ key, code }) => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, code, metaKey: true, bubbles: true, composed: true, cancelable: true }));
  }, { key, code });
  await press('a', 'KeyQ');
  await expect(page.locator('.roll .note.chosen')).toHaveCount(2);

  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  const box = page.getByRole('dialog', { name: 'Configuración' }).getByRole('checkbox').first();
  const before = await box.isChecked();
  await box.focus();
  await page.keyboard.press('Space');
  expect(await box.isChecked()).toBe(!before);
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
});
