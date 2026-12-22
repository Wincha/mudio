import { expect, test, type Locator, type Page } from '@playwright/test';

test('los mandos grabados se oyen en lo exportado: volumen, tono, silencio, pista y efecto, en el patrón y en la canción', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const make = () => {
      const state = defaultProject();
      state.bpm = 150; // Un paso, 0,1 s.
      const [a] = state.channels;
      Object.assign(a, { volume: 1, mixerTrack: 1 });
      state.patterns[0].notes = { [a.id]: [0, 4, 8, 12].map((at): [number, number, number, number, number, number] => [at, 0, 60, 0, 0.78, 0]) };
      state.clips = [{ pattern: 1, track: 0, start: 0 }];
      return { state, id: a.id };
    };
    const sample = async () => synthSample(() => 0.5, 0.35);
    type State = ReturnType<typeof make>['state'];
    const render = async (state: State, options: object = { pattern: 1 }) =>
      (await renderProject(state, sample, { ending: 'cut', sampleRate: 48000, ...options })).channels;
    /** El nivel de los dos lados a esa hora. */
    const at = ([l, r]: Float32Array[], ...seconds: number[]) => seconds.map((s) => [l, r].map((x) => Number(x[Math.round(s * 48000)].toFixed(3))));
    const { state: volume, id } = make();
    volume.patterns[0].lanes = { [`c${id}.volume`]: [0, 1, 4, 0.5, 8, 0], [`c${id}.pan`]: [4, 1] };
    const { state: mute } = make();
    mute.patterns[0].lanes = { [`c${id}.muted`]: [0, 1, 8, 0] };
    mute.channels[0].muted = true;
    const { state: track } = make();
    track.lanes = { 't1.volume': [4, 0], 't0.volume': [8, 0.8] };
    const { state: fx } = make();
    fx.mixer = [{ track: 1, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }],
      effects: [{ slot: 2, id: 'delay', on: true, mix: 0, params: { time: 4, feedback: 0 } }] }];
    fx.patterns[0].lanes = { 't1.fx2.mix': [0, 0, 4, 1, 8, 0] };
    const { state: pitch } = make();
    pitch.patterns[0].lanes = { [`c${id}.pitch`]: [4, 1] };
    pitch.channels[0].pitchRange = 12;
    const loop = await render(volume, { pattern: 1, ending: 'loop' });
    return {
      volume: at(await render(volume), 0.2, 0.6, 1),
      loop: at(loop, 0.2, 0.6, 1),
      mute: at(await render(mute), 0.2, 0.6, 1),
      track: at(await render(track, {}), 0.2, 0.6, 1),
      fx: at(await render(fx), 0.2, 0.6, 1),
      // Una octava más arriba dura la mitad.
      pitch: at(await render(pitch), 0.2, 0.3, 0.5, 0.65),
    };
  });
  const same = (x: number) => [x, x];
  expect(r.volume).toEqual([same(0.5), [0, 0.125], same(0)]);
  expect(r.loop).toEqual(r.volume);
  expect(r.mute).toEqual([same(0), same(0), same(0.5)]);
  expect(r.track).toEqual([same(0.5), same(0), same(0)]);
  expect(r.fx[0]).toEqual(same(0.5));
  expect(r.fx[1]).not.toEqual(same(0.5));
  expect(r.fx[2][0]).toBeCloseTo(0.5, 2);
  expect(r.pitch).toEqual([same(0.5), same(0.5), same(0.5), same(0)]);
});

const value = (page: Page, name: string) => page.locator('.channel').first().getByRole('slider', { name }).getAttribute('aria-valuenow').then(Number);
const events = (page: Page) => page.getByRole('dialog', { name: 'Eventos' });

async function openEvents(page: Page) {
  await page.locator('#record').click();
  await page.getByRole('button', { name: 'Ver los eventos grabados' }).click();
  await expect(events(page)).toBeVisible();
}
/** Empieza a grabar sin cuenta atrás. */
async function record(page: Page, what: string) {
  await page.locator('#record').click();
  const panel = page.getByRole('dialog', { name: 'Grabar' });
  await panel.getByLabel('Cuenta atrás').uncheck();
  await panel.getByRole('button', { name: what }).click();
  await panel.getByRole('button', { name: 'Empezar a grabar' }).click();
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'true');
}
/** Arrastra un mando hacia arriba o hacia abajo. */
async function turn(page: Page, knob: Locator, by: number) {
  const box = (await knob.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - by / 2);
  await page.mouse.move(x, y - by);
}

