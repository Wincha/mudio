import { expect, test, type Page } from '@playwright/test';
import { snapToBeats } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await expect(page.locator('.channel')).toHaveCount(4);
});

const step = (page: Page, i: number, label: number) =>
  page.locator('.channel').nth(i).getByRole('button', { name: `Paso ${label}`, exact: true });
const pattern = (page: Page) => page.locator('#pattern');
const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });

async function openPlaylist(page: Page) {
  await page.getByRole('button', { name: 'Playlist' }).click();
  const lanes = playlist(page).locator('.lanes');
  await expect(lanes).toBeVisible();
  await snapToBeats(page);
  const box = (await lanes.boundingBox())!;
  const px = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--px')));
  const row = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--row')));
  /** Punto de la pista, en pasos desde el principio. */
  return (at: number, track: number) => [box.x + at * px, box.y + (track + 0.5) * row] as const;
}

const clips = (page: Page) => playlist(page).locator('.clip').evaluateAll((all) => all.map((e) => {
  const { start, length, track } = (e as HTMLElement).dataset;
  return [Number(track), Number(start), Number(length)];
}));

test('crea patrones, cada uno con sus pasos, y cambia entre ellos', async ({ page }) => {
  await step(page, 0, 1).click();
  await page.getByRole('button', { name: 'Patrón nuevo' }).click();
  await expect(pattern(page)).toHaveText('Patrón 2');
  await expect(step(page, 0, 1)).toHaveAttribute('aria-pressed', 'false');
  await step(page, 1, 3).click();
  await page.getByRole('button', { name: 'Patrón anterior' }).click();
  await expect(pattern(page)).toHaveText('Patrón 1');
  await expect(step(page, 0, 1)).toHaveAttribute('aria-pressed', 'true');
  await expect(step(page, 1, 3)).toHaveAttribute('aria-pressed', 'false');

  await pattern(page).click();
  await page.getByRole('menuitemcheckbox', { name: 'Patrón 2' }).click();
  await expect(step(page, 1, 3)).toHaveAttribute('aria-pressed', 'true');
  await pattern(page).click({ button: 'right' });
  await page.getByText('Clonar', { exact: true }).click();
  await expect(pattern(page)).toHaveText('Patrón 3');
  await expect(step(page, 1, 3)).toHaveAttribute('aria-pressed', 'true');
  await pattern(page).click({ button: 'right' });
  await page.getByText('Renombrar y color…').click();
  await page.getByLabel('Nombre').fill('Estribillo');
  await page.keyboard.press('Enter');
  await expect(pattern(page)).toHaveText('Estribillo');
  await pattern(page).click({ button: 'right' });
  await page.getByText('Eliminar…').click();
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(pattern(page)).toHaveText('Patrón 2');
});

test('en el playlist se colocan, mueven, recortan y borran clips', async ({ page }) => {
  await step(page, 0, 1).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(18, 1));
  expect(await clips(page)).toEqual([[1, 16, 16]]);
  // Arrastrando en vacío se repite el patrón uno detrás de otro.
  await page.mouse.move(...at(1, 0));
  await page.mouse.down();
  await page.mouse.move(...at(40, 0), { steps: 10 });
  await page.mouse.up();
  expect(await clips(page)).toEqual([[1, 16, 16], [0, 0, 16], [0, 16, 16], [0, 32, 16]]);
  await page.mouse.move(...at(20, 1));
  await page.mouse.down();
  await page.mouse.move(...at(53, 2), { steps: 5 });
  await page.mouse.up();
  expect((await clips(page))[0]).toEqual([2, 48, 16]);
  // Por el borde derecho cambia la duración.
  await page.mouse.move(...at(63.5, 2));
  await page.mouse.down();
  await page.mouse.move(...at(56, 2), { steps: 5 });
  await page.mouse.up();
  expect((await clips(page))[0]).toEqual([2, 48, 8]);
  await page.mouse.click(...at(20, 0), { button: 'right' });
  expect(await clips(page)).toEqual([[2, 48, 8], [0, 0, 16], [0, 32, 16]]);

  // Cerrar la ventana no pierde nada, y se puede elegir patrón desde su lista.
  await playlist(page).getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('button', { name: 'Playlist' }).click();
  expect(await clips(page)).toHaveLength(3);
  await page.getByRole('button', { name: 'Patrón nuevo' }).first().click();
  await playlist(page).getByRole('button', { name: 'Patrón 1', exact: true }).click();
  await expect(pattern(page)).toHaveText('Patrón 1');
});

