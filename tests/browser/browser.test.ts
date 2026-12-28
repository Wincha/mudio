import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { test } from './files.ts';
import { environmentHas } from './stored.ts';

const panel = (page: Page) => page.locator('.browser');
const names = (page: Page) => page.locator('.channel .name').allTextContents();
const entry = (page: Page, name: string) => panel(page).locator('.entry', { hasText: name });
const plays = (page: Page) => page.evaluate('plays');

/** Carpetas del navegador que hacen de carpetas del usuario, con un sonido y, si se da, una canción. */
async function folders(page: Page, song?: number[]) {
  await page.evaluate(async ({ sound, song }) => {
    const root = await navigator.storage.getDirectory();
    const write = async (dir: FileSystemDirectoryHandle, name: string, bytes: number[]) => {
      const file = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await file.write(new Uint8Array(bytes));
      await file.close();
    };
    const sounds = await root.getDirectoryHandle('Mis sonidos', { create: true });
    await write(await sounds.getDirectoryHandle('Ondas', { create: true }), 'seno.wav', sound);
    const songs = await root.getDirectoryHandle('Temas', { create: true });
    if (song) await write(songs, 'uno.mudio', song);
    Object.assign(window, { showDirectoryPicker: async ({ id }: { id: string }) => root.getDirectoryHandle(id === 'songs' ? 'Temas' : 'Mis sonidos') });
  }, { sound: [...await readFile('tests/fixtures/sine.wav')], song });
}
async function openFolder(page: Page) {
  await folders(page);
  await page.locator('#open-browser').click();
  await panel(page).getByRole('button', { name: 'Añadir carpeta…' }).first().click();
  // Recién añadida se abre sola; las de dentro, al pulsarlas.
  await entry(page, 'Ondas').click();
  await expect(entry(page, 'seno.wav')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { plays: number };
    w.plays = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      w.plays++;
      return start.apply(this, args);
    };
    Reflect.deleteProperty(window, 'showSaveFilePicker');
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('un sonido se escucha al pulsarlo, sin tocar el proyecto', async ({ page }) => {
  await openFolder(page);
  await entry(page, 'seno.wav').click();
  await expect.poll(() => plays(page)).toBe(1);
  // También los de fábrica, y con las flechas.
  await entry(page, 'Sonidos de fábrica').click();
  await entry(page, 'Kick').click();
  await expect.poll(() => plays(page)).toBe(2);
  await page.keyboard.press('ArrowDown');
  await expect(entry(page, 'Clap')).toBeFocused();
  await expect.poll(() => plays(page)).toBe(3);
  expect(await names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  await expect(page).not.toHaveTitle(/^•/);
});

test('arrastrar un sonido a un canal cambia su sample; a otro sitio, añade un canal', async ({ page }) => {
  await openFolder(page);
  const sine = entry(page, 'seno.wav');
  await sine.dragTo(page.locator('.channel').nth(1));
  await expect.poll(() => names(page)).toEqual(['Kick', 'seno', 'Hat', 'Snare']);
  await sine.dragTo(page.locator('#rack-title'));
  await expect.poll(() => names(page)).toEqual(['Kick', 'seno', 'Hat', 'Snare', 'seno']);
  const area = (await page.locator('#workspace').boundingBox())!;
  await sine.dragTo(page.locator('#workspace'), { targetPosition: { x: area.width - 30, y: area.height - 30 } });
  await expect(page.locator('.channel')).toHaveCount(6);
  await expect(page.locator('.drop')).toHaveCount(0);
});

test('el botón carga en el canal elegido y, si ya tiene sample, pregunta', async ({ page }) => {
  await openFolder(page);
  const use = panel(page).getByRole('button', { name: 'Cargar seno.wav en el canal elegido' });
  await expect(use).toHaveAttribute('title', /canal elegido/);
  await page.locator('.channel .select').nth(2).click();
  const choose = async (answer: string) => {
    await use.click();
    await expect(page.locator('.popup')).toContainText('Hat');
    await page.locator('.popup').getByRole('button', { name: answer }).click();
  };
  await choose('Cancelar');
  expect(await names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
  await choose('En un canal nuevo');
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare', 'seno']);
  await page.locator('.channel .select').nth(2).click();
  await choose('Sobrescribir');
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'seno', 'Snare', 'seno']);
  // Vacío, no hay nada que perder.
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Sample', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(6);
  await use.click();
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'seno', 'Snare', 'seno', 'seno']);
  await expect(page.locator('.popup')).toHaveCount(0);
});

