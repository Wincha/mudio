import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });

/** Abre el playlist y devuelve cómo llegar a un paso de su regla, arriba (números) o abajo (marcadores). */
async function openRuler(page: Page) {
  await page.getByRole('button', { name: 'Playlist' }).click();
  const ruler = playlist(page).locator('.ruler');
  await expect(ruler).toBeVisible();
  const lanes = playlist(page).locator('.lanes');
  const px = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--px')));
  const lanesBox = (await lanes.boundingBox())!;
  const box = (await ruler.boundingBox())!;
  const row = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--row')));
  return {
    px, at: (step: number) => [lanesBox.x + step * px + 2, box.y + 8] as const,
    /** Un punto de una pista, para dibujar un clip. */
    lane: (step: number, track: number) => [lanesBox.x + step * px + 2, lanesBox.y + (track + 0.5) * row] as const,
  };
}

async function menuAt(page: Page, [x, y]: readonly [number, number], item: string) {
  await page.mouse.click(x, y, { button: 'right' });
  await page.getByRole('menuitem', { name: item }).click();
}

test('en la regla se ponen marcadores, se salta a ellos, se renombran y se quitan, con deshacer', async ({ page }) => {
  const { at } = await openRuler(page);
  await menuAt(page, at(32), 'Añadir marcador');
  await page.getByLabel('Nombre').fill('Estribillo');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  const marker = playlist(page).getByRole('button', { name: 'Estribillo' });
  await expect(marker).toBeVisible();
  const head = () => playlist(page).locator('.playhead').evaluate((e) => Number((e as HTMLElement).dataset.step));
  await marker.click();
  expect(await head()).toBe(32);

  await marker.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Cambiar el nombre' }).click();
  await page.getByLabel('Nombre').fill('Puente');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(playlist(page).getByRole('button', { name: 'Puente' })).toBeVisible();

  await playlist(page).getByRole('button', { name: 'Puente' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Eliminar' }).click();
  await expect(playlist(page).locator('.marker')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(playlist(page).getByRole('button', { name: 'Puente' })).toBeVisible();
});

test('un cambio de compás renumera la regla desde ahí', async ({ page }) => {
  const { at, px } = await openRuler(page);
  await menuAt(page, at(16), 'Cambiar el compás');
  await page.getByRole('menuitemcheckbox', { name: '3/4' }).click();
  await expect(playlist(page).getByRole('button', { name: 'Compás 3/4' })).toBeVisible();
  // El 2 empieza en el paso 16, el 3 en el 28 y el 4 en el 40.
  const lefts = await playlist(page).locator('.ruler > span').evaluateAll((all) =>
    all.slice(0, 4).map((e) => [e.textContent, parseFloat((e as HTMLElement).style.left)]));
  expect(lefts).toEqual([['1', 0], ['2', 16 * px], ['3', 28 * px], ['4', 40 * px]]);
});

test('en 3/4, las líneas, el ajuste a compás y lo que se pega van al compás de la canción, también en el piano roll', async ({ page }) => {
  await page.locator('#open-roll').click();
  const roll = page.getByRole('dialog', { name: /^Piano roll/ });
  const zones = (where: ReturnType<typeof playlist>) => where.locator('.meters i').evaluateAll((all) => all.map((e) =>
    ['--start', '--bar-steps', '--beat-steps'].map((x) => Number((e as HTMLElement).style.getPropertyValue(x)))));
  await expect.poll(() => zones(roll)).toEqual([[0, 16, 4]]);
  const { at, lane } = await openRuler(page);
  await menuAt(page, at(0), 'Cambiar el compás');
  await page.getByRole('menuitemcheckbox', { name: '3/4' }).click();
  await expect.poll(() => zones(playlist(page))).toEqual([[0, 12, 4]]);
  await expect.poll(() => zones(roll)).toEqual([[0, 12, 4]]);
  // Con el ajuste en «Compás», como de fábrica, un clip cae donde empieza el suyo.
  await expect(playlist(page).getByRole('button', { name: 'Ajuste' })).toHaveText('Compás');
  await page.mouse.click(...lane(29, 5));
  const starts = () => playlist(page).locator('.clip').evaluateAll((all) => all.map((e) => Number((e as HTMLElement).style.getPropertyValue('--start'))));
  await expect.poll(starts).toEqual([24]);
  await playlist(page).getByRole('button', { name: 'Cerrar' }).click();

  // Lo copiado se pega en el compás siguiente: el 2 empieza en el paso 12.
  const lanes = roll.locator('.lanes');
  const box = (await lanes.boundingBox())!;
  const top = await roll.locator('.timeline').evaluate((e) => e.getBoundingClientRect().top + 60);
  const px = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--px')));
  await page.mouse.click(box.x + 1.5 * px, top);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(() => roll.locator('.note').evaluateAll((all) => all.map((e) => Number((e as HTMLElement).style.getPropertyValue('--start'))).sort((a, b) => a - b))).toEqual([1, 13]);
});

test('con un bucle, la canción da vueltas solo por su parte', async ({ page }) => {
  await page.locator('#bpm').fill('400');
  const { at, lane } = await openRuler(page);
  // La canción de fábrica dura un compás: un clip más allá la alarga a cuatro.
  await page.mouse.click(...lane(50, 4));
  await page.getByRole('button', { name: 'Modo canción' }).click();
  await menuAt(page, at(16), 'Añadir bucle');
  await menuAt(page, at(32), 'Añadir marcador');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(playlist(page).locator('.loop-region')).toBeVisible();
  const head = () => playlist(page).locator('.playhead').evaluate((e) => Number((e as HTMLElement).dataset.step));
  // Parado, ya enseña que empezará en el bucle.
  await expect.poll(head).toBe(16);
  await page.keyboard.press('Space');
  // A 400, 16 pasos son 0,6 s: en 2 s da más de tres vueltas sin salirse.
  const seen = await page.evaluate(() => new Promise<number[]>((done) => {
    const out: number[] = [];
    const t0 = performance.now();
    const look = () => {
      out.push(Number((document.querySelector('.playlist .playhead') as HTMLElement).dataset.step));
      if (performance.now() - t0 < 2000) requestAnimationFrame(look);
      else done(out);
    };
    look();
  }));
  await page.keyboard.press('Space');
  expect(Math.min(...seen)).toBeGreaterThanOrEqual(16);
  expect(Math.max(...seen)).toBeLessThan(32);
  // Ha vuelto atrás alguna vez: ha dado la vuelta.
  expect(seen.some((s, i) => i > 0 && s < seen[i - 1] - 4)).toBe(true);
  expect(await head()).toBe(16);
});

test('un tramo se elige con Mayús en la regla, se quita con Ctrl+Supr, y se exporta solo', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel').first().getByRole('button', { name: 'Paso 1', exact: true }).click();
  await page.locator('#open-playlist').click();
  const list = page.getByRole('dialog', { name: 'Playlist' });
  const lanes = list.locator('.lanes');
  const px = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--px')));
  const box = (await lanes.boundingBox())!;
  for (const bar of [0, 1, 2]) await page.mouse.click(box.x + (bar * 16 + 2) * px, box.y + 10);
  await page.locator('#mode-song').click();
  const starts = () => list.locator('.clip').evaluateAll((all) => all.map((e) => Number((e as HTMLElement).dataset.start)).sort((a, b) => a - b));
  expect(await starts()).toEqual([0, 16, 32]);

  const ruler = (await list.locator('.ruler').boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + 16 * px, ruler.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 32 * px, ruler.y + 8, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(list.locator('.time-range')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Exportar…' }).or(page.locator('#open-browser')).first().click();
  if (!await page.getByRole('dialog', { name: /^Exportar/ }).isVisible()) await page.locator('.file-bar').getByRole('button', { name: 'Exportar…' }).click();
  const win = page.getByRole('dialog', { name: /^Exportar/ });
  await expect(win.getByRole('button', { name: 'Qué' })).toHaveText('Tramo elegido');
  await expect(win.locator('.export-info')).toContainText('0:02');
  await win.getByRole('button', { name: 'Cerrar' }).click();

  await list.locator('.ruler').click({ button: 'right', position: { x: 20 * px, y: 8 } });
  await page.getByRole('menuitem', { name: 'Repetirlo detrás' }).click();
  expect(await starts()).toEqual([0, 16, 32, 48]);
  await lanes.focus();
  await page.keyboard.press('Control+Delete');
  expect(await starts()).toEqual([0, 16, 32]);
  await expect(list.locator('.time-range')).toBeHidden();
});

test('la regla dice a qué hora suena cada sitio, y uno se lleva a un segundo justo cambiando el tempo', async ({ page }) => {
  const { at } = await openRuler(page);
  // A 130, el tercer compás empieza a los 3,69 s.
  await page.mouse.move(...at(36));
  await page.mouse.move(...at(32));
  await expect(page.locator('#hint')).toContainText('Compás 3 · 0:03.69');
  await menuAt(page, at(32), 'Que suene en el segundo…');
  const when = page.getByLabel('Segundo en el que suena');
  await expect(when).toHaveValue('0:03.69');
  await when.fill('0:01');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(page.locator('#bpm')).toHaveValue('480');
  await menuAt(page, at(32), 'Que suene en el segundo…');
  await when.fill('4,1');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(page.locator('#bpm')).toHaveValue('117.073');
  // Se lee entero.
  expect(await page.locator('#bpm').evaluate((e: HTMLInputElement) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await page.mouse.move(...at(36));
  await page.mouse.move(...at(32));
  await expect(page.locator('#hint')).toContainText('Compás 3 · 0:04.10');

  // Lo que no puede ser, se dice.
  await menuAt(page, at(32), 'Que suene en el segundo…');
  await when.fill('600');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(page.getByRole('alert')).toContainText('0.8 BPM');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#bpm')).toHaveValue('480');

  // El campo también lleva decimales.
  await page.locator('#bpm').fill('124.5');
  await page.locator('#bpm').press('Enter');
  await expect(page.locator('#bpm')).toHaveValue('124.5');
});

test('parar vuelve a donde se había puesto a empezar, y pulsado otra vez, al principio', async ({ page }) => {
  const { at, lane } = await openRuler(page);
  // Una canción de cuatro compases, que empieza en el tercero.
  await page.mouse.click(...lane(0, 0));
  await page.mouse.click(...lane(48, 0));
  await page.locator('#mode-song').click();
  await page.mouse.click(...at(32));
  const head = () => playlist(page).locator('.playhead').evaluate((e) => Number((e as HTMLElement).dataset.step));
  const [play, stop] = [page.locator('#play'), page.locator('#stop')];
  await play.click();
  await expect.poll(head).toBeGreaterThan(32);
  await stop.click();
  await expect.poll(head).toBe(32);
  await stop.click();
  await expect.poll(head).toBe(0);
  await play.click();
  await expect.poll(head).toBeGreaterThan(0);
  expect(await head()).toBeLessThan(16);
  await stop.click();
  // En pausa pasa lo mismo: primero a donde empezó.
  await page.mouse.click(...at(32));
  await play.click();
  await expect.poll(head).toBeGreaterThan(32);
  await play.click();
  await stop.click();
  await expect.poll(head).toBe(32);
  await stop.click();
  await expect.poll(head).toBe(0);
});
