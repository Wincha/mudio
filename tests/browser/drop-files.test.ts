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
