import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, test as base, type Page } from '@playwright/test';

/** El programa que se prueba. Con `MUDIO_APP`, otro: el de `cargo build`, por ejemplo, con `pnpm dev` en marcha. */
const APP = resolve(process.env.MUDIO_APP ?? 'desktop/target/release/mudio.exe');
const PORT = 9334;

interface App { page: Page; process: ChildProcess; gone: Promise<number | null> }
interface Fixtures {
  folder: string;
  /** Lo abre con esos archivos. La primera vez, con el perfil vacío. */
  launch(...files: string[]): Promise<App>;
}
const test = base.extend<Fixtures>({
  folder: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'mudio ñ '));
    await use(folder);
    // WebView2 tarda un poco en soltar los suyos.
    await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  },
  launch: async ({ folder }, use) => {
    const open: ChildProcess[] = [];
    await use(async (...files) => {
      const child = spawn(APP, files, { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`, WEBVIEW2_USER_DATA_FOLDER: join(folder, 'perfil') } });
      open.push(child);
      const gone = new Promise<number | null>((done) => child.once('exit', done));
      let page: Page | undefined;
      await expect(async () => {
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
        page = browser.contexts()[0].pages()[0];
        expect(page.url()).toMatch(/localhost/);
      }).toPass({ timeout: 30_000 });
      const accept = page!.getByRole('button', { name: 'Aceptar y empezar' });
      await expect(accept.or(page!.locator('.channel').first())).toBeVisible({ timeout: 20_000 });
      if (await accept.isVisible()) await accept.click();
      await expect(page!.locator('.channel').first()).toBeVisible();
      return { page: page!, process: child, gone };
    });
    // Con sus procesos, que son varios.
    for (const { pid, exitCode } of open) if (exitCode === null) execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  },
});
test.skip(process.platform !== 'win32', 'En los demás sistemas no se puede llevar desde fuera');

const level = (page: Page) => page.getByRole('meter').first().getAttribute('aria-valuenow').then(Number);
/** Lo que pone en la ventana y en la barra de tareas. */
const caption = ({ process: { pid } }: App) => execFileSync('powershell', ['-NoProfile', '-c', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-Process -Id ${pid}).MainWindowTitle`], { encoding: 'utf8' }).trim();
/** Como la X de la ventana. */
const close = ({ process: { pid } }: App) => execFileSync('powershell', ['-NoProfile', '-c', `[void](Get-Process -Id ${pid}).CloseMainWindow()`]);
/** «Guardar como…», con un archivo del navegador en lugar del diálogo del sistema. */
async function saveAs(page: Page, path: string): Promise<void> {
  await page.evaluate(() => {
    Object.assign(window, { showSaveFilePicker: async () => (await navigator.storage.getDirectory()).getFileHandle('prueba.mudio', { create: true }) });
  });
  await page.keyboard.press('Control+Shift+S');
  await page.keyboard.press('Enter');
  const read = () => page.evaluate(async () => {
    const folder = await navigator.storage.getDirectory();
    const file = await folder.getFileHandle('prueba.mudio').then((h) => h.getFile(), () => undefined);
    return [...new Uint8Array(await file?.arrayBuffer() ?? [])];
  });
  await expect.poll(async () => (await read()).length).toBeGreaterThan(100);
  await writeFile(path, Uint8Array.from(await read()));
}

test('un proyecto que abre el sistema suena por el motor propio y se guarda en su archivo', async ({ launch, folder }) => {
  const path = join(folder, 'una canción.mudio');
  const first = await launch();
  await first.page.keyboard.press('Escape');
  await first.page.locator('.channel .step').first().click();
  await saveAs(first.page, path);
  close(first);
  expect(await first.gone).toBe(0);

  const app = await launch(path);
  const { page } = app;
  await expect(page).toHaveTitle(/una canción/);
  await expect.poll(() => caption(app)).toBe('mudio · una canción');
  await page.keyboard.press('Escape');
  await page.locator('#play').click();
  await expect.poll(() => level(page)).toBeGreaterThan(-60);
  // Lo hace la aplicación: la página no se ha traído el suyo.
  expect(await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /dsp.*\.wasm|master\.worklet/.test(r.name)).length)).toBe(0);
  await page.locator('#stop').click();
  const before = await readFile(path);
  await page.locator('.channel .step').nth(3).click();
  await page.keyboard.press('Control+s');
  await expect.poll(async () => Buffer.compare(before, await readFile(path))).not.toBe(0);

  // Otra vez el programa, con otro archivo: va a la ventana que ya está abierta.
  const other = join(folder, 'otra.mudio');
  await writeFile(other, before);
  const second = spawn(APP, [other], { env: process.env });
  expect(await new Promise((done) => second.once('exit', done))).toBe(0);
  await expect(page).toHaveTitle(/otra/);
  close(app);
  expect(await app.gone).toBe(0);
});

test('los plugins instalados se buscan, suenan en un canal y en el mixer, y vuelven con la canción', async ({ launch }) => {
  test.setTimeout(180_000);
  const app = await launch();
  const { page } = app;
  await page.keyboard.press('Escape');
  await page.locator('#settings').click();
  await page.locator('#settings-plugins').click();
  const box = page.locator('.box.plugins');
  await box.getByRole('button', { name: 'Buscar plugins', exact: true }).click();
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 120_000 });
  await expect(box).not.toContainText('Sin mirar');
  const [, instruments, effects] = /Instrumentos: (\d+)\. Efectos: (\d+)/.exec(await box.innerText()) ?? [];
  test.skip(!Number(instruments), 'En este equipo no hay ninguno');
  await page.keyboard.press('Escape');
  await page.locator('#settings').click();

  await page.locator('#add').click();
  await page.getByRole('group', { name: /^Plugins · / }).getByRole('menuitem').first().click();
  const channel = page.locator('.channel').last();
  await expect(page.locator('.plugin-knobs .control').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.plugin-trouble')).toBeHidden();
  for (const i of [0, 4, 8, 12]) await channel.locator('.step').nth(i).click();
  await page.locator('#play').click();
  await expect.poll(() => level(page), { timeout: 10_000 }).toBeGreaterThan(-50);
  await page.locator('#stop').click();
  if (Number(effects)) {
    await page.locator('#open-mixer').click();
    await page.locator('.slot-name').first().click();
    await page.getByRole('group', { name: /^Plugins · / }).getByRole('menuitemcheckbox').first().click();
    await expect(page.locator('.plugin-knobs:has(.control)')).toHaveCount(2, { timeout: 20_000 });
    await page.locator('#play').click();
    await expect.poll(() => level(page), { timeout: 10_000 }).toBeGreaterThan(-50);
    await page.locator('#stop').click();
  }
  // Pasado a audio se oye lo mismo, ya sin el plugin.
  await channel.locator('.name').dispatchEvent('contextmenu', { clientX: 300, clientY: 300 });
  await page.getByRole('menuitem', { name: 'Pasar a clip de audio', exact: true }).dispatchEvent('click');
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator('.channel')).toHaveCount(6);
  await page.locator('#mode-song').click();
  await page.locator('#play').click();
  await expect.poll(() => level(page), { timeout: 10_000 }).toBeGreaterThan(-50);
  await page.locator('#stop').click();
  await page.locator('#mode-pattern').click();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.screenshot({ path: process.env.MUDIO_SHOT ?? undefined });
  close(app);
  expect(await app.gone).toBe(0);
  // La sesión vuelve con ellos puestos, y suenan.
  const again = await launch();
  await expect(again.page.locator('.channel')).toHaveCount(5);
  await again.page.waitForTimeout(3000);
  await again.page.locator('#play').click();
  await expect.poll(() => level(again.page), { timeout: 10_000 }).toBeGreaterThan(-50);
});
