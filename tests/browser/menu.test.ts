import { expect, test, type Page } from '@playwright/test';
import { saved } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await expect(page.locator('.channel')).toHaveCount(4);
});

const row = (page: Page, i: number) => page.locator('.channel').nth(i);
const names = (page: Page) => page.locator('.channel .name').allTextContents();
const on = async (page: Page, i: number) =>
  (await row(page, i).locator('.step').evaluateAll((s) => s.map((b) => b.getAttribute('aria-pressed') === 'true')))
    .flatMap((v, k) => (v ? [k] : []));

async function choose(page: Page, i: number, item: string) {
  await row(page, i).locator('.name').click({ button: 'right' });
  await page.getByRole('menu').getByText(item, { exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

test('el menú rellena, rota, corta, copia y pega pasos', async ({ page }) => {
  await row(page, 0).locator('.name').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Pegar pasos' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  await choose(page, 0, 'Rellenar cada 4 pasos');
  expect(await on(page, 0)).toEqual([0, 4, 8, 12]);
  await choose(page, 0, 'Rotar a la izquierda');
  expect(await on(page, 0)).toEqual([3, 7, 11, 15]);
  await page.keyboard.press('Control+Shift+ArrowRight');
  expect(await on(page, 0)).toEqual([0, 4, 8, 12]);
  await choose(page, 0, 'Copiar pasos');
  await choose(page, 1, 'Pegar pasos');
  expect(await on(page, 1)).toEqual([0, 4, 8, 12]);
  await choose(page, 0, 'Cortar pasos');
  expect(await on(page, 0)).toEqual([]);
  expect(await on(page, 1)).toEqual([0, 4, 8, 12]);
});

test('el menú clona con los ajustes y sin pasos, y elimina tras confirmar', async ({ page }) => {
  await choose(page, 0, 'Rellenar cada 2 pasos');
  const volume = (i: number) => row(page, i).getByRole('slider', { name: 'Volumen' });
  await volume(0).focus();
  await page.keyboard.press('ArrowUp');
  await choose(page, 0, 'Clonar');
  await expect.poll(() => names(page)).toEqual(['Kick', 'Kick', 'Clap', 'Hat', 'Snare']);
  await expect(volume(1)).toHaveAttribute('aria-valuenow', '79');
  expect(await on(page, 1)).toEqual([]);

  await row(page, 2).locator('.name').click();
  await expect(page.getByRole('dialog', { name: 'Clap' })).toBeVisible();
  await choose(page, 2, 'Eliminar…');
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await choose(page, 2, 'Eliminar…');
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  expect(await names(page)).toEqual(['Kick', 'Kick', 'Hat', 'Snare']);
  await expect(page.locator('.window')).toHaveCount(0);
});

test('el «+» ofrece un canal de sample, que empieza vacío y se carga desde su ventana, que ya está abierta', async ({ page }) => {
  for (let i = 0; i < 4; i++) {
    await choose(page, 0, 'Eliminar…');
    await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  }
  await expect(page.locator('.channel')).toHaveCount(0);
  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'Añadir canal' }).click();
  // Con su cabecera, para que se sepa de qué es.
  await expect(page.getByRole('menu').locator('strong')).toHaveText('Añadir canal');
  await page.getByRole('menuitem', { name: 'Sample', exact: true }).click();
  await expect.poll(() => names(page)).toEqual(['Sample']);
  // Vacío no es lo mismo que le falte algo.
  await expect(row(page, 0)).toHaveClass(/empty/);
  await expect(row(page, 0)).not.toHaveClass(/missing/);
  await expect(page.locator('.window')).toContainText('Vacío');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.window').getByText('Cargar…').click();
  await (await chooser).setFiles('tests/fixtures/sine.wav');
  await expect.poll(() => names(page)).toEqual(['sine']);
  await expect(row(page, 0)).not.toHaveClass(/empty/);
  await expect(page.locator('.window')).not.toContainText('Vacío');

  await row(page, 0).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Insertar canal…' }).click();
  await page.getByRole('menuitem', { name: 'Sample', exact: true }).click();
  await expect.poll(() => names(page)).toEqual(['Sample', 'sine']);
  await expect(page.getByRole('dialog', { name: 'Sample', exact: true })).toContainText('Vacío');
  // Al recargar sigue vacío, sin contar como un sample que falta.
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect.poll(() => names(page)).toEqual(['Sample', 'sine']);
  await expect(row(page, 0)).toHaveClass(/empty/);
  await expect(page.locator('.channel.missing')).toHaveCount(0);
  // Deshacer la carga lo deja vacío otra vez.
  const again = page.waitForEvent('filechooser');
  await choose(page, 0, 'Cargar sample…');
  await (await again).setFiles('tests/fixtures/sine.wav');
  await expect.poll(() => names(page)).toEqual(['sine', 'sine']);
  await page.keyboard.press('Control+z');
  await expect(row(page, 0)).toHaveClass(/empty/);
});

test('renombrar y dar color se ve en la fila y en la ventana', async ({ page }) => {
  await row(page, 0).locator('.name').click();
  const before = await row(page, 0).locator('.name').evaluate((e) => getComputedStyle(e).backgroundImage);
  await choose(page, 0, 'Renombrar y color…');
  await page.getByLabel('Nombre').fill('Bombo');
  await page.getByLabel('Color').fill('#ff8800');
  await page.getByRole('button', { name: 'Aceptar' }).click();
  await expect(row(page, 0).locator('.name')).toHaveText('Bombo');
  await expect(page.getByRole('dialog', { name: 'Bombo' })).toBeVisible();
  expect(await row(page, 0).locator('.name').evaluate((e) => getComputedStyle(e).backgroundImage)).not.toBe(before);
});

test('el menú no se sale de la pantalla y se cierra al pulsar fuera', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 300 });
  await row(page, 3).locator('.name').click({ button: 'right' });
  const box = (await page.getByRole('menu').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(600);
  expect(box.y + box.height).toBeLessThanOrEqual(300);
  await page.mouse.click(5, 5);
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('con «Cortarse a sí mismo» cada paso apaga el anterior', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Transport, synthSample } = window.studio;
    const render = async (cutSelf: boolean) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const transport = new Transport(ctx, 150);
      const c = await Channel.create(ctx, 'P', synthSample(() => 0.25, 1), ctx.destination);
      c.volume = 1;
      c.setParams({ cutSelf });
      c.setStep(0, true);
      c.setStep(2, true);
      transport.play();
      c.follow(transport.segment);
      await c.flush();
      const x = (await ctx.startRendering()).getChannelData(0);
      const start = Math.round(transport.segment!.time * 48000);
      return [x[start + 9000], x[start + 11000]];
    };
    return { off: await render(false), on: await render(true) };
  });
  expect(r).toEqual({ off: [0.25, 0.5], on: [0.25, 0.25] });
});

