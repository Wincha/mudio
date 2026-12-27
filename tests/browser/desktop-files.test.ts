import { expect, test, type Page } from '@playwright/test';
import { environmentHas, saved } from './stored.ts';

/**
 * La aplicación en macOS y Linux: su ventana no tiene los selectores de Chromium, y los archivos los da `desktop/src/files.rs`.
 * Aquí el disco es este mapa, y las órdenes contestan lo mismo.
 */
async function start(page: Page, android = false) {
  const disk = new Map<string, number[]>();
  const asked: { command: string; args: Record<string, unknown> }[] = [];
  /** Lo que elegirá el usuario; nada, que cancela. */
  const user: { picks?: string; shares?: string[] } = {};
  let staged: number[] = [];
  const nameOf = (path: string) => path.split('/').pop()!;
  await page.exposeFunction('ask', (command: string, args: { path: string }, body?: number[]) => {
    asked.push({ command, args });
    const file = () => { const f = disk.get(args.path); if (!f) throw new Error('no está'); return f; };
    if (command === 'file_pick' || command === 'folder_pick') return user.picks ? { name: nameOf(user.picks), path: user.picks } : null;
    if (command === 'file_read') return file();
    if (command === 'bytes_start') return void (staged = []);
    if (command === 'bytes_more') return void (staged = staged.concat([...Buffer.from((args as unknown as { data: string }).data, 'base64')]));
    if (command === 'file_share') return void user.shares?.push((args as unknown as { name: string }).name);
    if (command === 'file_write' || command === 'file_download') return void disk.set(args.path, body ?? staged);
    if (command === 'folder_list') {
      const inside = [...disk.keys()].filter((p) => p.startsWith(`${args.path}/`)).map((p) => p.slice(args.path.length + 1).split('/'));
      return [...new Map(inside.map(([name, ...rest]) => [name, { name, folder: rest.length > 0 }])).values()];
    }
  });
  await page.addInitScript((android) => {
    // En Android están, pero no hacen nada.
    for (const x of ['showSaveFilePicker', 'showOpenFilePicker', 'showDirectoryPicker']) {
      if (android) Object.assign(window, { [x]: () => new Promise(() => {}) });
      else Reflect.deleteProperty(window, x);
    }
    const { ask } = window as unknown as { ask(command: string, args: unknown, body?: number[]): Promise<unknown> };
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: async (command: string, args: unknown, options?: { headers: { path: string } }) => {
      if (command === 'audio_open') throw 'solo en Windows';
      if (args instanceof Uint8Array) {
        // La ventana de Android no deja leer lo que lleva una petición.
        if (android) throw 'sin contenido';
        return ask(command, { path: decodeURIComponent(options!.headers.path) }, [...args]);
      }
      const answer = await ask(command, args ?? {});
      return command === 'file_read' ? new Uint8Array(answer as number[]).buffer : answer;
    } } });
  }, android);
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  return { disk, user, times: (command: string) => asked.filter((a) => a.command === command) };
}
const step = (page: Page, i: number) => page.locator('.channel').first().locator('.step').nth(i);
const files = (page: Page, name: string) => page.locator('.file-bar').getByRole('button', { name, exact: true });

