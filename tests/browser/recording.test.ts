import { expect, test, type Locator, type Page } from '@playwright/test';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';

const level = async (page: Page) => Number(await page.getByRole('meter').getAttribute('aria-valuenow'));
const record = (page: Page) => page.locator('#record');
const panel = (page: Page) => page.getByRole('dialog', { name: 'Grabar' });

/** Con un teclado MIDI de mentira ya conectado. */
async function open(page: Page) {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Teclado');`);
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await page.locator('.midi').getByRole('button', { name: 'Conectar' }).click();
  await expect(page.locator('.midi-device')).toHaveCount(1);
  await page.locator('#settings').click();
}

/**
 * Toca una melodía: nota, fuerza, cuándo y cuánto, en pasos desde ahora. Con `start`, lo pulsa justo antes. Cada
 * nota lleva la hora a la que se toca, como las de un teclado de verdad: con la máquina cargada, los temporizadores
 * de la página se retrasan. Con `since`, desde esa hora.
 */
const play = async (page: Page, notes: [number, number, number, number][], start?: Locator, since?: number) => page.evaluate(async ([notes, button, since]) => {
  const { fakeMidi } = window as unknown as { fakeMidi: FakeMidi };
  const step = 15000 / Number((document.getElementById('bpm') as HTMLInputElement).value);
  (button as HTMLElement | null)?.click();
  const from = since ?? performance.now();
  const at = (steps: number) => new Promise((done) => setTimeout(done, from + steps * step - performance.now()));
  await Promise.all(notes.map(async ([note, velocity, start, length]) => {
    await at(start);
    fakeMidi.playAt('Teclado', from + start * step, 0x90, note, velocity);
    await at(start + length);
    fakeMidi.playAt('Teclado', from + (start + length) * step, 0x80, note, 0);
  }));
}, [notes, start ? await start.elementHandle() : null, since] as const);

/** Pulsa «play» y espera a que se oiga el cuarto paso o uno posterior. Contesta cuál es, y su hora. */
const heardStep = (page: Page) => page.evaluate(() => new Promise<{ step: number; time: number }>((done) => {
  const steps = [...document.querySelector('.channel')!.querySelectorAll('.step')];
  // En cuanto se marca, no en el fotograma siguiente: con el equipo cargado, puede tardar.
  const seen = new MutationObserver(() => {
    const step = steps.findIndex((s) => s.classList.contains('now'));
    if (step < 4) return;
    seen.disconnect();
    done({ step, time: performance.now() });
  });
  for (const s of steps) seen.observe(s, { attributeFilter: ['class'] });
  document.getElementById('play')!.click();
}));

/** Las notas que enseña el piano roll. */
async function notes(page: Page) {
  if (!await page.locator('.roll').isVisible()) await page.keyboard.press('F7');
  return page.locator('.roll .note').evaluateAll((all) => all.map((n) => {
    const { start, length, note } = (n as HTMLElement).dataset;
    return { start: Number(start), length: Number(length), note: Number(note), strength: Number((n as HTMLElement).style.getPropertyValue('--strength')) };
  }).sort((a, b) => a.start - b.start));
}

test('el metrónomo toca cada tiempo en su frame, más fuerte el primero, y la cuenta atrás va antes', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Metronome, createMaster } = window.studio;
    const render = async (use: (m: Awaited<ReturnType<typeof Metronome.create>>) => void) => {
      const ctx = new OfflineAudioContext(2, 96000, 48000);
      const metronome = await Metronome.create(ctx, await createMaster(ctx));
      use(metronome);
      await metronome.flush();
      const x = (await ctx.startRendering()).getChannelData(0);
      const onsets: number[][] = [];
      for (let i = 1, quiet = 1000; i < x.length; i++) {
        if (Math.abs(x[i]) < 0.002) { quiet++; continue; }
        if (quiet > 2000) onsets.push([Math.round(i / 10), Math.round(Math.max(...x.subarray(i, i + 400)) * 10)]);
        quiet = 0;
      }
      return onsets;
    };
    // A 0,1 s el paso, un tiempo cada 0,4 s.
    const segment = { time: 0.1, step: 4, stepSeconds: 0.1 };
    return {
      off: await render((m) => m.follow(segment)),
      on: await render((m) => { m.on = true; m.sync(8); m.follow(segment); }),
      count: await render((m) => { m.count(1.7, 0.1); }),
      cut: await render((m) => { m.count(1.7, 0.1); m.silence(); }),
    };
  });
  expect(r.off).toEqual([]);
  expect(r.on.map(([at]) => Math.round(at / 48))).toEqual([10, 50, 90, 130, 170]);
  // Con el compás empezado en el 8, ese es el fuerte.
  expect(r.on[1][1]).toBeGreaterThan(r.on[0][1]);
  expect(r.on[0][1]).toBe(r.on[2][1]);
  expect(r.count.map(([at]) => Math.round(at / 48))).toEqual([10, 50, 90, 130]);
  expect(r.cut).toEqual([]);
});

