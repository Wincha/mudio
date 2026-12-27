import { expect, test } from '@playwright/test';
import { test as withFiles } from './files.ts';

/** Lo que pone la ventana de escritorio en la página, donde no tiene motor de audio: suena la página. */
const inside = () => {
  const asked: string[] = [];
  const webview = new EventTarget();
  Object.assign(window, { asked, webview, __TAURI_INTERNALS__: { invoke: async (command: string) => {
    if (command === 'audio_open') throw 'solo en Windows';
    // Un equipo sin plugins.
    if (command.startsWith('plugin_')) return [];
    asked.push(command);
  } } });
  Object.defineProperty(window, 'chrome', { value: { webview } });
};
type Desktop = { asked: string[]; webview: EventTarget };

withFiles('en la aplicación de escritorio, un archivo que abre el sistema se abre como uno elegido', async ({ page }) => {
  await page.addInitScript(inside);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => (window as unknown as Desktop).asked)).toEqual(['ready']);
  // Un archivo de verdad del navegador, con su permiso de escritura.
  await page.locator('.channel .step').first().click();
  await page.evaluate(async () => {
    const folder = await navigator.storage.getDirectory();
    const handle = await folder.getFileHandle('desde-fuera.mid', { create: true });
    const file = await handle.createWritable();
    // Una nota en un archivo MIDI, lo más corto que se puede abrir.
    await file.write(new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 12, 0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0]));
    await file.close();
    (window as unknown as Desktop).webview.dispatchEvent(Object.assign(new MessageEvent('message', { data: { open: true } }), { additionalObjects: [handle] }));
  });
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect(page.locator('.channel')).toHaveCount(1);
});

test('cerrar la aplicación espera a que esté todo guardado, y pregunta si hay algo a medias', async ({ page }) => {
  await page.addInitScript(inside);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => (window as unknown as Desktop).asked)).toEqual(['ready']);
  await page.locator('.channel .step').first().click();
  // Grabando la salida, se pregunta; si se dice que no, sigue abierta.
  await page.locator('#record').click();
  await page.getByRole('button', { name: 'Grabar lo que suena a un archivo' }).click();
  await expect(page.locator('.job')).toHaveCount(1);
  const question = page.locator('.popup', { hasText: '¿Cerrar mudio' });
  await page.evaluate(() => void dispatchEvent(new Event('desktop-close')));
  await question.getByRole('button', { name: 'Cancelar' }).click();
  await expect(question).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as Desktop).asked)).toEqual(['ready']);
  await page.evaluate(() => void dispatchEvent(new Event('desktop-close')));
  await question.getByRole('button', { name: 'Cerrar de todas formas' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Desktop).asked)).toEqual(['ready', 'close']);
  // Lo último que se tocó estaba guardado.
  await page.goto('/');
  await expect(page.locator('.channel .step').first()).toHaveAttribute('aria-pressed', 'true');
});