test('sin los selectores del navegador, se guarda y se abre con los diálogos del sistema, también tras recargar', async ({ page }) => {
  const { disk, user, times } = await start(page);
  await step(page, 1).click();
  // Cancelar no es un fallo.
  await page.keyboard.press('Control+s');
  await expect.poll(() => times('file_pick').length).toBe(1);
  expect(times('file_pick')[0].args).toMatchObject({ save: true, extensions: ['.mudio'] });
  expect(disk.size).toBe(0);
  user.picks = '/casa/Mi canción.mudio';
  await page.keyboard.press('Control+s');
  await expect(page).toHaveTitle('mudio · Mi canción');
  const first = disk.get(user.picks)!;
  expect(first.length).toBeGreaterThan(100);

  // El archivo se recuerda: guardar otra vez no pregunta.
  await step(page, 2).click();
  await saved(page);
  await page.reload();
  await expect(step(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+s');
  await expect(page).toHaveTitle('mudio · Mi canción');
  await expect.poll(() => disk.get(user.picks!)).not.toEqual(first);
  expect(times('file_pick')).toHaveLength(2);

  // Y sale en los recientes.
  await page.locator('#open-browser').click();
  await files(page, 'Nuevo').click();
  await expect(step(page, 2)).toHaveAttribute('aria-pressed', 'false');
  await files(page, 'Recientes').click();
  await page.getByRole('menu', { name: 'Recientes' }).getByRole('menuitem', { name: 'Mi canción' }).click();
  await expect(step(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await files(page, 'Nuevo').click();
  await files(page, 'Abrir…').click();
  await expect(page).toHaveTitle('mudio · Mi canción');
  expect(times('file_pick').at(-1)!.args).toMatchObject({ save: false });
});

test('las carpetas elegidas se recorren y se recuerdan, y lo que abre el sistema se abre', async ({ page }) => {
  const { disk, user } = await start(page);
  await step(page, 3).click();
  user.picks = '/casa/temas/viejos/Uno.mudio';
  await page.keyboard.press('Control+s');
  await expect(page).toHaveTitle('mudio · Uno');
  disk.set('/casa/temas/notas.txt', [1]);
  user.picks = '/casa/temas';
  await page.locator('#open-browser').click();
  await files(page, 'Nuevo').click();
  await page.locator('#browser').getByRole('button', { name: 'Añadir carpeta…' }).last().click();
  const entry = (name: string) => page.locator('#browser .entry-name').getByText(name, { exact: true });
  await expect(entry('viejos')).toBeVisible();
  await expect(entry('notas.txt')).toHaveCount(0);
  await environmentHas(page, '/casa/temas');
  await saved(page);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  if (!await entry('viejos').isVisible()) await entry('temas').click();
  await entry('viejos').click();
  await entry('Uno.mudio').click();
  await expect(page).toHaveTitle('mudio · Uno');
  await expect(step(page, 3)).toHaveAttribute('aria-pressed', 'true');

  await files(page, 'Nuevo').click();
  await expect(page).toHaveTitle('mudio');
  await page.evaluate(() => void dispatchEvent(new CustomEvent('desktop-open', { detail: { name: 'Uno.mudio', path: '/casa/temas/viejos/Uno.mudio' } })));
  await expect(page).toHaveTitle('mudio · Uno');
});

test.describe('en Android', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36' });

  test('lo que en un navegador se descargaría, la aplicación lo deja en las descargas', async ({ page }) => {
    const { disk, times } = await start(page, true);
    const tape = () => page.locator('#record').click().then(() => page.getByRole('button', { name: /lo que suena/ }).click());
    await tape();
    await expect(page.locator('#record')).toHaveClass(/taping/);
    await page.waitForTimeout(500);
    await tape();
    await expect(page.locator('#record')).not.toHaveClass(/taping/);
    await expect.poll(() => times('file_download').length).toBe(1);
    const [[name, bytes]] = [...disk];
    expect(name).toBe('Sin título.wav');
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
  });

  test('se guarda con el selector del sistema, y se avisa de cuándo suena', async ({ page }) => {
    const { disk, user, times } = await start(page, true);
    user.picks = 'content://documentos/tree/Temas/Mi canción.mudio';
    await page.keyboard.press('Control+s');
    await expect(page).toHaveTitle('mudio · Mi canción');
    const song = Buffer.from(disk.get(user.picks)!);
    expect(song.subarray(0, 2).toString()).toBe('PK');
    await page.keyboard.press('Control+o');
    await expect.poll(() => times('file_read').length).toBeGreaterThan(0);

    await page.locator('#play').click();
    await expect.poll(() => times('playing').map((a) => a.args.on)).toEqual([true]);
    await page.locator('#play').click();
    await expect.poll(() => times('playing').map((a) => a.args.on)).toEqual([true, false]);
  });

  test('«atrás» cierra el menú, luego la ventana, y después ya no hay nada suyo', async ({ page }) => {
    const { times } = await start(page, true);
    const back = () => page.evaluate(() => dispatchEvent(new Event('desktop-back', { cancelable: true })));
    await page.keyboard.press('Control+e');
    await expect(page.locator('.window')).toHaveCount(1);
    await page.locator('.channel .name').first().click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    expect(await back()).toBe(false);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('.window')).toHaveCount(1);
    expect(await back()).toBe(false);
    await expect(page.locator('.window')).toHaveCount(0);
    expect(await back()).toBe(true);
    // A pantalla completa, lo primero es salir de ella.
    await page.evaluate(() => document.querySelector('#workspace')!.requestFullscreen());
    expect(await back()).toBe(false);
    await expect.poll(() => times('full_screen').map((a) => a.args.on)).toEqual([true, false]);
  });

  test('lo exportado se puede pasar a otra aplicación', async ({ page }) => {
    const { user } = await start(page, true);
    Object.assign(user, { picks: 'content://documentos/tree/Temas/Tema.wav', shares: [] });
    await page.keyboard.press('Control+e');
    await page.getByRole('button', { name: 'Exportar', exact: true }).last().click();
    await page.getByRole('button', { name: 'Compartir' }).click();
    await expect.poll(() => user.shares).toEqual(['Tema.wav']);
  });
});