test('se graba lo que se toca, con cuenta atrás, en su sitio y con su fuerza, y se deshace de una vez', async ({ page }) => {
  await open(page);
  await record(page).click();
  // Una nota en la cuenta atrás, que no cuenta, y tres después. Medio compás de margen: con la máquina cargada, la
  // música puede tardar en arrancar.
  await play(page, [[40, 100, 2, 1], [60, 127, 24, 2], [64, 64, 28, 1], [67, 99, 32, 2]], panel(page).getByRole('button', { name: 'Empezar a grabar' }));
  await expect(record(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  await record(page).click();
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');
  const all = await notes(page);
  expect(all.map((n) => n.note)).toEqual([60, 64, 67]);
  expect(all.map((n) => Math.round(n.strength * 127))).toEqual([127, 64, 99]);
  expect(Math.abs(all[1].start - all[0].start - 4)).toBeLessThan(0.6);
  expect(Math.abs(all[2].start - all[1].start - 4)).toBeLessThan(0.6);
  expect(all[0].start).toBeGreaterThan(1);
  expect(all[0].start).toBeLessThan(9);
  expect(Math.abs(all[0].length - 2)).toBeLessThan(0.6);
  await page.locator('#undo').click();
  await expect(page.locator('.roll .note')).toHaveCount(0);
  await page.locator('#redo').click();
  await expect(page.locator('.roll .note')).toHaveCount(3);
});

test('con el teclado del ordenador, ajustado a la rejilla y en una vuelta más larga', async ({ page }) => {
  await open(page);
  await record(page).click();
  await panel(page).getByRole('group', { name: 'Ajustar notas' }).getByRole('button', { name: '1', exact: true }).click();
  await panel(page).getByRole('group', { name: 'Compases' }).getByRole('button', { name: '2', exact: true }).click();
  await panel(page).getByLabel('Cuenta atrás').uncheck();
  await panel(page).getByRole('button', { name: 'Empezar a grabar' }).click();
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(2300);
  await page.keyboard.down('KeyZ');
  await page.waitForTimeout(300);
  await page.keyboard.up('KeyZ');
  // Parar la música también termina, y con Alt+R se graba otra vez sin preguntar.
  await page.keyboard.press('Space');
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false');
  const [note, ...rest] = await notes(page);
  expect(rest).toEqual([]);
  expect(note.start).toBeGreaterThanOrEqual(17);
  expect(note.start % 1).toBe(0);
  await page.keyboard.press('Alt+r');
  await expect(record(page)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');
  await expect(record(page)).toHaveAttribute('aria-pressed', 'false');
  // Se recuerda cómo se graba.
  await record(page).click();
  await expect(panel(page).getByLabel('Cuenta atrás')).not.toBeChecked();
});

test('en el piano roll se graba solo con el metrónomo, sin que suenen los demás canales', async ({ page }) => {
  await open(page);
  await page.locator('.channel').nth(1).locator('.step').first().click();
  await page.keyboard.press('F7');
  await page.locator('#mode-song').click();
  await page.locator('.record-tools .select-box').click();
  await page.getByRole('menu').getByText('Solo metrónomo').click();
  await page.locator('.record-tool').click();
  await expect(page.locator('.record-tool')).toHaveAttribute('aria-pressed', 'true');
  // Graba en el patrón, también si se estaba en la canción.
  await expect(page.locator('#mode-pattern')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => level(page), { intervals: [10] }).toBeGreaterThan(-20);
  const flashes = await page.evaluate(async () => {
    const light = document.querySelectorAll('.channel')[1].querySelector<HTMLElement>('.pilot')!;
    let seen = 0;
    const until = performance.now() + 4200;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      seen += Number(light.style.opacity);
    }
    return seen;
  });
  expect(flashes).toBe(0);
  await page.locator('.record-tool').click();
  await expect(page.locator('.record-tool')).toHaveAttribute('aria-pressed', 'false');
});

test('mientras suena la canción se toca una melodía, y queda en el playlist', async ({ page }) => {
  await open(page);
  await page.locator('.channel').first().locator('.step').first().click();
  await page.locator('.channel .select').nth(2).click();
  await page.locator('#open-playlist').click();
  await page.locator('.playlist .lanes').click({ position: { x: 5, y: 10 } });
  await expect(page.locator('.clip')).toHaveCount(1);
  await page.locator('#mode-song').click();
  await page.keyboard.press('Alt+r');
  await play(page, [[60, 100, 20, 1], [62, 100, 24, 1]]);
  await page.keyboard.press('Alt+r');
  await page.keyboard.press('Space');
  await expect(page.locator('.clip')).toHaveCount(2);
  await expect(page.locator('#pattern')).toHaveText('Patrón 1');
  expect(await notes(page)).toEqual([]);
  // Al coger el clip se ve lo grabado, en el canal que se tocó.
  await page.keyboard.press('F7');
  await page.locator('.clip').nth(1).click({ force: true });
  await expect(page.locator('#pattern')).toHaveText('Patrón 2');
  expect(await notes(page)).toHaveLength(2);
});

test('lo que se toca sin grabar se recupera: en el patrón si está libre, y si no, en uno nuevo', async ({ page }) => {
  await open(page);
  const recover = panel(page).getByRole('button', { name: 'Recuperar lo tocado' });
  await record(page).click();
  await expect(recover).toBeDisabled();
  await page.keyboard.press('Escape');

  // Parado: la primera nota va al principio.
  await play(page, [[60, 100, 1, 2], [64, 60, 4, 1]]);
  await record(page).click();
  await recover.click();
  const first = await notes(page);
  expect(first.map((n) => n.note)).toEqual([60, 64]);
  expect(first[0].start).toBe(0);
  expect(first[1].start).toBeCloseTo(3, 1);
  expect(first[0].length).toBeCloseTo(2, 1);
  await expect(page.locator('#pattern')).toHaveText('Patrón 1');

  // Es un solo paso de deshacer.
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.roll .note')).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(page.locator('.roll .note')).toHaveCount(2);

  // Otra vez, con el atajo: el canal ya tiene notas, así que va a un patrón nuevo.
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.locator('#pattern')).toHaveText('Patrón 2');
  await expect(page.locator('.roll .note')).toHaveCount(2);
});

test('lo tocado mientras sonaba el patrón se recupera en su sitio, y con varias tomas se elige', async ({ page }) => {
  await open(page);
  await play(page, [[72, 100, 0, 1]]);
  // Se toca a la vez que se oye un paso: lo que tarde en arrancar el sonido no cuenta.
  const { step, time } = await heardStep(page);
  await play(page, [[60, 100, 0, 1], [62, 100, 2, 1]], undefined, time);
  await page.locator('#stop').click();
  await page.keyboard.press('Alt+Shift+R');
  await expect(page.getByRole('menuitem', { name: /^\d notas · hace/ })).toHaveCount(2);
  await page.getByRole('menuitem', { name: /^2 notas/ }).click();
  const taken = await notes(page);
  expect(taken.map((n) => n.note)).toEqual([60, 62]);
  expect(taken[1].start - taken[0].start).toBeCloseTo(2, 1);
  expect(taken[0].start).toBeGreaterThan(step - 0.1);
  expect(taken[0].start).toBeLessThan(step + 1);
});
