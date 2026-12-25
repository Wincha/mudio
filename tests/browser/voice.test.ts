import { expect, test } from '@playwright/test';
import { reload, saved } from './stored.ts';

test('una voz canta la letra que se escribe, repartida en las notas, y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Voz', exact: true }).click();
  const row = page.locator('.channel').nth(4);
  for (const step of [0, 4, 8, 12]) await row.locator('.step').nth(step).click();
  await row.locator('.name').click();
  const win = page.locator('.window:has(.window-controls)');
  const text = win.getByRole('textbox', { name: 'Letra de este patrón' });
  await text.fill('Hola guitarra');
  await expect(win.locator('.lyrics .dim')).toHaveText(/^5 sílabas para 4 notas/);
  await page.keyboard.press('Escape');
  await win.locator('.window-header').click();
  await page.keyboard.press('F7');
  await expect(page.locator('.roll .note')).toHaveText(['ho', '-la', 'gui', '-ta']);

  await page.locator('#play').click();
  await expect.poll(async () => Number(await page.getByRole('meter').getAttribute('aria-valuenow'))).toBeGreaterThan(-40);
  await page.locator('#stop').click();
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel').nth(4).locator('.name').click();
  // Tal como se escribió, con lo que aún no tiene nota.
  await expect(text).toHaveValue('Hola guitarra');

  // En otro idioma, la misma letra se parte de otra manera; y un preset no lo cambia.
  await text.fill('rose time');
  await expect(win.locator('.lyrics .dim')).toHaveText(/^4 sílabas/);
  await win.getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'English' }).click();
  await expect(win.locator('.lyrics .dim')).toHaveText(/^2 sílabas/);
  await win.getByRole('button', { name: 'Preset siguiente' }).click();
  await expect(win.getByRole('button', { name: 'Idioma' })).toHaveText('English');
});

test('la letra escrita antes que las notas espera a que lleguen, con sus renglones, y sirve para el karaoke', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Voz', exact: true }).click();
  const row = page.locator('.channel').nth(4);
  await row.locator('.name').click();
  const win = page.locator('.window:has(.window-controls)');
  const text = win.getByRole('textbox', { name: 'Letra de este patrón' });
  await text.fill('Hola, sol\nQue vienes');
  await expect(win.locator('.lyrics .dim')).toHaveText(/^La letra ya está/);
  await saved(page);
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(5);
  for (const step of [0, 4, 8, 12, 14, 15]) await row.locator('.step').nth(step).click();
  await row.locator('.name').click();
  await expect(text).toHaveValue('Hola, sol\nQue vienes');
  await expect(win.locator('.lyrics .dim')).toHaveText(/^6 sílabas para 6 notas/);
  await page.keyboard.press('Escape');

  // Con el patrón en la canción, el karaoke la trae con sus tiempos.
  await page.locator('#open-playlist').click();
  await page.getByRole('dialog', { name: 'Playlist' }).locator('.lanes').click({ position: { x: 5, y: 10 } });
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Karaoke', exact: true }).click();
  await page.locator('.channel .name').nth(5).click();
  const lyrics = page.locator('.tab-visual .lyrics');
  await expect(lyrics.getByRole('button', { name: 'Marcar la letra' })).toBeDisabled();
  await lyrics.getByRole('button', { name: 'Traer de la Voz' }).click();
  await expect(lyrics.getByRole('textbox')).toHaveValue('Hola, sol\nQue vienes');
  await expect(lyrics.locator('.lyrics-lines li')).toHaveCount(2);
  await expect(lyrics.locator('.lyrics-lines b').first()).toHaveText('0:00.0');
});