test('abre canciones de su carpeta, avisando si hay cambios sin guardar', async ({ page }) => {
  await page.locator('.channel').first().locator('.step').nth(2).click();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Enter');
  const song = [...await readFile(await (await download).path())];
  await folders(page, song);
  await page.locator('#open-browser').click();
  await panel(page).getByRole('button', { name: 'Nuevo', exact: true }).click();
  await expect(page.locator('.step[aria-pressed=true]')).toHaveCount(0);
  await page.locator('.channel').first().locator('.step').nth(5).click();
  await panel(page).getByRole('button', { name: 'Añadir carpeta…' }).last().click();
  await entry(page, 'uno.mudio').click();
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect(page).toHaveTitle('mudio · uno');
  await expect(page.locator('.channel').first().locator('.step').nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.step[aria-pressed=true]')).toHaveCount(1);
});

test('las canciones de las carpetas enseñan su género, que se lee sin abrirlas', async ({ page }) => {
  await page.locator('#open-browser').click();
  await panel(page).getByRole('button', { name: 'Información del proyecto…' }).click();
  const info = page.getByRole('dialog', { name: 'Información del proyecto' });
  await info.getByLabel('Título').fill('Mi tema');
  await info.getByLabel('Género').fill('Techno');
  await info.getByLabel('Género').blur();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Enter');
  const song = [...await readFile(await (await download).path())];
  await folders(page, song);
  await panel(page).getByRole('button', { name: 'Añadir carpeta…' }).last().click();
  await expect(entry(page, 'uno.mudio').locator('.entry-genre')).toHaveText('Techno');
  await expect(entry(page, 'uno.mudio')).toHaveAttribute('title', /uno\.mudio · Mi tema · Techno/);
});

test('las carpetas y el panel abierto se recuerdan, y el rack se aparta y vuelve', async ({ page }) => {
  const rack = async () => (await page.locator('.rack').boundingBox())!.x;
  expect(await rack()).toBe(24);
  await openFolder(page);
  const { width } = (await page.locator('#browser').boundingBox())!;
  expect(await rack()).toBe(24 + width);
  // El entorno se guarda aparte y sin avisar.
  await environmentHas(page, 'Mis sonidos');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(entry(page, 'Mis sonidos')).toBeVisible();
  expect(await rack()).toBe(24 + width);
  // Una ventana que se abra no queda debajo.
  await page.locator('.channel .name').first().click();
  expect((await page.locator('.window').boundingBox())!.x).toBeGreaterThanOrEqual(width);
  await page.keyboard.press('Alt+F8');
  await expect(panel(page)).toBeHidden();
  expect(await rack()).toBe(24);
});

test('en el teléfono tiene su pestaña, y se carga con el botón', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.locator('#tab-browser').click();
  await entry(page, 'Sonidos de fábrica').click();
  await panel(page).getByRole('button', { name: 'Cargar Kick en el canal elegido' }).click();
  await page.locator('.popup').getByRole('button', { name: 'En un canal nuevo' }).click();
  await expect(page.locator('#hint')).toContainText('Kick');
  // Los botones de archivo no se van al bajar por la lista.
  await panel(page).getByRole('button', { name: 'Añadir carpeta…' }).last().scrollIntoViewIfNeeded();
  await expect(panel(page).getByRole('button', { name: 'Guardar', exact: true })).toBeInViewport();
  // Se sigue en el navegador, para cargar más.
  await expect(panel(page)).toBeVisible();
  await page.locator('#tab-rack').click();
  await expect(page.locator('.channel')).toHaveCount(5);
  // Al ensanchar no se queda como ventana.
  await page.locator('#tab-browser').click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.locator('.window')).toHaveCount(0);
});

