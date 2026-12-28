import { expect, test, type Page } from '@playwright/test';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';

const win = (page: Page) => page.getByRole('dialog', { name: 'Lanzador' });
const pad = (page: Page, name: string) => win(page).locator('.pad', { hasText: name });
const level = async (page: Page) => Number(await page.getByRole('meter').getAttribute('aria-valuenow'));

/** Dos patrones: el bombo en el primero, y la caja en el segundo. Con `clip`, también el charles, de clip de audio. */
async function open(page: Page, clip = false) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  const step = (channel: number, n: number) => page.locator('.channel').nth(channel).getByRole('button', { name: `Paso ${n}`, exact: true });
  await step(0, 1).click();
  await page.locator('#pattern-add').click();
  await step(3, 5).click();
  if (clip) {
    // Abre el playlist al ponerlo.
    await page.locator('.channel .name').nth(2).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Poner en el playlist' }).click();
  } else await page.locator('#open-playlist').click();
  await page.getByRole('button', { name: 'Lanzador', exact: true }).click();
  await expect(win(page)).toBeVisible();
}

test('los patrones entran y salen a compás, y lo tocado pasa al playlist en su propia disposición', async ({ page }) => {
  test.slow();
  await open(page);
  // Compases de dos segundos: lo que espera a salir se tiene que ver también con el equipo cargado.
  await page.locator('#bpm').fill('120');
  await page.locator('#bpm').press('Enter');
  await expect(win(page).locator('.pad')).toHaveCount(2);
  await expect(win(page).getByRole('button', { name: 'Pasar al playlist' })).toBeDisabled();
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => level(page)).toBeGreaterThan(-30);

  // El segundo espera a su compás, y suenan los dos.
  await pad(page, 'Patrón 2').click();
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', 'queued');
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', 'playing');
  // Recién empezado el compás, saldría en el acto, como quien llega algo tarde.
  await page.waitForTimeout(400);
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'leaving');
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', '');
  await win(page).getByRole('button', { name: 'Callar todo' }).click();
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', '');
  await expect.poll(() => level(page)).toBeLessThan(-50);

  await win(page).getByRole('button', { name: 'Pasar al playlist' }).click();
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Disposición' })).toHaveText('En directo');
  const clips = await page.locator('.clip').evaluateAll((all) => all.map((e) => ({ track: Number((e as HTMLElement).dataset.track), start: Number((e as HTMLElement).dataset.start) })));
  const of = (track: number) => clips.filter((c) => c.track === track).map((c) => c.start).sort((a, b) => a - b);
  expect(of(0)[0]).toBe(0);
  expect(of(1)[0]).toBeGreaterThanOrEqual(16);
  expect([...of(0), ...of(1)].every((s) => s % 16 === 0)).toBe(true);
  // Cada vuelta, un clip.
  expect(of(1).length).toBeGreaterThanOrEqual(1);
});

test('las teclas lanzan los botones, y los mandos que se mueven pasan al playlist con lo tocado', async ({ page }) => {
  await open(page);
  await expect(pad(page, 'Patrón 1').locator('kbd')).toHaveText('1');
  await page.keyboard.press('1');
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  const volume = page.locator('.channel').first().getByRole('slider', { name: 'Volumen' });
  await page.waitForTimeout(500);
  await volume.focus();
  const before = Number(await volume.getAttribute('aria-valuenow'));
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(1200);
  // En directo, el mando se queda donde se deja.
  await expect(volume).toHaveAttribute('aria-valuenow', String(before - 5));
  await expect(volume).not.toHaveAttribute('data-moves', '');
  await win(page).getByRole('button', { name: 'Pasar al playlist' }).click();
  await expect(page.getByRole('button', { name: 'Disposición' })).toHaveText('En directo');
  await expect(volume).toHaveAttribute('data-moves', '');
  // Con el playlist delante, las letras y los números son suyos.
  await page.getByRole('dialog', { name: 'Playlist' }).locator('.window-title').click({ position: { x: 60, y: 8 } });
  await page.keyboard.press('1');
  await page.waitForTimeout(200);
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
});

