import { expect, test, type Page } from '@playwright/test';
import { environmentHas, saved } from './stored.ts';

/**
 * La aplicación en macOS y Linux: su ventana no tiene los selectores de Chromium, y los archivos los da `desktop/src/files.rs`.
 * Aquí el disco es este mapa, y las órdenes contestan lo mismo.
 */
async function start(page: Page) {
  const disk = new Map<string, number[]>();
  const asked: { command: string; args: Record<string, unknown> }[] = [];
  /** Lo que elegirá el usuario; nada, que cancela. */
  const user: { picks?: string } = {};
  const nameOf = (path: string) => path.split('/').pop()!;
  await page.exposeFunction('ask', (command: string, args: { path: string }, body?: number[]) => {
    asked.push({ command, args });
    const file = () => { const f = disk.get(args.path); if (!f) throw new Error('no está'); return f; };
    if (command === 'file_pick' || command === 'folder_pick') return user.picks ? { name: nameOf(user.picks), path: user.picks } : null;
    if (command === 'file_read') return file();
    if (command === 'file_write') return void disk.set(args.path, body!);
    if (command === 'folder_list') {
      const inside = [...disk.keys()].filter((p) => p.startsWith(`${args.path}/`)).map((p) => p.slice(args.path.length + 1).split('/'));
      return [...new Map(inside.map(([name, ...rest]) => [name, { name, folder: rest.length > 0 }])).values()];
    }
  });
  await page.addInitScript(() => {
    for (const x of ['showSaveFilePicker', 'showOpenFilePicker', 'showDirectoryPicker']) Reflect.deleteProperty(window, x);
    const { ask } = window as unknown as { ask(command: string, args: unknown, body?: number[]): Promise<unknown> };
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: async (command: string, args: unknown, options?: { headers: { path: string } }) => {
      if (command === 'audio_open') throw 'solo en Windows';
      if (args instanceof Uint8Array) return ask(command, { path: decodeURIComponent(options!.headers.path) }, [...args]);
      const answer = await ask(command, args ?? {});
      return command === 'file_read' ? new Uint8Array(answer as number[]).buffer : answer;
    } } });
  });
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
