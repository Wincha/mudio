import { expect, test, type Page } from '@playwright/test';
import { environmentHas } from './stored.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
});

const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });

test('el reloj cuenta lo que ha pasado o lo que queda, y se acuerda', async ({ page }) => {
  const clock = page.locator('#console').getByRole('button', { name: 'Tiempo de la canción' });
  await expect(clock).toHaveText('0:00:00');
  await page.locator('#play').click();
  await expect.poll(() => clock.textContent()).toMatch(/^0:0[01]:\d\d$/);
  await expect.poll(() => clock.textContent()).not.toBe('0:00:00');
  await page.locator('#stop').click();
  await expect(clock).toHaveText('0:00:00');

  // Un patrón de 16 pasos a 130: 1,84 s.
  await clock.click();
  await expect(clock).toHaveText('−0:01:84');
  await page.locator('#bpm').fill('120');
  await page.locator('#bpm').press('Enter');
  await expect(clock).toHaveText('−0:02:00');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(page.locator('#bpm')).toHaveValue('120');
  await expect(clock).toHaveText('−0:02:00');

  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  const mode = settings(page).getByRole('button', { name: 'Tiempo de la canción' });
  await expect(mode).toHaveText('El que queda');
  await mode.click();
  await page.getByRole('menuitemcheckbox', { name: 'El que ha pasado' }).click();
  await expect(clock).toHaveText('0:00:00');
});

/** Centésimas que marca el reloj. */
const hundredths = (text: string | null) => {
  const [m, s, c] = text!.split(':').map(Number);
  return (m * 60 + s) * 100 + c;
};

test('reproducir pausa y sigue donde iba, parar vuelve al principio y el espacio reproduce o para', async ({ page }) => {
  const clock = page.locator('#console').getByRole('button', { name: 'Tiempo de la canción' });
  const play = page.locator('#play');
  await expect(play).toHaveAttribute('title', 'Reproducir o pausar (Ctrl+espacio)');
  // Una vuelta de 4 s: las comprobaciones no la cruzan.
  await page.locator('#bpm').fill('60');
  await page.locator('#bpm').press('Enter');
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => hundredths(await clock.textContent())).toBeGreaterThan(30);
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  const paused = hundredths(await clock.textContent());
  await page.waitForTimeout(300);
  expect(hundredths(await clock.textContent())).toBe(paused);
  // Sigue desde ahí, no desde el principio.
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  expect(hundredths(await clock.textContent())).toBeGreaterThanOrEqual(paused - 5);
  await expect.poll(async () => hundredths(await clock.textContent())).toBeGreaterThan(paused);

  await page.locator('#stop').click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await expect(clock).toHaveText('0:00:00');
  // Parado del todo, volver a reproducir empieza por el principio.
  await page.keyboard.press('Space');
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => hundredths(await clock.textContent())).toBeGreaterThan(20);
  await page.keyboard.press('Space');
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await expect(clock).toHaveText('0:00:00');
  // Ctrl+espacio pausa, como el botón; en pausa, el espacio sigue.
  await play.click();
  await expect.poll(async () => hundredths(await clock.textContent())).toBeGreaterThan(30);
  await page.keyboard.press('Control+Space');
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  expect(hundredths(await clock.textContent())).toBeGreaterThan(30);
  const again = hundredths(await clock.textContent());
  await page.keyboard.press('Space');
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  expect(hundredths(await clock.textContent())).toBeGreaterThanOrEqual(again - 5);
});

test('en el móvil no hay botón de parar: reproducir para y vuelve al principio', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const clock = page.locator('#console').getByRole('button', { name: 'Tiempo de la canción' });
  await expect(page.locator('#stop')).toBeHidden();
  await expect(page.locator('#play')).toHaveAttribute('title', 'Reproducir o parar (espacio)');
  await page.locator('#play').click();
  await expect.poll(async () => hundredths(await clock.textContent())).toBeGreaterThan(20);
  await page.locator('#play').click();
  await expect(clock).toHaveText('0:00:00');
});

