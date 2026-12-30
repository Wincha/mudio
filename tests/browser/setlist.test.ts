import { expect, test, type Page } from '@playwright/test';
import { writeMidiFile } from '../../src/core/midi/file.ts';

/** Un compás a 240: un segundo. */
const midi = (name: string) => ({
  name: `${name}.mid`, mimeType: 'audio/midi',
  buffer: Buffer.from(writeMidiFile({ title: name, tempos: [{ step: 0, bpm: 240 }], meters: [], parts: [{ name: 'Piano', channel: 0, program: 0, notes: [{ start: 0, length: 4, note: 60, velocity: 100 }] }] })),
});
const box = (page: Page) => page.getByRole('dialog', { name: 'Repertorio' });
const now = (page: Page) => page.locator('.setlist-now strong');
const play = (page: Page) => page.locator('#play');

async function open(page: Page, ...names: string[]): Promise<void> {
  await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  if (await page.locator('#open-browser').isVisible()) await page.locator('#open-browser').click();
  else await page.locator('#tab-browser').click();
  await page.locator('.browser').getByRole('button', { name: 'Repertorio…' }).click();
  await expect(now(page)).toHaveText('Todavía no hay canciones');
  await expect(box(page).getByRole('button', { name: 'Empezar', exact: true })).toBeDisabled();
  const chooser = page.waitForEvent('filechooser');
  await box(page).getByRole('button', { name: 'Añadir canciones…' }).click();
  await (await chooser).setFiles(names.map(midi));
  await expect(page.locator('.setlist-row')).toHaveCount(names.length);
}

/** Las canciones de cada repertorio guardado, el elegido el primero. */
const stored = (page: Page) => page.evaluate(() => new Promise<string[][]>((resolve, reject) => {
  type List = { songs: { name: string }[]; others?: List[] };
  const opening = indexedDB.open('web-studio');
  opening.onerror = () => reject(opening.error);
  opening.onsuccess = () => {
    const reading = opening.result.transaction('session').objectStore('session').get('setlist') as IDBRequest<List | undefined>;
    reading.onerror = () => reject(reading.error);
    reading.onsuccess = () => {
      opening.result.close();
      const list = reading.result;
      resolve(list ? [list, ...list.others ?? []].map((l) => l.songs.map((s) => s.name)) : []);
    };
  };
}));