test('cada sílaba suena distinta, y las pestañas caben en un móvil', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, createSynth, synthSample } = window.studio;
    /** Lo agudo que es lo que suena entre esos segundos: lo que cambia de una muestra a otra, sobre su nivel. */
    const sing = async (word: string) => {
      const state = defaultProject();
      const [c] = state.channels;
      c.synth = createSynth('voice', { human: 0, vibrato: 0 });
      state.patterns[0].notes = { [c.id]: [[0, 8, 57, 0, 0.78, 0, 1, word]] };
      const { channels: [x] } = await renderProject(state, async () => synthSample(() => 0, 0.1), { pattern: 1, ending: 'cut', sampleRate: 48000 });
      /** Lo que hay de una frecuencia, con la nota sostenida. */
      const at = (hz: number) => {
        let [re, im] = [0, 0];
        for (let i = 14400; i < 24000; i++) {
          const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - 14400)) / 9600);
          re += w * x[i] * Math.cos((2 * Math.PI * hz * i) / 48000);
          im += w * x[i] * Math.sin((2 * Math.PI * hz * i) / 48000);
        }
        return Math.hypot(re, im);
      };
      return Object.assign((from: number, to: number) => {
        let [move, level] = [0, 0];
        for (let i = Math.round(from * 48000); i < to * 48000; i++) {
          move += Math.abs(x[i] - x[i - 1]);
          level += Math.abs(x[i]);
        }
        return level > 0 ? move / level : 0;
      }, { at });
    };
    const [sa, sol, i] = [await sing('sa'), await sing('sol'), await sing('i')];
    return { hiss: sa(0.03, 0.08) / sa(0.3, 0.5), start: sol(0.03, 0.08), i: i.at(2420) / i.at(660), a: sa.at(2420) / sa.at(660) };
  });
  // La ese sisea antes de la vocal; y cada vocal tiene lo suyo: la i, arriba; la a, abajo.
  expect(r.hiss).toBeGreaterThan(2.5);
  expect(r.i / r.a).toBeGreaterThan(10);

  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Voz', exact: true }).click();
  await page.locator('.channel .name').nth(4).click();
  const win = page.locator('.window:has(.window-controls)');
  await expect(win.getByRole('textbox')).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  for (const name of ['Letra y voz', 'Canto']) {
    await win.getByRole('tab', { name, exact: true }).click();
    await expect.poll(() => win.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => (e as HTMLElement).checkVisibility() && !e.closest('.piano') && e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
  }
});

test('una voz grabada canta la letra: queda en un clip de audio, y al repetirlo sustituye al de antes', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Voz', exact: true }).click();
  const names = page.locator('.channel .name');
  for (const step of [0, 4, 8]) await page.locator('.channel').nth(4).locator('.step').nth(step).click();
  await names.nth(4).click();
  const win = page.locator('.window:has(.window-controls)');
  const sing = win.getByRole('button', { name: 'Cantar con ella' });
  await win.getByRole('textbox', { name: 'Letra de este patrón' }).fill('la mañana');
  // Se baja la primera vez, y aprenderla lleva unos segundos.
  await sing.click();
  await expect(names).toHaveText(['Kick', 'Clap', 'Hat', 'Snare', 'Voz', 'Voz (cantada)'], { timeout: 30_000 });
  // Con el patrón que canta debajo, y en modo canción: al darle a reproducir suena todo.
  await expect(page.locator('.clip')).toHaveCount(2);
  await expect(page.locator('#mode-song')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#hint')).toContainText('ya está cantada');
  // No cabe en la ayuda: sale entero en un aviso.
  await expect(page.locator('.notice')).toContainText('vuelve a cantarla');
  // La sintética se calla.
  await expect(page.locator('.channel').nth(4).getByRole('button', { name: 'Canal encendido' })).toHaveAttribute('aria-pressed', 'false');

  // Al nivel de una voz solista: no queda enterrada en la mezcla.
  await page.locator('#play').click();
  await expect.poll(async () => Number(await page.getByRole('meter').getAttribute('aria-valuenow'))).toBeGreaterThan(-12);
  await page.locator('#stop').click();

  // Otra letra, y con la otra voz.
  await win.getByRole('textbox', { name: 'Letra de este patrón' }).fill('el mar azul');
  await win.getByRole('button', { name: 'Voz grabada' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Hombre' }).click();
  await sing.click();
  await expect(page.locator('.job')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('.clip')).toHaveCount(2);
  await expect(names).toHaveCount(6);

  // En un idioma sin ninguna voz, no se ofrece.
  await win.getByRole('button', { name: 'Idioma' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Français' }).click();
  await expect(sing).toBeHidden();
});
