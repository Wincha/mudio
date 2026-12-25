import { readFile } from 'node:fs/promises';
import { expect, test, type FileChooser, type Page } from '@playwright/test';
import { test as withFiles } from './files.ts';
import { environmentHas } from './stored.ts';

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
}
const names = (page: Page) => page.locator('.channel .name').allTextContents();
const missing = (page: Page) => page.getByRole('dialog', { name: 'Samples que faltan' });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });

/** Los botones de archivo están en la cabecera del navegador. */
async function fileAction(page: Page, name: string) {
  if (!await page.locator('#browser').isVisible()) await page.locator('#open-browser').click();
  await page.locator('#browser').getByRole('button', { name, exact: true }).click();
}

/** Sin los selectores nativos, que un test no puede manejar. */
const withoutPickers = (page: Page) => page.addInitScript(() => {
  for (const x of ['showSaveFilePicker', 'showOpenFilePicker', 'showDirectoryPicker']) Reflect.deleteProperty(window, x);
});

/** Deja en el disco un proyecto que solo nombra su sample, y el programa como recién instalado pero con su entorno. */
async function projectWithoutSamples(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Configuración' }).click();
  await settings(page).getByRole('checkbox', { name: 'Incluir los samples' }).uncheck();
  await page.getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('.channel .name').nth(1).click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menu').getByText('Cargar sample…').click();
  await (await chooser).setFiles('tests/fixtures/sine.wav');
  await expect(page.locator('.channel .name').nth(1)).toHaveText('sine');
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Enter');
  const path = await (await download).path();
  expect((await readFile(path)).length).toBeLessThan(5000);
  await fileAction(page, 'Nuevo');
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await open(page);
  return path;
}

async function openProject(page: Page, path: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles(path);
  await expect.poll(() => names(page)).toEqual(['Kick', 'sine', 'Hat', 'Snare']);
}

test.describe('con el navegador en inglés', () => {
  test.use({ locale: 'en-US' });

  test('habla el idioma del navegador; al cambiarlo no se para la música ni se pierde el historial', async ({ page }) => {
    await open(page);
    await expect(page.locator('#open-browser')).toHaveAttribute('aria-label', 'Browser');
    await expect(page.locator('#pattern')).toHaveText('Pattern 1');
    await page.getByRole('button', { name: 'Step 1', exact: true }).first().click();
    await page.getByRole('button', { name: 'Piano roll' }).click();
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Language' }).click();
    await expect(page.getByRole('menu').getByRole('menuitemcheckbox')).toHaveText(['Automatic (from the browser)',
      'Español', 'English', 'Català', 'Galego', 'Euskara', 'Français', 'Italiano', 'Português', '中文', '日本語', '한국어']);
    await page.getByRole('menu').getByText('Français').click();
    await expect(page.locator('#open-browser')).toHaveAttribute('aria-label', 'Explorateur');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.locator('#pattern')).toHaveText('Motif 1');
    await expect(page.getByRole('dialog', { name: 'Configuration' })).toBeVisible();
    await expect(page.locator('.window-title', { hasText: 'Piano roll' })).toContainText('Motif 1');
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Control+z');
    await expect(page.getByRole('button', { name: 'Pas 1', exact: true }).first()).toHaveAttribute('aria-pressed', 'false');

    await environmentHas(page, '"language":"fr"');
    await open(page);
    await expect(page.locator('#open-browser')).toHaveAttribute('aria-label', 'Explorateur');
    await page.getByRole('button', { name: 'Configuration' }).click();
    await page.getByRole('button', { name: 'Langue' }).click();
    await page.getByRole('menu').getByText('Automatique').click();
    await expect(page.locator('#open-browser')).toHaveAttribute('aria-label', 'Browser');
  });
});

test('no queda nada en español al cambiar a otro idioma', async ({ page }) => {
  await open(page);
  // Abierto antes de cambiar: lo que ya está en pantalla también tiene que traducirse.
  await page.locator('#open-graph').click();
  for (const id of ['#open-browser', '#open-playlist', '#open-roll']) await page.locator(id).click();
  await page.locator('.channel .name').first().click();
  await page.locator('.window-tab:visible').nth(1).click();
  // La última, para que ninguna otra ventana la tape.
  await page.locator('#settings').click();
  await page.getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menu').getByText('日本語').click();
  await expect(page.locator('#open-browser')).toHaveAttribute('aria-label', 'ブラウザー');
  const spanish = () => page.evaluate(() => [...document.body.querySelectorAll('*')].flatMap((el) => [
    ...['title', 'aria-label', 'aria-valuetext'].map((a) => el.getAttribute(a)),
    ...[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent),
  ]).filter((s) => s && /[áéíóúñ¿]|\b(paso|pista|nota|de|el|la|centro|inicio|fin|pan|volumen|cerrar)\b/i.test(s)));
  expect(await spanish()).toEqual([]);
  // Cerrado el navegador, el rack vuelve a asomar por la izquierda de las ventanas.
  await page.keyboard.press('Alt+F8');
  await page.locator('.channel .name').first().click({ button: 'right' });
  expect(await spanish()).toEqual([]);
});

