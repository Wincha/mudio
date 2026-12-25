import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const win = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const shown = (page: Page, name: string) => win(page, name).locator('.preset-name');
const channel = (page: Page, n: number) => page.locator('.channel .name').nth(n);
const saved = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
const menu = async (page: Page, window: string, item: string) => {
  await shown(page, window).click();
  await page.getByRole('menu').getByText(item, { exact: true }).click();
};
type Upload = { name: string; mimeType: string; buffer: Buffer };

async function start(page: Page): Promise<void> {
  // Sin ellos se descarga y se elige como en cualquier navegador.
  await page.addInitScript(() => { for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
}
async function addChannel(page: Page, kind: string): Promise<void> {
  const before = await page.locator('.channel').count();
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: kind, exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(before + 1);
  await channel(page, before).click();
  await expect(win(page, kind)).toBeVisible();
}
async function exported(page: Page, window: string): Promise<Upload> {
  const download = page.waitForEvent('download');
  await menu(page, window, 'Exportar preset…');
  const file = await download;
  return { name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer: await readFile(await file.path()) };
}
async function choose(page: Page, file: Upload, open: () => Promise<void>): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles(file);
}
const openIn = (page: Page, window: string, file: Upload) => choose(page, file, () => menu(page, window, 'Abrir preset…'));

test('un canal abre el preset de otro instrumento y pasa a serlo', async ({ page }) => {
  await start(page);
  await addChannel(page, 'Kick Synth');
  await menu(page, 'Kick Synth', 'Gabber');
  const gabber = await exported(page, 'Gabber');
  expect(gabber.name).toBe('Gabber.mdpreset');
  await win(page, 'Gabber').getByRole('button', { name: 'Cerrar' }).click();

  await addChannel(page, '3 Osc');
  await saved(page);
  await openIn(page, '3 Osc', gabber);
  await expect(channel(page, 5)).toHaveText('Gabber');
  await expect(shown(page, 'Gabber')).toHaveText('Gabber');
  await expect(win(page, 'Gabber').getByRole('slider', { name: 'Frecuencia' }).first()).toHaveAttribute('aria-valuetext', '52 Hz · G#2 +13');
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(channel(page, 5)).toHaveText('3 Osc');
  await expect(win(page, '3 Osc').getByRole('group', { name: 'Oscilador 1' })).toBeVisible();
  await expect(shown(page, '3 Osc')).toHaveText('De fábrica');

  // Y un canal de sample, desde su menú.
  await channel(page, 0).click({ button: 'right' });
  await choose(page, gabber, () => page.getByRole('menu').getByText('Abrir preset…', { exact: true }).click());
  await expect(channel(page, 0)).toHaveText('Gabber');
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(channel(page, 0)).toHaveText('Kick');
});

test('el preset de un sample lleva su sonido y sus ajustes a otro proyecto', async ({ page }) => {
  await start(page);
  await channel(page, 1).click();
  const buffer = await readFile('tests/fixtures/sine.wav');
  await win(page, 'Clap').locator('input[type=file]').setInputFiles({ name: 'mi tono.wav', mimeType: 'audio/wav', buffer });
  await expect(channel(page, 1)).toHaveText('mi tono');
  const mine = win(page, 'mi tono');
  await mine.getByRole('slider', { name: 'Inicio', exact: true }).press('ArrowUp');
  const from = (await mine.getByRole('slider', { name: 'Inicio', exact: true }).getAttribute('aria-valuetext'))!;
  await expect(shown(page, 'mi tono')).toHaveText('De fábrica');
  await mine.getByRole('tab').nth(1).click();
  await mine.getByRole('button', { name: 'Envolvente de volumen' }).click();
  await expect(shown(page, 'mi tono')).toHaveText('De fábrica *');
  const preset = await exported(page, 'mi tono');
  expect(preset.name).toBe('mi tono.mdpreset');

  await saved(page);
  await page.evaluate(() => new Promise((done) => { indexedDB.open('web-studio').onsuccess = (e) => {
    const db = (e.target as IDBOpenDBRequest).result;
    const t = db.transaction('session', 'readwrite');
    t.objectStore('session').clear();
    t.oncomplete = done;
  }; }));
  await page.reload();
  await expect(channel(page, 1)).toHaveText('Clap');
  await addChannel(page, 'Kick Synth');
  await openIn(page, 'Kick Synth', preset);
  await expect(channel(page, 4)).toHaveText('mi tono');
  await expect(win(page, 'mi tono').getByRole('slider', { name: 'Inicio', exact: true })).toHaveAttribute('aria-valuetext', from);
  await expect(page.locator('.channel').nth(4)).not.toHaveClass(/missing|empty/);
  await win(page, 'mi tono').getByRole('tab').nth(1).click();
  await expect(win(page, 'mi tono').getByRole('button', { name: 'Envolvente de volumen' })).toHaveAttribute('aria-pressed', 'true');
});

test('una ranura abre el preset de cualquier efecto, y dice dónde van los que no son suyos', async ({ page }) => {
  await start(page);
  await addChannel(page, 'Kick Synth');
  const kick = await exported(page, 'Kick Synth');
  await win(page, 'Kick Synth').getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('#open-mixer').click();
  const slot = page.locator('.slot .slot-name');
  await slot.first().click();
  await page.getByRole('menu').getByText('Reverb', { exact: true }).click();
  await menu(page, 'Reverb', 'Catedral');
  const cathedral = await exported(page, 'Reverb');
  await win(page, 'Reverb').getByRole('button', { name: 'Cerrar' }).click();

  // En una vacía, desde su menú.
  await slot.nth(1).click();
  await choose(page, cathedral, () => page.getByRole('menu').getByText('Abrir preset…', { exact: true }).click());
  await expect(slot.nth(1)).toHaveText('Reverb');
  await expect(shown(page, 'Reverb')).toHaveText('Catedral');
  await win(page, 'Reverb').getByRole('button', { name: 'Cerrar' }).click();

  // En un efecto distinto, que pasa a ser ese.
  await slot.nth(2).click();
  await page.getByRole('menu').getByText('Delay', { exact: true }).click();
  await openIn(page, 'Delay', cathedral);
  await expect(slot.nth(2)).toHaveText('Reverb');
  await expect(win(page, 'Delay')).toHaveCount(0);
  await expect(win(page, 'Reverb').getByRole('slider', { name: 'Duración' })).toHaveAttribute('aria-valuetext', '7 s');

  await openIn(page, 'Reverb', kick);
  await expect(page.locator('#hint')).toContainText('ábrelo en un canal');
  await openIn(page, 'Reverb', { ...kick, name: 'roto.mdpreset', buffer: Buffer.from('nada') });
  await expect(page.locator('#hint')).toContainText('roto.mdpreset');
  await expect(slot.nth(2)).toHaveText('Reverb');
  await win(page, 'Reverb').getByRole('button', { name: 'Cerrar' }).click();
  await win(page, 'Mixer').getByRole('button', { name: 'Cerrar' }).click();
  await channel(page, 0).click({ button: 'right' });
  await choose(page, cathedral, () => page.getByRole('menu').getByText('Abrir preset…', { exact: true }).click());
  await expect(page.locator('#hint')).toContainText('mezclador');
  await expect(channel(page, 0)).toHaveText('Kick');
});

test('un preset se puede soltar en el rack: crea su canal', async ({ page }) => {
  await start(page);
  await addChannel(page, 'Kick Synth');
  await menu(page, 'Kick Synth', 'Makina dura');
  const { buffer, name } = await exported(page, 'Makina dura');
  await page.locator('#workspace').evaluate((el, [name, bytes]) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([new Uint8Array(bytes as number[])], name as string));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, [name, [...buffer]] as const);
  await expect(page.locator('.channel')).toHaveCount(6);
  await expect(channel(page, 5)).toHaveText('Makina dura');
});