test('el modo canción recorre los clips desde donde marque la regla', async ({ page }) => {
  await page.locator('#bpm').fill('400');
  await step(page, 1, 1).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(33, 0));
  await page.getByRole('button', { name: 'Modo canción' }).click();
  await expect(page.getByRole('button', { name: 'Modo canción' })).toHaveAttribute('aria-pressed', 'true');
  const head = () => playlist(page).locator('.playhead').evaluate((e) => Number((e as HTMLElement).dataset.step));
  const [x] = at(24, 0);
  const ruler = (await playlist(page).locator('.ruler').boundingBox())!;
  await page.mouse.click(x, ruler.y + 8);
  expect(await head()).toBe(24);
  await page.keyboard.press('Space');
  await expect.poll(head, { intervals: [20] }).toBeGreaterThan(34);
  await page.keyboard.press('Space');
  // Al parar vuelve a donde empezó.
  await expect.poll(head).toBe(24);
  await page.keyboard.press('l');
  await expect(page.getByRole('button', { name: 'Modo patrón' })).toHaveAttribute('aria-pressed', 'true');
});

test('la canción suena con cada clip en su muestra exacta', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Song, Transport, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 48000 * 3, 48000);
    const transport = new Transport(ctx, 150);
    const song = new Song();
    const c = await Channel.create(ctx, 'P', synthSample((i) => (i < 100 ? 0.5 : 0), 0.01), ctx.destination);
    c.volume = 1;
    song.addChannel(c);
    c.setStep(0, true);
    const first = song.current;
    song.select(song.addPattern());
    c.setStep(2, true);
    song.place(first, 0, 0);
    song.place(song.current, 1, 4);
    song.place(first, 0, 12);
    song.mode = 'song';
    song.rewind();
    transport.play();
    c.follow(transport.segment);
    await c.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    const onsets: number[] = [];
    x.forEach((v, i) => { if (v > 0.1 && !(x[i - 1] > 0.1)) onsets.push(i); });
    return onsets.map((f) => (f - transport.segment!.time * 48000) / 4800);
  });
  expect(r.slice(0, 3)).toEqual([0, 6, 12]);
});

test('el panel de ayuda dice qué es cada botón', async ({ page }) => {
  await page.getByRole('button', { name: 'Playlist' }).hover();
  await expect(page.locator('#hint')).toContainText('Playlist');
  await page.locator('#workspace').hover({ position: { x: 900, y: 500 } });
  await expect(page.locator('#hint')).toBeEmpty();
});

test('cada clip dibuja el sonido que más notas tiene en su patrón', async ({ page }) => {
  for (const i of [1, 9]) await step(page, 0, i).click();
  for (const i of [5, 7, 13]) await step(page, 2, i).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(1, 0));
  const drawn = () => playlist(page).locator('.clip path').evaluateAll((all) =>
    all.map((e) => [...e.getAttribute('d')!.matchAll(/M([\d.]+) /g)].map((m) => Number(m[1])).sort((a, b) => a - b)));
  expect(await drawn()).toEqual([[4, 6, 12]]);
  for (const i of [3, 11]) await step(page, 0, i).dispatchEvent('pointerdown', { button: 0, pointerId: 1 });
  await expect.poll(drawn).toEqual([[0, 2, 8, 10]]);
});
