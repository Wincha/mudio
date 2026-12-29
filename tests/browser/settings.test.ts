import { expect, test, type Page } from '@playwright/test';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';
import { environmentHas } from './stored.ts';

type Studio = typeof globalThis & { fakeMidi: FakeMidi };
const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });
const play = (page: Page, ...data: number[]) => page.evaluate((d) => (globalThis as Studio).fakeMidi.play('Pads', ...d), data);

async function withPads(page: Page): Promise<void> {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Pads');`);
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await expect(page.locator('#midi-light')).toBeHidden();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await settings(page).locator('.midi').getByRole('button', { name: 'Conectar' }).click();
}

test('la configuración va por partes, también con el teclado, y se abre por la última que se miró', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  const tabs = settings(page).getByRole('tab');
  // Los plugins solo están en la aplicación de escritorio.
  await expect(tabs).toHaveText(['General', 'Aspecto', 'Audio', 'MIDI', 'Archivos', 'Asistente', 'Información']);
  await expect(settings(page).locator('.settings-page:visible')).toHaveCount(1);
  await expect(settings(page).getByRole('button', { name: 'Idioma' })).toBeVisible();
  await tabs.first().press('ArrowDown');
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(settings(page).getByRole('button', { name: 'Tema', exact: true })).toBeVisible();
  await expect(settings(page).getByRole('button', { name: 'Idioma' })).toBeHidden();
  await page.locator('#settings').click();
  await page.locator('#settings').click();
  await expect(settings(page).getByRole('button', { name: 'Tema', exact: true })).toBeVisible();
});

test('la última parte dice qué versión es, de quién, cómo va y deja leer las licencias', async ({ page, browserName }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-info').click();
  await expect(settings(page).getByText(/^mudio \d+\.\d+\.\d+$/)).toBeVisible();
  const row = (name: string) => settings(page).locator('.audio-row').filter({ hasText: name }).locator('.info-value');
  await expect(row('Autor')).toHaveText('Dj’Wincha');
  await expect(row('Acuerdo aceptado')).toHaveText(/\d/);
  await expect(row('Carga del audio')).toHaveText(/^\d+ %$/);
  await expect(row('Sonido y retraso')).toHaveText(/kHz · \d+ ms/);
  await expect(row('Memoria en uso')).toHaveText(browserName === 'chromium' ? /^[\d.]+ MB$/ : 'No se puede saber aquí', { timeout: 25_000 });
  for (const [name, said] of [['mudio · AGPL-3.0', 'GNU AFFERO GENERAL PUBLIC LICENSE'], ['Voces y grabaciones', 'CMU ARCTIC'], ['Outfit, Archivo, Barlow · OFL', 'SIL OPEN FONT LICENSE'], ['Otros componentes', 'Moritz Borcherding'], ['Acuerdo de uso', 'sin garantía']]) {
    await settings(page).getByRole('button', { name }).click();
    const text = page.locator('.license-text');
    await expect(text).toContainText(said);
    await page.getByRole('dialog', { name }).getByRole('button', { name: 'Cerrar' }).click();
  }
});

test('la luz de MIDI se enciende con lo que entra y con lo que sale, y lleva a su parte de la configuración', async ({ page }) => {
  await withPads(page);
  const light = page.locator('#midi-light');
  await expect(light).toBeVisible();
  // Se apaga enseguida: se apunta cada vez que se enciende.
  await page.evaluate(() => {
    const seen: string[] = (globalThis as unknown as { seen: string[] }).seen = [];
    document.querySelectorAll('#midi-light i').forEach((el, i) => new MutationObserver(() => { if (el.classList.contains('lit')) seen.push('entra sale'.split(' ')[i]); }).observe(el, { attributes: true }));
  });
  const seen = () => page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
  await play(page, 0xf8);
  await play(page, 0x90, 60, 100);
  await expect.poll(seen).toEqual(['entra']);
  await play(page, 0x80, 60, 0);
  await page.waitForTimeout(200);
  await expect(light.locator('.lit')).toHaveCount(0);
  await page.locator('#settings-general').click();
  if (page.viewportSize()!.width >= 1600) await light.click();
  else await page.locator('#settings-midi').click();
  await expect(settings(page).getByRole('heading', { name: 'Registro MIDI' })).toBeVisible();
});

test('un atajo MIDI se asigna desde su lista, se cumple, se queda y se quita', async ({ page }) => {
  await withPads(page);
  const row = settings(page).locator('.orders li').filter({ hasText: 'Metrónomo' });
  await row.getByRole('button').click();
  await expect(row.getByRole('button')).toHaveText('Toca algo en tu equipo…');
  await play(page, 0x90, 40, 100);
  await play(page, 0x80, 40, 0);
  await expect(row.getByRole('button').first()).toHaveText('Nota E3, canal 1');
  // Asignarlo no es pedirlo.
  await expect(page.locator('#metronome')).toHaveAttribute('aria-pressed', 'false');
  await play(page, 0x90, 40, 100);
  await expect(page.locator('#metronome')).toHaveAttribute('aria-pressed', 'true');
  await play(page, 0x80, 40, 0);
  await environmentHas(page, '"target":"do.metronome"');
  await page.reload();
  await page.locator('.channel').first().waitFor();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await expect(row.getByRole('button').first()).toHaveText('Nota E3, canal 1');
  await row.getByRole('button', { name: 'Quitar el enlace' }).click();
  await expect(row.getByRole('button')).toHaveText('Asignar');
});