test('grabando, los mandos que se mueven quedan como eventos, se ven moverse al sonar y se deshacen de una vez', async ({ page }) => {
  await page.goto('/');
  const row = page.locator('.channel').first();
  const volume = row.getByRole('slider', { name: 'Volumen' });
  await row.locator('.step').first().click();
  await record(page, 'Solo mandos');
  await page.waitForTimeout(700);
  await turn(page, volume, -200);
  expect(await value(page, 'Volumen')).toBe(0);
  await page.waitForTimeout(200);
  await page.mouse.up();
  await row.locator('.led').click();
  await page.locator('#record').click();
  await expect(page.locator('#record')).toHaveAttribute('aria-pressed', 'false');
  // Suena en bucle: sube al empezar cada vuelta y baja donde se bajó.
  await expect.poll(() => value(page, 'Volumen'), { intervals: [20] }).toBe(78);
  await expect.poll(() => value(page, 'Volumen'), { intervals: [20] }).toBe(0);
  await expect(volume).toHaveAttribute('data-moves');
  await page.keyboard.press('Space');
  await expect.poll(() => value(page, 'Volumen')).toBe(78);
  await expect(row.locator('.led')).toHaveAttribute('aria-pressed', 'true');

  await openEvents(page);
  await expect(events(page).locator('.event-name span')).toHaveText(['Kick · Volumen', 'Kick · Activo']);
  await page.keyboard.press('Control+z');
  await expect(events(page).locator('.event-row')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(events(page).locator('.event-row')).toHaveCount(2);
  // Se guardan con el proyecto.
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(volume).toHaveAttribute('data-moves');
  await openEvents(page);
  await events(page).getByRole('button', { name: 'Quitar los eventos de «Kick · Volumen»' }).click();
  await expect(events(page).locator('.event-row')).toHaveCount(1);
  await expect(volume).not.toHaveAttribute('data-moves');
});

test('un mando se añade tocándolo y se dibuja; en la canción van aparte, y siguen a su efecto si se mueve', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#mode-song').click();
  await openEvents(page);
  await expect(events(page).getByRole('button', { name: 'Toca un mando' })).toBeDisabled();
  await page.locator('#open-mixer').click();
  const slots = page.locator('.slot');
  await slots.nth(0).locator('.slot-name').click();
  await page.getByRole('menu').getByText('Delay').click();
  const mix = slots.nth(0).getByRole('slider', { name: 'Mezcla' });
  await mix.focus();
  await page.keyboard.press('ArrowUp');
  await events(page).locator('.window-title').dispatchEvent('pointerdown');
  await page.evaluate(() => document.getElementById('open-mixer')!.click());
  await events(page).getByRole('button', { name: 'Añadir «Pista 1 · Delay · Mezcla»' }).click();
  const graph = events(page).locator('.event-graph');
  const box = (await graph.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + 2);
  await page.mouse.up();
  const line = () => graph.locator('.line').getAttribute('d');
  expect(await line()).toMatch(/^M0 0\.69.*V0\.0\d+H1$/);
  await page.locator('#mode-pattern').click();
  await expect(events(page).locator('.event-row')).toHaveCount(0);
  await page.locator('#mode-song').click();
  await page.locator('#open-mixer').click();
  await slots.nth(0).locator('.slot-grip').focus();
  await page.keyboard.press('ArrowDown');
  await expect(slots.nth(1).getByRole('slider', { name: 'Mezcla' })).toHaveAttribute('data-moves');
  await expect(events(page).locator('.event-row')).toHaveCount(1);
  await slots.nth(1).locator('.slot-remove').click();
  await expect(events(page).locator('.event-row')).toHaveCount(0);
});

test('el tempo se graba como un mando: se dibuja, suena y el campo lo sigue', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const bpm = page.locator('#bpm');
  await bpm.focus();
  await page.keyboard.press('ArrowUp');
  await expect(bpm).toHaveValue('131');
  await page.keyboard.press('Tab');
  await openEvents(page);
  await events(page).getByRole('button', { name: 'Añadir «Tempo»' }).click();
  // La segunda mitad del patrón, a tope.
  const graph = events(page).locator('.event-graph');
  const box = (await graph.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.55, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + 1);
  await page.mouse.up();
  await expect(bpm).toHaveAttribute('data-moves');
  await page.locator('#play').click();
  // Tan deprisa, esa mitad dura poco: se mira en cada fotograma.
  const reaches = (above: number) => page.waitForFunction((n) => (document.getElementById('bpm') as HTMLInputElement).valueAsNumber > n, above, { polling: 'raf', timeout: 4000 });
  await reaches(400);
  await expect(bpm).toHaveValue('131');
  await page.locator('#stop').click();
  await expect(bpm).toHaveValue('131');
});
