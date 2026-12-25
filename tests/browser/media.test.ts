import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { reload, saved, snapToBeats } from './stored.ts';

const playlist = (page: Page) => page.getByRole('dialog', { name: 'Playlist' });
const viewer = (page: Page) => page.getByRole('dialog', { name: 'Vídeo', exact: true });
const clips = (page: Page) => playlist(page).locator('.clip').evaluateAll((all) => all.map((e) => {
  const { start, length, track } = (e as HTMLElement).dataset;
  return [Number(track), Number(start), Math.round(Number(length))];
}));

/** Suelta en el playlist una foto roja o un vídeo de dos segundos, verde y después azul. */
const drop = (page: Page, what: 'photo' | 'video', step: number, track: number) => page.evaluate(async ({ what, step, track }) => {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [320, 180];
  const g = canvas.getContext('2d')!;
  let file: File;
  if (what === 'photo') {
    g.fillStyle = '#f00';
    g.fillRect(0, 0, 320, 180);
    file = new File([await new Promise<Blob>((done) => { canvas.toBlob((b) => done(b!)); })], 'Foto.png', { type: 'image/png' });
  } else {
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((done) => { recorder.onstop = done; });
    const from = performance.now();
    recorder.start();
    while (performance.now() - from < 2000) {
      g.fillStyle = performance.now() - from < 1000 ? '#0c0' : '#00f';
      g.fillRect(0, 0, 320, 180);
      await new Promise(requestAnimationFrame);
    }
    recorder.stop();
    await stopped;
    file = new File(parts, 'Corto.webm', { type: 'video/webm' });
  }
  const lanes = document.querySelector('.playlist .lanes')!;
  const box = lanes.getBoundingClientRect();
  const [px, row] = ['--px', '--row'].map((v) => Number(getComputedStyle(lanes).getPropertyValue(v)));
  const data = new DataTransfer();
  data.items.add(file);
  const at = { clientX: box.x + step * px + 1, clientY: box.y + (track + 0.5) * row };
  for (const type of ['dragover', 'drop']) lanes.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, ...at }));
}, { what, step, track });

/** El color del centro del visor. */
const middle = (page: Page) => viewer(page).locator('canvas').evaluate((c: HTMLCanvasElement) => {
  const [r, g, b] = c.getContext('2d')!.getImageData(c.width >> 1, c.height >> 1, 1, 1).data;
  return r > 150 && g < 90 ? 'rojo' : g > 120 && b < 90 ? 'verde' : b > 150 && g < 90 ? 'azul' : r + g + b < 60 ? 'negro' : `${r},${g},${b}`;
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'showSaveFilePicker'); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.getByRole('button', { name: 'Playlist' }).click();
  await snapToBeats(page);
});

test('una foto soltada en el playlist se ve en su clip, se alarga lo que se quiera, se deshace y vuelve al recargar', async ({ page }) => {
  await drop(page, 'photo', 4, 1);
  await expect(page.locator('.channel')).toHaveCount(5);
  // Cuatro segundos a 130 BPM.
  await expect.poll(() => clips(page)).toEqual([[1, 4, 35]]);
  await expect(playlist(page).locator('.film')).toHaveAttribute('style', /data:image/);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.keyboard.press('Control+y');
  await expect.poll(() => clips(page)).toEqual([[1, 4, 35]]);

  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('#mode-song').click();
  await page.locator('.channel .name').nth(4).click();
  await page.getByRole('button', { name: 'Ver el vídeo' }).click();
  // Antes del clip no hay nada; dentro, la foto.
  await expect.poll(() => middle(page)).toBe('negro');
  await page.locator('#play').click();
  await expect.poll(() => middle(page)).toBe('rojo');
  await page.locator('#stop').click();
  await expect.poll(() => middle(page)).toBe('negro');
});

test('un vídeo se ve en su momento, y en lo exportado cada imagen es la suya', async ({ page, browserName }) => {
  test.slow();
  test.skip(!await page.evaluate(() => 'VideoEncoder' in window && 'AudioEncoder' in window), `${browserName} no codifica vídeo`);
  await drop(page, 'video', 0, 0);
  await expect.poll(async () => (await clips(page))[0]?.[2]).toBeGreaterThan(13);
  // Es mudo: un solo canal, y un solo clip.
  await expect(page.locator('.channel')).toHaveCount(5);
  expect(await clips(page)).toHaveLength(1);
  await page.locator('#mode-song').click();
  await playlist(page).locator('.pick.audio').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ver el vídeo' }).click();
  await expect.poll(() => middle(page)).toBe('verde');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.locator('#play').click();
  await expect.poll(() => middle(page), { intervals: [50] }).toBe('azul');
  await page.locator('#stop').click();

  await page.locator('#open-browser').click();
  await page.getByRole('button', { name: /^Exportar/ }).click();
  const win = page.getByRole('dialog', { name: 'Exportar', exact: true });
  await win.getByRole('button', { name: 'Formato' }).click();
  await page.getByRole('menu').getByText('Vídeo WebM').click();
  const download = page.waitForEvent('download', { timeout: 120_000 });
  await win.getByRole('button', { name: 'Exportar', exact: true }).click();
  const bytes = [...await readFile(await (await download).path())];
  const seen = await page.evaluate(async (bytes) => {
    const video = document.createElement('video');
    video.muted = true;
    video.src = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'video/webm' }));
    await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error('no se abre')); });
    const out = [];
    for (const time of [0.4, 0.8, 1.3, 1.7]) {
      video.currentTime = time;
      await new Promise((resolve) => { video.onseeked = resolve; });
      const g = new OffscreenCanvas(1, 1).getContext('2d')!;
      g.drawImage(video, 640, 360, 1, 1, 0, 0, 1, 1);
      const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
      out.push(gr > 120 && b < 100 ? 'verde' : b > 150 && gr < 100 ? 'azul' : `${r},${gr},${b}`);
    }
    return out;
  }, bytes);
  expect(seen).toEqual(['verde', 'verde', 'azul', 'azul']);
});

test('los ajustes de una foto caben en un móvil, y lo que se cambia se ve', async ({ page }) => {
  await drop(page, 'photo', 0, 0);
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('#mode-song').click();
  await playlist(page).locator('.pick.audio').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ver el vídeo' }).click();
  await expect.poll(() => middle(page)).toBe('rojo');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('#tab-rack').click();
  await page.locator('.channel .name').nth(4).click();
  const tab = page.locator('.tab-visual');
  await expect(tab.getByRole('slider')).toHaveCount(9);
  await expect.poll(() => tab.evaluate((el) => Math.max(...[...el.querySelectorAll('*')].map((e) => e.getBoundingClientRect().right)) - innerWidth)).toBeLessThan(1);
  await tab.getByRole('button', { name: 'Filtro' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Negativo' }).click();
  await tab.getByRole('button', { name: 'Ver el vídeo' }).click();
  // El rojo, en negativo, es cian.
  await expect.poll(() => middle(page)).toBe('0,255,255');
});

test('lo que no es una imagen de verdad se dice, y no deja un canal a medias', async ({ page }) => {
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(50)], 'rota.png', { type: 'image/png' }));
    for (const type of ['dragover', 'drop']) document.getElementById('workspace')!.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#hint')).toContainText('no sabe abrir «rota.png»');
  await expect(page.locator('.channel')).toHaveCount(4);
});