test('el registro enseña todo lo que pasa, con su filtro, y se para', async ({ page }) => {
  await withPads(page);
  const log = settings(page).locator('.log');
  const rows = log.locator('tbody tr');
  await expect(log.getByText('Todavía no ha pasado nada.')).toBeVisible();
  await play(page, 0x90, 60, 100);
  await play(page, 0xc0, 4);
  await play(page, 0xf8);
  await expect(rows).toHaveCount(2);
  await expect(log.getByText('Todavía no ha pasado nada.')).toBeHidden();
  await expect(rows.first()).toContainText(/Entra\s*Pads\s*1\s*Nota\s*C5 · 100\s*90 3C 64/);
  await expect(rows.nth(1)).toContainText('Programa');
  await log.getByRole('button', { name: 'Apuntar también el reloj' }).click();
  await play(page, 0xf8);
  await expect(rows).toHaveCount(3);
  await log.getByRole('button', { name: 'Sentido' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Sale' }).click();
  await expect(log.getByText('Todavía no ha pasado nada.')).toBeVisible();
  await log.getByRole('button', { name: 'Sentido' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Todos' }).click();
  await log.getByRole('button', { name: 'Pausar' }).click();
  await play(page, 0x90, 61, 100);
  await page.waitForTimeout(200);
  await expect(rows).toHaveCount(3);
  await log.getByRole('button', { name: 'Vaciar' }).click();
  await expect(rows).toHaveCount(0);
});

test('la precisión del sonido se elige al componer y al exportar, y la de exportar está también en su ventana', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-audio').click();
  const live = settings(page).getByRole('button', { name: 'Al componer' });
  const exported = settings(page).getByRole('button', { name: 'Al exportar' });
  await expect(live).toContainText('Cúbica');
  await expect(exported).toContainText('Sinc de 64 puntos');
  await live.click();
  await page.getByRole('menu').getByText('Sinc de 16 puntos', { exact: true }).click();
  await expect(live).toContainText('Sinc de 16 puntos');
  await page.locator('#open-browser').click();
  await page.getByRole('button', { name: 'Exportar…' }).click();
  await page.locator('.export').getByRole('button', { name: 'Al exportar' }).click();
  await page.getByRole('menu').getByText('Sinc de 256 puntos', { exact: true }).click();
  await expect(exported).toContainText('Sinc de 256 puntos');
  await environmentHas(page, '"sinc16"');
  await environmentHas(page, '"sinc256"');
  await page.reload();
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-audio').click();
  await expect(live).toContainText('Sinc de 16 puntos');
  await expect(exported).toContainText('Sinc de 256 puntos');
});

test('el rendimiento se elige y se recuerda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  const pick = async (name: string, option: string) => {
    await settings(page).getByRole('button', { name }).click();
    await page.getByRole('menu').getByText(option, { exact: true }).click();
    await expect(settings(page).getByRole('button', { name })).toContainText(option);
  };
  await pick('Varios núcleos', 'Uno solo');
  await pick('Fluidez de lo que se mueve', 'Ahorro: 30 por segundo');
  await environmentHas(page, '"performance":{"cores":"one","smooth":"low"}');
  await page.reload();
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await expect(settings(page).getByRole('button', { name: 'Varios núcleos' })).toContainText('Uno solo');
  await expect(settings(page).getByRole('button', { name: 'Fluidez de lo que se mueve' })).toContainText('Ahorro');
});

test('las notas se llaman como se quiera, en todas partes y a la vez', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#open-roll').click();
  const key = page.locator('.piano-key[data-note="60"]');
  await expect(key).toHaveText('C5');
  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  await settings(page).getByRole('button', { name: 'Notas y acordes' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Do Re Mi Fa Sol La Si' }).click();
  await expect(key).toHaveText('Do5');
  await settings(page).getByRole('button', { name: 'Octava del Do central' }).click();
  await page.getByRole('menuitemcheckbox', { name: '4', exact: true }).click();
  await expect(key).toHaveText('Do4');
  await settings(page).getByLabel('Nombre en todas las teclas blancas').check();
  await expect(page.locator('.piano-key[data-note="67"]')).toHaveText('Sol4');
  await expect(page.locator('.piano-key[data-note="61"]')).toHaveText('');
  await environmentHas(page, '"middle":4,"all":true');
  await page.reload();
  await expect(key).toHaveText('Do4');
});