test('buscar encuentra en todas las carpetas, y los preferidos se guardan', async ({ page }) => {
  await openFolder(page);
  const query = panel(page).getByRole('searchbox', { name: 'Buscar en todas las carpetas' });
  await query.fill('SENO ondas');
  const visible = panel(page).locator('.tree:not([hidden]) .browser-file');
  await expect(visible).toHaveCount(1);
  await visible.hover();
  await visible.getByRole('button', { name: 'Preferido' }).click();
  await environmentHas(page, 'Mis sonidos/Ondas/seno.wav');
  await query.fill('kick');
  // Los sonidos, antes que los instrumentos.
  await expect(visible.first()).toHaveText('Kick');
  await expect(visible.nth(1)).toContainText('Kick Synth');
  await query.fill('zzz');
  await expect(panel(page)).toContainText('Nada con ese nombre');
  await query.press('Escape');
  // Vacío, vuelve el árbol como estaba.
  await expect(entry(page, 'Sonidos de fábrica')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Solo los preferidos' }).click();
  await expect(visible).toHaveCount(1);
  await expect(visible).toContainText('seno.wav');
});

test('soltar varios sonidos a la vez los pone todos, en un solo paso', async ({ page }) => {
  const sound = [...await readFile('tests/fixtures/sine.wav')];
  await page.evaluate((sound) => {
    const data = new DataTransfer();
    for (const name of ['uno.wav', 'dos.wav', 'tres.wav']) data.items.add(new File([new Uint8Array(sound)], name));
    document.getElementById('workspace')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, sound);
  await expect.poll(() => names(page)).toEqual(['Kick', 'Clap', 'Hat', 'Snare', 'uno', 'dos', 'tres']);
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.keyboard.press('Control+z');
  await expect.poll(() => names(page)).toHaveLength(4);
});

/** Muchas canciones en la carpeta, para que haya que bajar. */
async function manySongs(page: Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const songs = await root.getDirectoryHandle('Temas', { create: true });
    for (let i = 10; i < 60; i++) await songs.getFileHandle(`tema ${i}.txt`, { create: true });
    for (let i = 10; i < 60; i++) {
      const file = await (await songs.getFileHandle(`tema ${i}.mid`, { create: true })).createWritable();
      // Un MIDI con una nota: cabecera y una pista.
      await file.write(Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 12, 0, 0x90, 60, 100, 96, 0x80, 60, 64, 0, 0xff, 0x2f, 0]));
      await file.close();
    }
    Object.assign(window, { showDirectoryPicker: async () => songs });
  });
}
const marked = (page: Page) => panel(page).locator('.entry[aria-current=true]').filter({ visible: true });

for (const [where, size] of [['escritorio', { width: 1280, height: 640 }], ['teléfono', { width: 360, height: 640 }]] as const) {
  test(`${where}: al abrir una canción se queda marcada, y el árbol donde estaba`, async ({ page }) => {
    await page.setViewportSize(size);
    await manySongs(page);
    const phone = where === 'teléfono';
    await page.locator(phone ? '#tab-browser' : '#open-browser').click();
    await panel(page).getByRole('button', { name: 'Añadir carpeta…' }).last().click();
    const song = entry(page, 'tema 45.mid');
    await song.scrollIntoViewIfNeeded();
    const before = await song.boundingBox();
    await song.click();
    await expect(page).toHaveTitle('mudio · tema 45');
    if (phone) {
      await expect(panel(page)).toBeHidden();
      await page.locator('#tab-browser').click();
    }
    await expect(marked(page)).toHaveText([/tema 45/]);
    // «Recientes» sale al abrir la primera, y en el teléfono la barra puede crecer una línea.
    await expect.poll(async () => Math.abs((await song.boundingBox())!.y - before!.y)).toBeLessThan(20);
    // Con otra cosa abierta, ya no es la suya.
    await panel(page).getByRole('button', { name: 'Nuevo', exact: true }).click();
    if (phone && !(await panel(page).isVisible())) await page.locator('#tab-browser').click();
    await expect(marked(page)).toHaveCount(0);
  });
}

