import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

test('tras abrirla una vez, la aplicación entera funciona sin conexión', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated');
  await context.setOffline(true);
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  // Aislada como siempre: sin las cabeceras, el audio perdería precisión.
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('#play').click();
  await expect.poll(async () => Number(await page.getByRole('meter').getAttribute('aria-valuenow'))).toBeGreaterThan(-40);
  await page.locator('#stop').click();
  // Lo que se descarga solo al usarlo: otro idioma, y un hilo de cálculo.
  await page.locator('#settings').click();
  await page.getByRole('dialog', { name: 'Configuración' }).getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'English' }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  expect(failed).toEqual([]);
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(1);
});

test('el manifiesto y sus iconos están, y la pantalla no se apaga mientras suena', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { locks: string[] };
    w.locks = [];
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
      w.locks.push('on');
      return Object.assign(new EventTarget(), { release: async () => { w.locks.push('off'); } });
    } } });
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const icons = await page.evaluate(async () => {
    const manifest = await (await fetch('/manifest.webmanifest')).json() as { icons: { src: string }[] };
    return Promise.all(manifest.icons.map(async ({ src }) => (await fetch(src)).headers.get('content-type')));
  });
  expect(icons).toEqual(['image/svg+xml', 'image/png', 'image/png']);
  const locks = () => page.evaluate(() => (window as unknown as { locks: string[] }).locks.join());
  await page.locator('#play').click();
  await expect.poll(locks).toBe('on');
  await page.locator('#stop').click();
  await expect.poll(locks).toBe('on,off');
});