test('mientras se lanza no se graba, parar lo calla todo, y reproducir vuelve a lo de siempre', async ({ page }) => {
  await open(page);
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  await page.keyboard.press('Alt+R');
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#hint')).toContainText('En directo ya queda todo apuntado');
  await page.locator('#stop').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', '');
  await page.locator('#play').click();
  await expect(page.locator('.step.now')).not.toHaveCount(0);
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', '');
});

test('un clip de audio se lanza como un patrón, y calla al pararlo', async ({ page }) => {
  await open(page, true);
  await expect(win(page).locator('.pad')).toHaveCount(3);
  const hat = pad(page, 'Hat');
  await hat.click();
  await expect(hat).toHaveAttribute('data-state', 'playing');
  await expect.poll(() => level(page)).toBeGreaterThan(-40);
  await hat.click();
  await expect(hat).toHaveAttribute('data-state', '');
  await expect.poll(() => level(page)).toBeLessThan(-50);
  // Lo tocado, con sus vueltas de un tiempo como poco.
  await win(page).getByRole('button', { name: 'Pasar al playlist' }).click();
  const starts = await page.locator('.clip.audio').evaluateAll((all) => all.map((e) => Number((e as HTMLElement).dataset.start)));
  expect(starts.length).toBeGreaterThan(1);
  expect(starts.every((s) => s % 4 === 0)).toBe(true);
});

test('con los pads MIDI, las notas de un equipo lanzan los botones por orden', async ({ page }) => {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Pads');`);
  await open(page);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  const settings = page.getByRole('dialog', { name: 'Configuración' });
  await settings.locator('.midi').getByRole('button', { name: 'Conectar' }).click();
  await expect(settings.locator('.midi-device')).toHaveText(['Pads']);
  await settings.getByRole('button', { name: 'Cerrar' }).click();
  const hit = (note: number) => page.evaluate((note) => (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.play('Pads', 0x99, note, 100), note);
  // Sin la opción, las notas son notas.
  await hit(37);
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', '');
  await win(page).getByRole('button', { name: 'Pads MIDI' }).click();
  await expect(pad(page, 'Patrón 2').locator('i')).toBeVisible();
  await hit(37);
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', 'playing');
  await hit(37);
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', '');
});

/** Con un equipo de pads conectado, que se queda al recargar. */
async function connectPads(page: Page) {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Pads');`);
  await open(page);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  const settings = page.getByRole('dialog', { name: 'Configuración' });
  await settings.locator('.midi').getByRole('button', { name: 'Conectar' }).click();
  await expect(settings.locator('.midi-device')).toHaveText(['Pads']);
  await settings.getByRole('button', { name: 'Cerrar' }).click();
}
const midi = (page: Page, what: 'plug' | 'unplug' | 'play', ...data: number[]) => page.evaluate(([what, data]) => {
  const { fakeMidi } = window as unknown as { fakeMidi: FakeMidi };
  if (what === 'play') fakeMidi.play('Pads', ...data);
  else fakeMidi[what]('Pads');
}, [what, data] as const);

test('al volver a abrir, los pads y cada cuánto entran siguen como se dejaron, y en directo se pregunta antes de salir', async ({ page }) => {
  await connectPads(page);
  await win(page).getByRole('button', { name: 'Pads MIDI' }).click();
  await win(page).getByRole('button', { name: 'Entran cada' }).click();
  await page.getByText('4 compases', { exact: true }).click();
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.type());
    void d.accept();
  });
  await midi(page, 'play', 0x99, 36, 100);
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  // El navegador solo pregunta si se ha tocado la página.
  await win(page).locator('.launch-name').first().click();
  await page.reload();
  expect(asked).toEqual(['beforeunload']);

  await win(page).getByRole('tab').last().click();
  await expect(win(page).getByRole('button', { name: 'Pads MIDI' })).toHaveAttribute('aria-pressed', 'true');
  await expect(win(page).locator('.launch-tools')).toContainText('4 compases');
  await midi(page, 'play', 0x99, 37, 100);
  await expect(pad(page, 'Patrón 2')).toHaveAttribute('data-state', 'playing');
  // Parado no hay nada que perder.
  await page.locator('#stop').click();
  await page.reload();
  expect(asked).toHaveLength(1);
});