test('el entorno se guarda en un archivo y se vuelve a cargar', async ({ page }) => {
  await withoutPickers(page);
  await open(page);
  await page.getByRole('button', { name: 'Configuración' }).click();
  await settings(page).getByRole('checkbox', { name: 'Incluir los samples' }).uncheck();
  const folder = page.waitForEvent('filechooser');
  await settings(page).getByRole('button', { name: 'Añadir carpeta…' }).first().click();
  await (await folder).setFiles('tests/fixtures');
  await expect(settings(page).locator('.folder-list').first()).toContainText('fixtures');
  await expect(settings(page).getByText('sin autorizar')).toHaveCount(0);
  const download = page.waitForEvent('download');
  await settings(page).getByRole('button', { name: 'Guardar entorno…' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('mudio.mdenv');
  const path = await file.path();

  await settings(page).getByRole('checkbox', { name: 'Incluir los samples' }).check();
  await settings(page).getByRole('button', { name: 'Quitar fixtures' }).click();
  await expect(settings(page).getByText('Todavía no hay ninguna.').first()).toBeVisible();
  const load = async (what: Parameters<FileChooser['setFiles']>[0]) => {
    const chooser = page.waitForEvent('filechooser');
    await settings(page).getByRole('button', { name: 'Cargar entorno…' }).click();
    expect(await (await chooser).element().getAttribute('accept')).toBe('.mdenv,.wsenv');
    await (await chooser).setFiles(what);
  };
  await load({ name: 'mal.mdenv', mimeType: 'text/plain', buffer: Buffer.from('{}') });
  await expect(page.locator('#hint')).toContainText('mal.mdenv');
  await load(path);
  // La carpeta vuelve, pero el permiso para leerla no puede ir en un archivo.
  await expect(settings(page).getByText('sin autorizar')).toBeVisible();
  await expect(settings(page).getByRole('checkbox', { name: 'Incluir los samples' })).not.toBeChecked();
});

test('un proyecto al que le faltan samples se abre igual y pregunta dónde buscarlos', async ({ page }) => {
  await withoutPickers(page);
  await open(page);
  const path = await projectWithoutSamples(page);
  await openProject(page, path);
  await expect(missing(page).locator('li')).toHaveText(/^sine\.wavsine/);
  await expect(page.locator('.channel.missing')).toHaveCount(1);
  // Se puede trabajar sin él, y al recargar sigue apuntado.
  await page.locator('.channel').nth(1).locator('.step').first().click();
  await page.keyboard.press('Space');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await open(page);
  await expect(page.locator('#hint')).toContainText('Samples que faltan: 1');
  await fileAction(page, 'Samples que faltan…');

  const search = async (folder: string) => {
    const chooser = page.waitForEvent('filechooser');
    await missing(page).getByRole('button', { name: 'Buscar en otra carpeta…' }).click();
    await (await chooser).setFiles(folder);
  };
  await search('tests/unit');
  await expect(missing(page).getByRole('status')).toBeEmpty();
  await expect(missing(page).locator('li')).toHaveCount(1);
  await search('tests/fixtures');
  await expect(missing(page)).toHaveCount(0);
  await expect(page.locator('.channel.missing')).toHaveCount(0);
  await page.locator('.channel .name').nth(1).click();
  await expect(page.locator('.window', { hasText: 'sine' })).toContainText('1.00 s');
});

withFiles('si el sample está en una carpeta del entorno, aparece sin preguntar', async ({ page }) => {
  await withoutPickers(page);
  await open(page);
  // Una carpeta del navegador hace de carpeta del usuario: su permiso se recuerda igual.
  const bytes = [...await readFile('tests/fixtures/sine.wav')];
  await page.evaluate(async (bytes) => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Sonidos', { create: true });
    const inner = await folder.getDirectoryHandle('Ondas', { create: true });
    const file = await (await inner.getFileHandle('SINE.wav', { create: true })).createWritable();
    await file.write(new Uint8Array(bytes));
    await file.close();
  }, bytes);
  const path = await projectWithoutSamples(page);
  await page.evaluate(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Sonidos'),
    });
  });
  await page.getByRole('button', { name: 'Configuración' }).click();
  await settings(page).getByRole('button', { name: 'Añadir carpeta…' }).first().click();
  await expect(settings(page).locator('.folder-list').first()).toContainText('Sonidos');
  // El entorno se guarda aparte y sin avisar: recargar antes dejaría la carpeta sin apuntar.
  await page.waitForTimeout(500);
  await open(page);
  await openProject(page, path);
  await expect(page.locator('.channel.missing')).toHaveCount(0);
  await expect(missing(page)).toHaveCount(0);
  await page.locator('.channel .name').nth(1).click();
  await expect(page.locator('.window', { hasText: 'sine' })).toContainText('1.00 s');
  // Encontrarlo no es un cambio de la canción.
  await expect(page).not.toHaveTitle(/^•/);
  await expect(page.getByRole('button', { name: 'Deshacer' })).toBeDisabled();
});