test('un concierto entero con un pedal: espera, encadena y acaba', async ({ page }) => {
  // Tres canciones con sus pausas, a su velocidad.
  test.setTimeout(60_000);
  await open(page, 'Uno', 'Dos', 'Tres');
  const row = (i: number) => page.locator('.setlist-row').nth(i);
  await expect(row(0).getByRole('button', { name: 'Empieza sola' })).toBeDisabled();
  await row(1).getByRole('button', { name: 'Empieza sola' }).click();
  await expect(row(1).getByRole('button', { name: 'Empieza sola' })).toHaveAttribute('aria-pressed', 'true');
  await box(page).getByRole('button', { name: 'Empezar', exact: true }).click();
  await expect(now(page)).toHaveText('1/3 · Uno');
  await expect(page).toHaveTitle(/Uno/);
  await expect(play(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(box(page)).toContainText('Después, seguida: Dos');

  await page.keyboard.press('PageDown');
  await expect(play(page)).toHaveAttribute('aria-pressed', 'true');
  // Acaba sin dar la vuelta, y la siguiente empieza sola.
  await expect(now(page)).toHaveText('2/3 · Dos', { timeout: 15_000 });
  await expect(play(page)).toHaveAttribute('aria-pressed', 'true');
  // La tercera espera.
  await expect(now(page)).toHaveText('3/3 · Tres', { timeout: 15_000 });
  await expect(play(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(box(page)).toContainText('Es la última');
  await page.keyboard.press('PageDown');
  await expect(play(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(now(page)).toHaveText('Listo para empezar', { timeout: 15_000 });
  await expect(play(page)).toHaveAttribute('aria-pressed', 'false');
});

test('la lista se ordena, se guarda, y abrir otra canción por su cuenta lo termina', async ({ page }) => {
  test.slow();
  await open(page, 'Uno', 'Dos');
  const songs = page.locator('.setlist-song');
  await page.locator('.setlist-row').nth(1).getByRole('button', { name: 'Más' }).click();
  await page.getByRole('menuitem', { name: 'Subir' }).click();
  await expect(songs).toHaveText(['1. Dos', '2. Uno']);
  await box(page).getByRole('button', { name: 'Añadir la abierta' }).click();
  await expect(songs).toHaveText(['1. Dos', '2. Uno', '3. Sin título']);
  await expect.poll(async () => (await stored(page))[0]).toEqual(['Dos', 'Uno', 'Sin título']);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.browser').getByRole('button', { name: 'Repertorio…' }).click();
  await expect(songs).toHaveText(['1. Dos', '2. Uno', '3. Sin título']);

  await songs.nth(1).click();
  await expect(now(page)).toHaveText('2/3 · Uno');
  await expect(songs.nth(1)).toHaveAttribute('aria-current', 'true');
  // Mientras se abre, los pedales no cuentan.
  await expect(box(page).getByRole('button', { name: 'Reproducir' })).toBeVisible();
  await page.keyboard.press('PageUp');
  await expect(now(page)).toHaveText('1/3 · Dos');
  await page.locator('.file-bar').getByRole('button', { name: 'Nuevo', exact: true }).click();
  await expect(now(page)).toHaveText('Listo para empezar');
});

test('en un móvil cabe, y sigue a la vista al cambiar de canción', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, 'Una canción con un nombre larguísimo que no cabe', 'Dos');
  for (const b of await box(page).locator('.tab-setlist button:visible').all()) {
    const at = (await b.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(320);
    expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(24);
  }
  await box(page).getByRole('button', { name: 'Empezar', exact: true }).click();
  await expect(now(page)).toHaveText(/^1\/2/);
  await page.screenshot({ path: 'test-results/z-setlist.png' });
  await page.locator('.setlist-song').nth(1).click();
  await expect(now(page)).toHaveText('2/2 · Dos');
});

test('varios repertorios, cada uno con sus canciones, que se recuerdan', async ({ page }) => {
  test.slow();
  await open(page, 'Uno', 'Dos');
  const chosen = page.locator('.setlist-chosen');
  const songs = page.locator('.setlist-song');
  const pick = async (item: string) => {
    await chosen.click();
    await page.getByRole('menu').getByText(item, { exact: true }).click();
  };
  await expect(chosen).toHaveText('Repertorio 1');
  await pick('Cambiar el nombre');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Dúo');
  await page.keyboard.press('Enter');
  await expect(chosen).toHaveText('Dúo');
  await pick('Duplicar este');
  await expect(chosen).toHaveText('Repertorio 2');
  await expect(songs).toHaveText(['1. Uno', '2. Dos']);
  await pick('Nuevo, vacío');
  await expect(songs).toHaveCount(0);
  await box(page).getByRole('button', { name: 'Añadir la abierta' }).click();
  await expect(songs).toHaveText(['1. Sin título']);
  await pick('Repertorio 2');
  await pick('Eliminar…');
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(chosen).toHaveText('Dúo');
  await chosen.click();
  await expect(page.getByRole('menuitemcheckbox')).toHaveText(['Dúo', 'Repertorio 2']);
  await page.keyboard.press('Escape');
  await expect.poll(() => stored(page)).toEqual([['Uno', 'Dos'], ['Sin título']]);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.browser').getByRole('button', { name: 'Repertorio…' }).click();
  await expect(chosen).toHaveText('Dúo');
  await pick('Repertorio 2');
  await expect(songs).toHaveText(['1. Sin título']);
  await box(page).getByRole('button', { name: 'Empezar', exact: true }).click();
  await expect(chosen).toBeDisabled();
});