test('el doble clic en un mando y el clic derecho en nodos y asas devuelven su valor de fábrica', async ({ page }) => {
  const volume = row(page, 0).getByRole('slider', { name: 'Volumen' });
  await volume.focus();
  await page.keyboard.press('ArrowUp');
  await volume.dblclick();
  await expect(volume).toHaveAttribute('aria-valuenow', '78');

  await row(page, 0).locator('.name').click();
  const win = page.locator('.window');
  const start = win.getByRole('slider', { name: 'Inicio', exact: true });
  await start.focus();
  await page.keyboard.press('ArrowUp');
  await expect(start).not.toHaveAttribute('aria-valuenow', '0');
  await win.locator('.handle.start:not(.loop)').click({ button: 'right' });
  await expect(start).toHaveAttribute('aria-valuenow', '0');

  await win.getByRole('tab', { name: 'Envolvente' }).click();
  const fine = win.getByLabel('Afinado fino');
  await fine.fill('30');
  await fine.click({ button: 'right' });
  await expect(fine).toHaveValue('0');
  const sustain = win.getByRole('slider', { name: 'Sostén' });
  await sustain.focus();
  await page.keyboard.press('ArrowUp');
  await win.locator('.envelope circle').nth(3).click({ button: 'right' });
  await expect(sustain).toHaveAttribute('aria-valuenow', '50');
});

test('la ventana recuerda su sitio, y vuelve a la vista si quedó fuera', async ({ page }) => {
  const name = row(page, 0).locator('.name');
  const win = page.getByRole('dialog', { name: 'Kick' });
  const drag = async (dx: number, dy: number) => {
    const t = (await win.locator('.window-title').boundingBox())!;
    await page.mouse.move(t.x + 200, t.y + 10);
    await page.mouse.down();
    await page.mouse.move(t.x + 200 + dx, t.y + 10 + dy, { steps: 3 });
    await page.mouse.up();
  };
  const visible = async () => {
    const t = (await win.locator('.window-title').boundingBox())!;
    const v = page.viewportSize()!;
    return t.x < v.width - 70 && t.x + t.width > 70 && t.y >= 0 && t.y + t.height <= v.height;
  };
  await name.click();
  await drag(60, 45);
  const moved = (await win.boundingBox())!;
  await name.click();
  await expect(win).toHaveCount(0);
  await name.click();
  const again = (await win.boundingBox())!;
  expect([again.x, again.y]).toEqual([moved.x, moved.y]);

  // La deja al pie de la página y encoge el navegador: queda fuera.
  const hide = async () => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const t = (await win.locator('.window-title').boundingBox())!;
    await drag(0, 680 - t.y);
    await page.setViewportSize({ width: 1280, height: 500 });
  };
  await hide();
  expect(await visible()).toBe(false);
  await win.getByRole('button', { name: 'Cerrar' }).dispatchEvent('click');
  await name.click();
  expect(await visible()).toBe(true);

  // Abierta pero fuera de la vista: el nombre la trae en vez de cerrarla.
  await hide();
  await name.click();
  await expect(win).toHaveCount(1);
  expect(await visible()).toBe(true);
});

test('un canal recibe las notas de otro: se guarda, se quita al eliminar el otro y deshacer lo devuelve', async ({ page }) => {
  await row(page, 1).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: 'Recibir notas de…' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Kick' }).click();
  await saved(page);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  const from = async (name: string) => {
    await row(page, name === 'Clap' ? (await names(page)).indexOf('Clap') : 0).locator('.name').click({ button: 'right' });
    const on = await page.getByRole('menuitemcheckbox', { name: 'Recibir notas de…' }).getAttribute('aria-checked');
    await page.keyboard.press('Escape');
    return on;
  };
  expect(await from('Clap')).toBe('true');
  await choose(page, 0, 'Eliminar…');
  await page.getByRole('button', { name: 'Eliminar', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(3);
  expect(await from('Clap')).toBe('false');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
  expect(await from('Clap')).toBe('true');
});
