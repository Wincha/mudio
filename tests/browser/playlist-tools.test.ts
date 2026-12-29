import { expect, test, type Page } from '@playwright/test';
import { reload, saved, snapToBeats } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const step = (page: Page, i: number, label: number) =>
  page.locator('.channel').nth(i).getByRole('button', { name: `Paso ${label}`, exact: true });
const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });
const tool = (page: Page, name: RegExp) => playlist(page).getByRole('group', { name: 'Herramientas' }).getByRole('button', { name });

async function openPlaylist(page: Page) {
  await page.getByRole('button', { name: 'Playlist' }).click();
  const lanes = playlist(page).locator('.lanes');
  await expect(lanes).toBeVisible();
  await snapToBeats(page);
  const box = (await lanes.boundingBox())!;
  const px = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--px')));
  const row = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--row')));
  return (at: number, track: number) => [box.x + at * px, box.y + (track + 0.5) * row] as const;
}

const clips = (page: Page) => playlist(page).locator('.clip').evaluateAll((all) => all.map((e) => {
  const { start, length, track } = (e as HTMLElement).dataset;
  return [Number(track), Number(start), Number(length), e.classList.contains('muted')];
}));

test('las herramientas del playlist silencian y cortan clips, también con sus teclas', async ({ page }) => {
  await step(page, 0, 1).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(1, 0));
  expect(await clips(page)).toEqual([[0, 0, 16, false]]);
  await expect(tool(page, /^Dibujar/)).toHaveAttribute('aria-pressed', 'true');

  // Silenciar: un clic lo calla y otro lo devuelve. No crea nada en un hueco.
  await tool(page, /^Silenciar/).click();
  await expect(tool(page, /^Silenciar/)).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(...at(4, 0));
  expect(await clips(page)).toEqual([[0, 0, 16, true]]);
  await page.mouse.click(...at(4, 2));
  expect(await clips(page)).toEqual([[0, 0, 16, true]]);
  await page.mouse.click(...at(4, 0));
  expect(await clips(page)).toEqual([[0, 0, 16, false]]);

  // Cortar, donde se pulsa, ajustado a la rejilla (un tiempo).
  await tool(page, /^Cortar/).click();
  await page.mouse.click(...at(8.6, 0));
  expect(await clips(page)).toEqual([[0, 0, 8, false], [0, 8, 8, false]]);
  // Cada trozo es un paso del historial.
  await page.keyboard.press('Control+z');
  expect(await clips(page)).toEqual([[0, 0, 16, false]]);
  await page.keyboard.press('Control+y');
  expect(await clips(page)).toEqual([[0, 0, 8, false], [0, 8, 8, false]]);

  // Con el playlist delante, las teclas cambian de herramienta y no tocan notas.
  await playlist(page).locator('.lanes').focus();
  await page.keyboard.press('t');
  await expect(tool(page, /^Silenciar/)).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(...at(12, 0));
  expect(await clips(page)).toEqual([[0, 0, 8, false], [0, 8, 8, true]]);
  await page.keyboard.press('p');
  await expect(tool(page, /^Dibujar/)).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(...at(20, 0));
  expect(await clips(page)).toHaveLength(3);
});