test('si se suelta el equipo lo dice, y también cuando vuelve', async ({ page }) => {
  await connectPads(page);
  await midi(page, 'unplug');
  await expect(page.locator('.notice', { hasText: '«Pads»' })).toContainText('desconectado');
  await midi(page, 'plug');
  await expect(page.locator('#hint')).toContainText('«Pads» vuelve a estar conectado');
});

test('las escenas se lanzan con Mayús y su número, y con un pad enlazado', async ({ page }) => {
  await connectPads(page);
  const playlist = page.getByRole('dialog', { name: 'Playlist' });
  await playlist.locator('.window-title, header').first().click();
  const lanes = (await playlist.locator('.lanes').boundingBox())!;
  // Los dos patrones, en el primer compás, y un marcador ahí.
  for (const [i, name] of ['Patrón 1', 'Patrón 2'].entries()) {
    await playlist.getByRole('button', { name, exact: true }).first().click();
    const row = await playlist.locator('.lanes').evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--row')));
    await page.mouse.click(lanes.x + 4, lanes.y + (i + 0.5) * row);
  }
  await expect(playlist.locator('.clip')).toHaveCount(2);
  const ruler = (await playlist.locator('.ruler').boundingBox())!;
  await page.mouse.click(lanes.x + 3, ruler.y + 8, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Añadir marcador' }).click();
  await page.getByLabel('Nombre').fill('Subida');
  await page.getByRole('button', { name: 'Aceptar' }).click();

  const scene = win(page).locator('.launch-scenes').getByRole('button', { name: 'Subida' });
  // Delante: con el playlist, los números son suyos.
  await playlist.getByRole('button', { name: 'Lanzador', exact: true }).click();
  await page.keyboard.press('Shift+Digit1');
  for (const name of ['Patrón 1', 'Patrón 2']) await expect(pad(page, name)).toHaveAttribute('data-state', 'playing');
  await page.locator('#stop').click();

  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  const settings = page.getByRole('dialog', { name: 'Configuración' });
  await settings.getByRole('button', { name: 'Enlazar mandos' }).click();
  await scene.click();
  await midi(page, 'play', 0x90, 60, 100);
  await expect(page.locator('.link-bar')).toContainText('Escena 1');
  await page.getByRole('button', { name: 'Terminar' }).click();
  await midi(page, 'play', 0x80, 60, 0);
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', '');
  await midi(page, 'play', 0x90, 60, 100);
  for (const name of ['Patrón 1', 'Patrón 2']) await expect(pad(page, name)).toHaveAttribute('data-state', 'playing');
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`el lanzador cabe en ${width} × ${height}`, async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await page.setViewportSize({ width, height });
    await page.locator('#tab-playlist').click();
    await page.getByRole('button', { name: 'Lanzador', exact: true }).click();
    for (const control of [pad(page, 'Patrón 1'), win(page).getByRole('button', { name: 'Callar todo' }), win(page).getByRole('button', { name: 'Pasar al playlist' }), win(page).getByRole('button', { name: 'Pads MIDI' })]) {
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
  });
}

test('foto', async ({ page }) => {
  test.skip(!process.env.SHOT, 'Solo a mano');
  await open(page);
  await pad(page, 'Patrón 1').click();
  await expect(pad(page, 'Patrón 1')).toHaveAttribute('data-state', 'playing');
  await page.screenshot({ path: process.env.SHOT });
});
