import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import { openZip, zip } from '../../src/core/zip.ts';

type Upload = { name: string; buffer: Buffer };

test.beforeEach(async ({ page }) => {
  // Sin los selectores nativos: así lo guardado llega como descarga.
  await page.addInitScript(() => { for (const x of ['showSaveFilePicker', 'showOpenFilePicker']) Reflect.deleteProperty(window, x); });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const strip = (page: Page, i: number) => page.locator('.strip').nth(i);
const volume = (page: Page, i: number) => strip(page, i).getByRole('slider', { name: 'Volumen' });
const item = (page: Page, name: string) => page.getByRole('menu').getByText(name, { exact: true });
const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });

async function saved(page: Page, click: () => Promise<void>): Promise<Upload> {
  const download: Promise<Download> = page.waitForEvent('download');
  await click();
  const file = await download;
  return { name: file.suggestedFilename(), buffer: await readFile(await file.path()) };
}

/** Lo mismo que soltar ese archivo, traído de fuera del navegador, encima de `target`. */
async function drop(target: Locator, { name, buffer }: Upload): Promise<void> {
  await target.evaluate((el, [name, bytes]) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([new Uint8Array(bytes as number[])], name as string));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, [name, [...buffer]] as const);
}

test('una mezcla soltada: entera, en cualquier parte; una pista, en la tira donde caiga o en la elegida', async ({ page }) => {
  await page.locator('#open-mixer').click();
  await strip(page, 2).locator('.strip-name').click();
  await volume(page, 2).press('ArrowDown');
  const level = (await volume(page, 2).getAttribute('aria-valuetext'))!;
  const files = page.getByRole('button', { name: 'Importar y exportar' });
  const track = await saved(page, async () => { await files.click(); await item(page, 'Exportar pista…').click(); });
  const whole = await saved(page, async () => { await files.click(); await item(page, 'Exportar mixer entero…').click(); });

  await drop(strip(page, 7), track);
  await expect(volume(page, 7)).toHaveAttribute('aria-valuetext', level);
  await expect(page.locator('#hint')).toContainText(track.name);
  // Fuera de las tiras va a la pista elegida en el mixer.
  await strip(page, 9).locator('.strip-name').click();
  await drop(page.locator('#workspace'), track);
  await expect(volume(page, 9)).toHaveAttribute('aria-valuetext', level);

  const before = (await volume(page, 3).getAttribute('aria-valuetext'))!;
  await volume(page, 3).press('ArrowUp');
  await drop(page.locator('#workspace'), whole);
  await expect(volume(page, 3)).toHaveAttribute('aria-valuetext', before);
  await expect(volume(page, 7)).not.toHaveAttribute('aria-valuetext', level);
  // Nada de esto es un sonido: no crea canales.
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.keyboard.press('Control+z');
  await expect(volume(page, 7)).toHaveAttribute('aria-valuetext', level);
});

test('un tema o un entorno soltados se abren como desde la configuración', async ({ page }) => {
  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  const exported = await saved(page, () => settings(page).getByRole('button', { name: 'Exportar tema…' }).click());
  const pieces = openZip(new Uint8Array(exported.buffer));
  const theme = JSON.parse(new TextDecoder().decode(await pieces.get('theme.json')!()));
  const mine = Buffer.from(await (await zip([
    { name: 'manifest.json', bytes: new Uint8Array(await pieces.get('manifest.json')!()) },
    { name: 'theme.json', bytes: new TextEncoder().encode(JSON.stringify({ ...theme, name: 'Soltado', colors: { ...theme.colors, accent: '#00ff88' } })) },
  ])).arrayBuffer());

  await page.locator('#settings-files').click();
  const samples = settings(page).getByRole('checkbox', { name: 'Incluir los samples' });
  await samples.uncheck();
  await page.locator('#settings-general').click();
  const environment = await saved(page, () => settings(page).getByRole('button', { name: 'Guardar entorno…' }).click());
  await page.locator('#settings-files').click();
  await samples.check();
  await settings(page).getByRole('button', { name: 'Cerrar' }).click();

  await drop(page.locator('#workspace'), { name: 'Soltado.mdtheme', buffer: mine });
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#00ff88');
  await drop(page.locator('.channel').first(), environment);
  await page.locator('#settings').click();
  await page.locator('#settings-files').click();
  await expect(samples).not.toBeChecked();
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect(page.locator('.channel .name').first()).toHaveText('Kick');
});

