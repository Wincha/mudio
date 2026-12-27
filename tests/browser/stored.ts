import { expect, type FileChooser, type Page } from '@playwright/test';

/** Como se enseña la tecla de los atajos en este equipo. */
export const MOD = process.platform === 'darwin' ? '⌘' : 'Ctrl';

/** Espera a que el entorno guardado en el navegador contenga ese texto: recargar antes lo perdería. */
export async function environmentHas(page: Page, text: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => new Promise<string>((resolve, reject) => {
    const opening = indexedDB.open('web-studio');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const reading = db.transaction('environment').objectStore('environment').get('current');
      reading.onerror = () => reject(reading.error);
      reading.onsuccess = () => {
        db.close();
        resolve(JSON.stringify(reading.result));
      };
    };
  }))).toContain(text);
}

/** Espera a que lo último que ha cambiado del proyecto esté guardado en la sesión: recargar antes lo perdería. */
export const saved = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');

/** Recarga y cierra las ventanas que vuelven con la sesión, para seguir como al principio. */
export async function reload(page: Page): Promise<void> {
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.channel'));
  await page.evaluate(() => { for (const b of document.querySelectorAll<HTMLElement>('.window .window-title > .window-button:last-child')) b.click(); });
}

/** El selector de archivos que abre Ctrl+O. */
export async function openDialog(page: Page): Promise<FileChooser> {
  const chooser = page.waitForEvent('filechooser');
  // La tecla puede llegar al navegador antes que la orden de quedarse con el selector: con esta vuelta, ya la tiene.
  await page.evaluate(() => 0);
  await page.keyboard.press('Control+o');
  return chooser;
}

/** Pone el ajuste del playlist en «Tiempo»: de fábrica va por compases. */
export async function snapToBeats(page: Page): Promise<void> {
  await page.locator('.playlist').getByRole('button', { name: 'Ajuste' }).click({ timeout: 10_000 });
  await page.getByRole('menuitemcheckbox', { name: 'Tiempo', exact: true }).click();
}