test('el último sonido tocado se queda marcado, también al plegar su carpeta, y la canción aparte', async ({ page }) => {
  await openFolder(page);
  await entry(page, 'seno.wav').click();
  await expect(marked(page)).toHaveText(['seno.wav']);
  await entry(page, 'Sonidos de fábrica').click();
  await entry(page, 'Kick').click();
  await expect(marked(page)).toHaveText(['Kick']);
  await entry(page, 'Sonidos de fábrica').click();
  await expect(marked(page)).toHaveCount(0);
  await entry(page, 'Sonidos de fábrica').click();
  await expect(marked(page)).toHaveText(['Kick']);
  // Buscando es el mismo.
  await page.getByRole('searchbox').fill('kick');
  await expect(marked(page)).toHaveText(['Kick']);
  await page.getByRole('searchbox').fill('');
  await entry(page, 'Canciones de fábrica').click();
  const demo = panel(page).locator('.browser-file .entry', { has: page.locator('.entry-genre') }).first();
  await demo.click();
  await expect(marked(page)).toHaveCount(2);
  await expect(demo).toHaveAttribute('aria-current', 'true');
});

test('lo que cambie otra pestaña no pliega las carpetas', async ({ page, context }) => {
  await openFolder(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('.channel')).toHaveCount(4);
  await other.locator('#open-browser').click();
  await environmentHas(other, '"browser":false');
  await page.waitForTimeout(500);
  await expect(entry(page, 'seno.wav')).toBeVisible();
});

test('un instrumento de fábrica se elige por lo que es: se oye al pulsarlo y se pone en un canal', async ({ page }) => {
  await page.locator('#open-mixer').click();
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Elegir un sonido…' }).click();
  await entry(page, 'Bajos').click();
  const sub = panel(page).locator('.browser-file', { hasText: 'Sub' }).first();
  await sub.locator('.entry').click();
  // Se oye sin entrar en el proyecto.
  await expect.poll(() => page.locator('.strip .meter-cover').first().evaluate((el) => 1 - new DOMMatrix(getComputedStyle(el).transform).d), { intervals: [50] }).toBeGreaterThan(0.1);
  expect(await names(page)).toHaveLength(4);
  await sub.locator('.use:not(.star)').click();
  await page.getByRole('button', { name: 'En un canal nuevo' }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await expect(page.locator('.channel .name').last()).toHaveText(/Sub/);
  // Otro, encima del mismo: el canal pasa a llamarse como él.
  await page.locator('.channel .name').last().click();
  await entry(page, 'Guitarras').click();
  const clean = panel(page).locator('.branch', { hasText: 'Guitarras' }).last().locator('.browser-file').first();
  const name = await clean.locator('.entry-name').textContent();
  await clean.locator('.use:not(.star)').click();
  await page.getByRole('button', { name: 'Sobrescribir' }).click();
  await expect(page.locator('.channel .name').last()).toHaveText(name!);
  await expect(page.locator('.channel')).toHaveCount(5);
});

test('los instrumentos de fábrica salen al buscar, por su nombre o por lo que son', async ({ page }) => {
  await page.locator('#open-browser').click();
  await page.locator('.browser-query').fill('campanas');
  await expect.poll(() => panel(page).locator('.tree:not([hidden]) .entry').count()).toBeGreaterThan(3);
});