/** Cuántos puntos dibujados tiene el visualizador. */
const drawn = (page: Page) => page.locator('#visualizer canvas').evaluate((c: HTMLCanvasElement) => {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
  return n;
});

test('el visualizador enseña el espectro o la onda de lo que suena, o nada, y se cambia pulsándolo', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const visualizer = page.locator('#console').getByRole('button', { name: 'Visualizador' });
  await expect(visualizer).toHaveAttribute('data-mode', 'spectrum');
  expect(await drawn(page)).toBe(0);
  // Un bombo en cada negra, sin parar.
  for (const step of [0, 4, 8, 12]) await page.locator('.channel').first().locator('.step').nth(step).click();
  await page.locator('#play').click();
  for (const mode of ['spectrum', 'wave']) {
    await expect(visualizer).toHaveAttribute('data-mode', mode);
    await expect.poll(() => drawn(page), { intervals: [20] }).toBeGreaterThan(20);
    await visualizer.click();
  }
  await expect(visualizer).toHaveAttribute('data-mode', 'off');
  await page.waitForTimeout(300);
  expect(await drawn(page)).toBe(0);
  await page.locator('#play').click();

  await environmentHas(page, '"visualizer":"off"');
  await page.reload();
  await expect(visualizer).toHaveAttribute('data-mode', 'off');
  await page.locator('#settings').click();
  await page.locator('#settings-look').click();
  const mode = settings(page).getByRole('button', { name: 'Visualizador' });
  await expect(mode).toHaveText('Apagado');
  await mode.click();
  await page.getByRole('menuitemcheckbox', { name: 'Onda' }).click();
  await expect(visualizer).toHaveAttribute('data-mode', 'wave');
});

test('la carga del audio se ve en la consola', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const cpu = page.getByRole('status', { name: 'Carga del audio' });
  await expect(cpu).toHaveText(/^CPU\d+ %$/);
  await cpu.click();
  const graph = page.getByRole('dialog', { name: 'Carga del audio, último minuto' });
  await expect(graph).toContainText('kHz');
  // Dos medidas por segundo: la línea crece sola.
  await expect.poll(() => graph.locator('path').getAttribute('d')).toMatch(/L/);
  await page.keyboard.press('Escape');
  await expect(graph).toHaveCount(0);
});

test('el volumen general baja todo lo que suena, también al exportar, y va con el proyecto', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });

  const volume = page.locator('#console').getByRole('slider', { name: 'Volumen general' });
  await expect(volume).toHaveAttribute('aria-valuenow', '100');
  await volume.focus();
  await page.keyboard.press('ArrowDown');
  await expect(volume).toHaveAttribute('aria-valuenow', '99');
  await page.waitForTimeout(700);
  await page.keyboard.press('Control+z');
  await expect(volume).toHaveAttribute('aria-valuenow', '100');
  await page.keyboard.press('Control+y');
  await expect(volume).toHaveAttribute('aria-valuenow', '99');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(volume).toHaveAttribute('aria-valuenow', '99');

  await page.goto('/bench.html');
  const peaks = await page.evaluate(async () => {
    const { renderProject, defaultProject, synthSample } = window.studio;
    const peak = async (volume: number) => {
      const state = { ...defaultProject(), volume };
      state.patterns[0].notes = { 1: [[0, 4, 60, 0, 0.78, 0]] };
      const { channels } = await renderProject(state, async () => synthSample(() => 0.5, 0.5), { pattern: 1, ending: 'cut', sampleRate: 48000 });
      return Math.round(Math.max(...channels[0].subarray(4800)) * 1000) / 1000;
    };
    return [await peak(1), await peak(0.5)];
  });
  expect(peaks[1]).toBeCloseTo(peaks[0] / 2, 2);
});