/** Unas pistas sueltas (o lo que haya en `folder`), soltadas a la vez en ese punto de `target`. */
async function dropStems(target: Locator, names: string[], at: { x: number; y: number }, folder = false): Promise<void> {
  await target.evaluate((el, { names, at, folder }) => {
    /** Un segundo de silencio en un wav de 8 bits. */
    const wav = () => {
      const bytes = new Uint8Array(44 + 8000).fill(128);
      const view = new DataView(bytes.buffer);
      const text = (i: number, s: string) => [...s].forEach((c, k) => view.setUint8(i + k, c.charCodeAt(0)));
      text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
      view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
      text(36, 'data'); view.setUint32(40, 8000, true);
      return bytes;
    };
    const files = names.map((n) => new File([n.endsWith('.wav') ? wav() : 'x'], n));
    const dataTransfer = new DataTransfer();
    if (folder) {
      // Una carpeta no se puede soltar desde aquí: se hace pasar por ella, con otra dentro, y de cien en cien como el navegador.
      const file = (f: File) => ({ isDirectory: false, isFile: true, name: f.name, file: (ok: (f: File) => void) => ok(f) });
      const dir = (name: string, all: object[]) => ({ isDirectory: true, isFile: false, name, createReader() {
        const parts = [all.slice(0, 1), all.slice(1), []];
        return { readEntries: (ok: (e: object[]) => void) => ok(parts.shift() ?? []) };
      } });
      const [first, ...rest] = files;
      DataTransferItem.prototype.webkitGetAsEntry = () => dir('Pistas', [...rest.map(file), dir('Más', [file(first)])]) as never;
      dataTransfer.items.add(new File([''], 'Pistas'));
    } else for (const f of files) dataTransfer.items.add(f);
    const { left, top } = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true, clientX: left + at.x, clientY: top + at.y }));
  }, { names, at, folder });
}

test('varias pistas soltadas en el playlist van cada una a la suya, a la vez, y se deshacen de un paso', async ({ page }) => {
  await page.getByRole('button', { name: 'Playlist' }).click();
  const lanes = page.locator('.playlist .lanes');
  const row = await lanes.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--row')));
  const clips = () => page.locator('.clip.audio').evaluateAll((all) => all.map((e) => {
    const { track, start } = (e as HTMLElement).dataset;
    return [e.textContent, Number(track), Number(start)];
  }).sort((a, b) => Number(a[1]) - Number(b[1])));
  await dropStems(lanes, ['Bajo.wav', 'Voz.wav'], { x: 5, y: row * 2.5 });
  await expect.poll(clips).toEqual([['Bajo', 2, 0], ['Voz', 3, 0]]);
  await expect(page.locator('.channel')).toHaveCount(6);
  // La pista ocupada se salta, y la que no se puede leer se dice sin dejar fuera a las demás.
  await dropStems(lanes, ['Pad.wav', 'Rota.wav.ogg', 'Coro.wav'], { x: 5, y: row * 1.5 });
  await expect.poll(clips).toEqual([['Pad', 1, 0], ['Bajo', 2, 0], ['Voz', 3, 0], ['Coro', 4, 0]]);
  await expect(page.locator('#hint')).toContainText('Rota');
  await page.keyboard.press('Control+z');
  await expect.poll(clips).toEqual([['Bajo', 2, 0], ['Voz', 3, 0]]);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
});

test('una carpeta soltada trae sus sonidos por orden, en el playlist y en el rack, y lo demás no', async ({ page }) => {
  await page.getByRole('button', { name: 'Playlist' }).click();
  await dropStems(page.locator('.playlist .lanes'), ['1 Batería.wav', '10 Voz.wav', 'leeme.txt', '2 Bajo.wav'], { x: 5, y: 5 }, true);
  await expect(page.locator('.clip.audio')).toHaveText(['1 Batería', '2 Bajo', '10 Voz']);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(4);
  await dropStems(page.locator('.channel').first(), ['1 Batería.wav', '10 Voz.wav', '2 Bajo.wav'], { x: 5, y: 5 }, true);
  await expect(page.locator('.channel .name')).toHaveText(['Kick', 'Clap', 'Hat', 'Snare', '1 Batería', '2 Bajo', '10 Voz']);
});
