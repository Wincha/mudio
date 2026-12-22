import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const viewer = (page: Page) => page.getByRole('dialog', { name: 'Vídeo', exact: true });
const editor = (page: Page) => page.locator('.lyrics');
const times = (page: Page) => editor(page).locator('.lyrics-lines b').allTextContents();
/** Puntos blancos (por cantar) y de color (cantados) del visor. */
const painted = (page: Page) => viewer(page).locator('canvas').evaluate((c: HTMLCanvasElement) => {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  let [white, tinted] = [0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 150) continue;
    if (data[i + 2] > 200) white++;
    else if (data[i + 2] < 110) tinted++;
  }
  return { white, tinted };
});

async function addKaraoke(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Karaoke', exact: true }).click();
  await page.locator('.channel .name').nth(4).click();
  await expect(editor(page)).toBeVisible();
}

test('la letra se abre de un .lrc, se ve iluminándose, se corrige, se deshace y se guarda', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  await addKaraoke(page);
  const chooser = page.waitForEvent('filechooser');
  await editor(page).getByRole('button', { name: 'Abrir .lrc…' }).click();
  await (await chooser).setFiles({ name: 'letra.lrc', mimeType: 'text/plain', buffer: Buffer.from('[00:00.00]Hola a todo el mundo\n[00:01.70]Segunda línea\n') });
  await expect.poll(() => times(page)).toEqual(['0:00.0', '0:01.7']);
  await expect(editor(page).getByRole('textbox')).toHaveValue('Hola a todo el mundo\nSegunda línea');

  // Corregir el texto no mueve los tiempos.
  await editor(page).getByRole('textbox').fill('Hola a todos\nSegunda línea');
  await expect.poll(() => times(page)).toEqual(['0:00.0', '0:01.7']);
  await expect(editor(page).locator('li').first()).toContainText('Hola a todos');

  // El visor: parada en el segundo 0 nada está cantado; a mitad de la línea, una parte.
  await page.locator('#mode-song').click();
  await page.getByRole('button', { name: 'Ver el vídeo' }).click();
  await expect.poll(async () => (await painted(page)).white).toBeGreaterThan(100);
  expect((await painted(page)).tinted).toBe(0);
  // Pulsar una línea lleva la canción justo antes de ella: la primera ya está casi toda cantada.
  await editor(page).locator('li').nth(1).getByRole('button').first().click();
  await expect.poll(async () => (await painted(page)).tinted).toBeGreaterThan(100);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  const download = page.waitForEvent('download');
  await editor(page).getByRole('button', { name: 'Guardar .lrc…' }).click();
  expect(await readFile(await (await download).path(), 'utf8')).toBe('[00:00.00]Hola a todos\n[00:01.70]Segunda línea\n');

  // Lo que cambia muy seguido es un solo paso del historial.
  await page.waitForTimeout(1500);
  await editor(page).getByRole('button', { name: 'Quitar su tiempo' }).first().click();
  await expect.poll(() => times(page)).toEqual(['—', '0:01.7']);
  await page.locator('.window-header').first().click();
  await page.keyboard.press('Control+z');
  await expect.poll(() => times(page)).toEqual(['0:00.0', '0:01.7']);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel .name').nth(4).click();
  await expect.poll(() => times(page)).toEqual(['0:00.0', '0:01.7']);
});

test('la letra se coloca pulsando al ritmo mientras suena', async ({ page }) => {
  await addKaraoke(page);
  await page.locator('.channel').first().locator('.step').first().click();
  await editor(page).getByRole('textbox').fill('uno\n\ndos tres');
  const tap = editor(page).locator('.lyrics-tap');
  await expect(tap).toHaveText('Marcar «uno»');
  // El primer toque arranca la canción y no marca nada.
  await tap.click();
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  expect(await times(page)).toEqual(['—', '—', '—']);
  await page.waitForTimeout(400);
  await tap.click();
  await expect(tap).toHaveText('Marcar «dos tres»');
  await editor(page).getByRole('checkbox', { name: 'Palabra a palabra' }).check();
  await page.waitForTimeout(200);
  await tap.click();
  await expect(tap).toHaveText('Marcar «tres»');
  await tap.click();
  await expect(tap).toHaveText('Toda la letra marcada');
  const [one, gap, two] = await times(page);
  expect([one, gap, two].map((x) => /^0:0\d\.\d$/.test(x))).toEqual([true, false, true]);
});

test('el editor de la letra cabe en un móvil', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await addKaraoke(page);
  await editor(page).getByRole('textbox').fill('Una línea bastante más larga de lo que cabe en la pantalla de un teléfono pequeño');
  const wide = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.lyrics *')].map((e) => e.getBoundingClientRect().right - innerWidth)));
  expect(wide).toBeLessThan(1);
});
