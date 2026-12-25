import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test as base } from '@playwright/test';

/**
 * Para lo que usa archivos y carpetas. Hacen de ellos los que guarda el propio navegador (OPFS), que WebKit no tiene en una
 * sesión privada, como son las de los tests: ahí va con un perfil suyo.
 */
export const test = base.extend({
  async context({ browserName, context, playwright, baseURL, locale, storageState }, use) {
    if (browserName !== 'webkit') return use(context);
    // Con el nombre del test no arranca donde no se admiten tildes.
    const profile = await mkdtemp(join(tmpdir(), 'mudio-'));
    const own = await playwright.webkit.launchPersistentContext(profile, { baseURL, locale, serviceWorkers: 'block' });
    await own.setStorageState(storageState as string);
    await use(own);
    await own.close();
    await rm(profile, { recursive: true, force: true });
  },
});