test('cada pista del playlist puede llevar nombre y color', async ({ page }) => {
  await openPlaylist(page);
  const head = playlist(page).locator('.head').nth(2);
  await expect(head).toContainText('Pista 3');
  await head.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Nombre y color…' }).click();
  await page.getByLabel('Nombre').fill('Bajos');
  await page.getByLabel('Color').fill('#336699');
  await page.getByLabel('Nombre').press('Enter');
  await expect(head).toContainText('Bajos');
  await expect(head).toHaveClass(/tinted/);
  await expect(head).toHaveAttribute('style', /--tint: #336699/);
  await page.keyboard.press('Control+z');
  await expect(head).toContainText('Pista 3');
  await page.keyboard.press('Control+y');
  await expect(head).toContainText('Bajos');
  // Se guarda con el proyecto.
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  if (!await playlist(page).isVisible()) await page.getByRole('button', { name: 'Playlist' }).click();
  await expect(playlist(page).locator('.head').nth(2)).toContainText('Bajos');
});

test('un grupo de pistas se pliega: sus clips no se ven, y lo de debajo sube', async ({ page }) => {
  const at = await openPlaylist(page);
  for (const row of [0, 1, 2, 3]) await page.mouse.click(...at(0.5, row));
  await expect(playlist(page).locator('.clip')).toHaveCount(4);
  const head = (n: number) => playlist(page).locator('.head').nth(n);
  for (const n of [1, 2]) {
    await head(n).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Meter en el grupo de la de arriba' }).click();
  }
  await expect(head(2)).toHaveClass(/child/);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await head(0).getByRole('button', { name: 'Plegar el grupo' }).click();
  await expect(head(1)).toBeHidden();
  await expect(playlist(page).locator('.clip')).toHaveCount(2);
  // En la segunda fila está ahora la pista 4: lo que se dibuja ahí va a ella.
  await page.mouse.click(...at(20, 1));
  await expect(playlist(page).locator('.clip')).toHaveCount(3);
  expect((await clips(page)).map(([track]) => track).sort()).toEqual([0, 3, 3]);
  await head(0).getByRole('button', { name: 'Desplegar el grupo' }).click();
  await expect(playlist(page).locator('.clip')).toHaveCount(5);
  await page.keyboard.press('Control+z');
  await expect(playlist(page).locator('.clip')).toHaveCount(3);
});

test('el playlist sigue la reproducción, y se puede dejar de seguir', async ({ page }) => {
  // Más de cinco segundos son de esperar a que se mueva, o a ver que no.
  test.setTimeout(40_000);
  await step(page, 0, 1).click();
  const at = await openPlaylist(page);
  // Varios clips seguidos, arrastrando desde un hueco.
  await page.mouse.move(...at(1, 0));
  await page.mouse.down();
  await page.mouse.move(...at(150, 0), { steps: 10 });
  await page.mouse.up();
  expect((await clips(page)).length).toBeGreaterThan(4);
  const follow = playlist(page).getByRole('button', { name: 'Seguir la reproducción' });
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await playlist(page).getByRole('button', { name: 'Ampliar' }).click();
  await playlist(page).getByRole('button', { name: 'Ampliar' }).click();
  const scroll = playlist(page).locator('.timeline');
  await scroll.evaluate((e) => { e.scrollLeft = 0; });
  await page.locator('#bpm').fill('400');
  await page.locator('#bpm').press('Enter');
  await page.locator('#mode-song').click();

  await page.keyboard.press('Space');
  await expect.poll(() => scroll.evaluate((e) => e.scrollLeft), { timeout: 10000 }).toBeGreaterThan(100);
  await page.keyboard.press('Space');
  // Deslizándose, el cabezal se queda quieto y casi todo lo que se ve es lo que viene.
  await scroll.evaluate((e) => { e.scrollLeft = 0; });
  await page.waitForTimeout(2600);
  await page.keyboard.press('Space');
  await expect.poll(() => scroll.evaluate((e) => e.scrollLeft), { timeout: 10000 }).toBeGreaterThan(150);
  const places = await page.evaluate(async () => {
    const [head, heads, box] = ['.playhead', '.heads', '.timeline'].map((s) => document.querySelector(`.playlist ${s}`)!);
    const all: number[] = [];
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      const from = heads.getBoundingClientRect().right;
      all.push((head.getBoundingClientRect().left - from) / (box.getBoundingClientRect().right - from));
    }
    return all;
  });
  expect(Math.min(...places)).toBeGreaterThan(0.15);
  expect(Math.max(...places)).toBeLessThan(0.3);
  // Y en la lista se enciende el patrón que suena; los clips, no.
  await expect.poll(() => playlist(page).locator('.pick .clip-light').evaluateAll((all) => all.some((e) => Number((e as HTMLElement).style.opacity) > 0)), { intervals: [20] }).toBe(true);
  await expect(playlist(page).locator('.clip .clip-light')).toHaveCount(0);
  await page.keyboard.press('Space');
  await follow.click();
  await page.locator('.menu').getByText('No seguir').click();
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  await scroll.evaluate((e) => { e.scrollLeft = 0; });
  await page.keyboard.press('Space');
  await page.waitForTimeout(2500);
  expect(await scroll.evaluate((e) => e.scrollLeft)).toBe(0);
  await page.keyboard.press('Space');
});

