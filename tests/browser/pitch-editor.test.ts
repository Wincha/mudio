import { expect, test, type Page } from '@playwright/test';
import { saved } from './stored.ts';

/** Un wav de 16 bits con notas cantadas: tono, principio y final, en segundos. */
function wav(notes: [number, number, number][], seconds: number): Buffer {
  const rate = 48000;
  const out = Buffer.alloc(44 + seconds * rate * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(out.length - 44, 40);
  for (const [note, start, end] of notes) for (let i = 0; i < (end - start) * rate; i++) {
    const angle = (2 * Math.PI * 440 * 2 ** ((note - 69) / 12) * i) / rate;
    const fade = Math.min(1, i / 400, ((end - start) * rate - i) / 400);
    out.writeInt16LE(Math.round(6000 * fade * (Math.sin(angle) + 0.5 * Math.sin(2 * angle) + 0.3 * Math.sin(3 * angle))), 44 + 2 * (Math.round(start * rate) + i));
  }
  return out;
}
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Editor de tono/ });
async function open(page: Page): Promise<void> {
  await page.locator('.channel .name').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Editar el tono…' }).click();
  await expect(dialog(page).locator('.retune-status')).toHaveText('Notas: 2');
}
async function start(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('.channel .name').first().click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  // Un Do algo bajo y un Mi algo alto.
  await (await chooser).setFiles({ name: 'voz.wav', mimeType: 'audio/wav', buffer: wav([[59.6, 0.1, 0.9], [64.3, 1.1, 1.9]], 2) });
  await expect(page.locator('.channel .name').first()).toHaveText('voz');
}

test('exportado y en vivo, cada nota suena donde se la ha llevado, y una vez sola', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const sample = async () => synthSample((i) => 0.3 * Math.sin(2 * Math.PI * 220 * i / 48000) + 0.1 * Math.sin(2 * Math.PI * 440 * i / 48000), 2);
    const state = defaultProject();
    const [c] = state.channels;
    Object.assign(c, { volume: 1, tuned: [{ start: 0, end: 1, pitch: 57, to: 59, keep: 1 }, { start: 1.2, end: 2, pitch: 57, to: 57, keep: 1 }] });
    state.patterns[0].notes = { [c.id]: [[0, 0, 60, 0, 0.78, 0]] };
    const { channels: [x] } = await renderProject(state, sample, { pattern: 1, ending: 'tail', sampleRate: 48000 });
    const hz = (from: number, to: number) => {
      let n = 0;
      for (let i = from * 48000; i < to * 48000; i++) if (x[i - 1] < 0 && x[i] >= 0) n++;
      return n / (to - from);
    };
    return [hz(0.25, 0.75), hz(1.3, 1.8)];
  });
  expect(Math.abs(r[0] - 220 * 2 ** (2 / 12))).toBeLessThan(4);
  expect(Math.abs(r[1] - 220)).toBeLessThan(3);
});

test('enseña las notas de una voz, las lleva a la escala, se deshace de una vez y se guarda', async ({ page }) => {
  await start(page);
  await open(page);
  const win = dialog(page);
  const status = win.locator('.retune-status');
  await win.locator('.retune-view').focus();
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText(/^C5 −(39|40|41) → C5 −(39|40|41)$/);
  await page.keyboard.press('Control+a');
  await expect(status).toHaveText('Notas elegidas: 2');
  await win.getByRole('button', { name: 'Llevar a la escala' }).click();
  await page.keyboard.press('ArrowRight');
  await win.locator('.retune-view').focus();
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText(/^E5 \+(29|30|31) → E5$/);
  await page.keyboard.press('ArrowUp');
  await expect(status).toHaveText(/→ F5$/);
  await win.getByRole('button', { name: 'Aceptar' }).click();
  await expect(win).toHaveCount(0);
  await saved(page);
  await page.reload();
  await open(page);
  await win.locator('.retune-view').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText(/→ F5$/);
  // «Cancelar» quita lo de esta vez.
  await page.keyboard.press('ArrowDown');
  await expect(status).toHaveText(/→ E5$/);
  await win.getByRole('button', { name: 'Cancelar' }).click();
  await open(page);
  await win.locator('.retune-view').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText(/→ F5$/);
});

test('se arrastra una nota, se corta, se junta, se escucha y se deshace en un paso', async ({ page }) => {
  await start(page);
  await saved(page);
  await open(page);
  const win = dialog(page);
  const view = win.locator('.retune-view');
  const status = win.locator('.retune-status');
  const box = (await view.boundingBox())!;
  // De 59,6 a 64,3 caben en 14 filas, con la mitad en el centro: la primera nota, a un cuarto del ancho.
  const top = Math.ceil((59.6 + 64.3 + 14) / 2);
  const row = box.height / 14;
  const at = { x: box.x + box.width * 0.25, y: box.y + (top - 59.6) * row };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(status).toHaveText(/^C5 −\d+ → C5 −\d+$/);
  await page.mouse.move(at.x, at.y - 2 * row, { steps: 4 });
  await expect(status).toHaveText(/→ D5$/);
  await page.mouse.up();
  await win.getByRole('button', { name: 'Escuchar' }).click();
  await win.getByRole('button', { name: 'Parar' }).click();
  await expect(win.getByRole('button', { name: 'Escuchar' })).toBeVisible();
  // El menú, en la segunda.
  await view.focus();
  await page.keyboard.press('ArrowRight');
  await win.getByRole('button', { name: 'Restablecer todas' }).click();
  await view.click({ button: 'right', position: { x: box.width * 0.75, y: (top - 64.3) * row } });
  await page.getByRole('menuitem', { name: 'Cortar aquí' }).click();
  // Con algo corregido, Escape solo suelta lo elegido: no se pierde nada.
  await view.focus();
  await page.keyboard.press('Escape');
  await expect(status).toHaveText('Notas: 3');
  await page.keyboard.press('Escape');
  await expect(status).toHaveText('Notas: 3');
  await view.click({ button: 'right', position: { x: box.width * 0.6, y: (top - 64.3) * row } });
  await page.getByRole('menuitem', { name: 'Juntar con la siguiente' }).click();
  await view.click({ position: { x: 3, y: 3 } });
  await expect(status).toHaveText('Notas: 2');
  await win.getByRole('button', { name: 'Llevar a la escala' }).click();
  await win.getByRole('button', { name: 'Aceptar' }).click();
  await saved(page);
  await page.keyboard.press('Control+z');
  await open(page);
  await view.focus();
  await page.keyboard.press('ArrowRight');
  await expect(status).toHaveText(/^C5 −\d+ → C5 −\d+$/);
  // Un sintetizador no tiene voz que corregir.
  await win.getByRole('button', { name: 'Cancelar' }).click();
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel .name').nth(4).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Editar el tono…' })).toBeDisabled();
});

for (const [width, height] of [[320, 640], [700, 330]]) {
  test(`cabe en ${width} × ${height}`, async ({ page }) => {
    await start(page);
    await page.setViewportSize({ width, height });
    await open(page);
    const win = dialog(page);
    const inside = await win.locator('.tab-retune').evaluate((el) => {
      const { left, right } = el.getBoundingClientRect();
      return left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth;
    });
    expect(inside).toBe(true);
    await win.getByRole('button', { name: 'Aceptar' }).scrollIntoViewIfNeeded();
    await expect(win.getByRole('button', { name: 'Aceptar' })).toBeInViewport();
  });
}

test('foto', async ({ page }) => {
  test.skip(!process.env.SHOT);
  await start(page);
  await open(page);
  await dialog(page).locator('.retune-view').press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await dialog(page).screenshot({ path: process.env.SHOT });
});
