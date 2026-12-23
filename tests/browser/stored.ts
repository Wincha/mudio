import { expect, type Page } from '@playwright/test';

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