test('un clip se hace único al pulsarlo, y un patrón se parte por canales desde su menú', async ({ page }) => {
  await step(page, 0, 1).click();
  await step(page, 1, 5).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(1, 0));
  await page.mouse.click(...at(17, 0));
  await tool(page, /^Hacer único/).click();
  await page.mouse.click(...at(20, 0));
  await expect(playlist(page).locator('.clip')).toHaveText(['Patrón 1', 'Patrón 2']);
  await expect(page.locator('#hint')).toContainText('«Patrón 2»');
  await playlist(page).locator('.pick').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Partir por canales' }).click();
  await expect(playlist(page).locator('.clip')).toHaveCount(3);
  await expect(playlist(page).locator('.clip', { hasText: 'Clap' })).toHaveAttribute('data-track', '1');
});

test('un clip de patrón estirado se repite, y con su botón deja de hacerlo', async ({ page }) => {
  await step(page, 0, 1).click();
  await step(page, 0, 7).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(1, 0));
  // Del borde hasta el paso 48: tres vueltas.
  const [x, y] = at(16, 0);
  await page.mouse.move(x - 3, y);
  await page.mouse.down();
  await page.mouse.move(at(48, 0)[0] - 3, y, { steps: 5 });
  await page.mouse.up();
  expect(await clips(page)).toEqual([[0, 0, 48, false]]);
  const clip = playlist(page).locator('.clip');
  await expect(clip.locator('.clip-turn')).toHaveCount(2);
  const notes = () => clip.locator('svg path').first().evaluate((p) => p.getAttribute('d')!.match(/M/g)!.length);
  expect(await notes()).toBe(6);
  const button = clip.getByRole('button', { name: /^Repetir el patrón/ });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  if (process.env.SHOT) await playlist(page).screenshot({ path: process.env.SHOT });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  expect(await notes()).toBe(2);
  await expect(clip.locator('.clip-turn')).toHaveCount(0);
  // Cada cambio es un paso del historial, y el clip no se ha movido.
  await page.keyboard.press('Control+z');
  await expect(clip.locator('.clip-turn')).toHaveCount(2);
  expect(await clips(page)).toEqual([[0, 0, 48, false]]);
  // Vuelve igual al recargar.
  await page.waitForTimeout(700);
  await page.reload();
  await expect(playlist(page).locator('.clip-turn')).toHaveCount(2);
});

test('los clips enseñan la onda de lo que suena su patrón, y se puede quitar', async ({ page }) => {
  await step(page, 0, 1).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(1, 0));
  const wave = playlist(page).locator('.clip .pattern-wave path');
  await expect(wave).toHaveCount(1);
  const before = await wave.getAttribute('d');
  // Otro golpe, otra onda. Y al deshacer, la de antes.
  await step(page, 0, 9).click();
  await expect(wave).not.toHaveAttribute('d', before!);
  await page.keyboard.press('Control+z');
  await expect(wave).toHaveAttribute('d', before!);
  const button = playlist(page).getByRole('button', { name: 'Onda de los patrones' });
  // El rack está delante.
  await button.press('Enter');
  await expect(wave).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await saved(page);
  await reload(page);
  await expect(wave).toHaveCount(0);
});

test('los clips elegidos se unen en un patrón, y los patrones se ordenan y se limpian desde su menú', async ({ page }) => {
  await step(page, 0, 1).click();
  const at = await openPlaylist(page);
  await page.mouse.click(...at(1, 0));
  await page.mouse.click(...at(17, 0));
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+g');
  await expect(page.locator('#hint')).toContainText('Unidos en «Patrón 2»');
  expect(await clips(page)).toEqual([[0, 0, 32, false]]);
  // Uno solo no tiene con qué unirse.
  await playlist(page).getByRole('button', { name: 'Unir los clips en un patrón' }).click();
  await expect(page.locator('#hint')).toContainText('Elige varios clips');

  const picks = playlist(page).locator('.pick');
  await expect(picks).toHaveText(['Patrón 1', 'Patrón 2']);
  await picks.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Subir en la lista' }).click();
  await expect(picks).toHaveCount(2);
  await picks.nth(0).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Eliminar los que no se usan…' }).click();
  await expect(page.getByText(/No están en el playlist: .*¿Eliminar\? \(En total: 1\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(picks).toHaveCount(1);
  expect(await clips(page)).toEqual([[0, 0, 32, false]]);
  await page.keyboard.press('Control+z');
  await expect(picks).toHaveCount(2);
});
