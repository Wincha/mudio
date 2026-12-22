import { expect, test } from '@playwright/test';
import type { PackedNote } from '../../src/core/project-state.ts';

/** Una canción cargada: 24 canales, 128 clips de patrón, 48 de audio y 16 curvas que mueven volúmenes. */
async function bigSong(): Promise<number[]> {
  const { defaultProject, encodeProject } = window.studio;
  const s = defaultProject();
  s.channels = Array.from({ length: 24 }, (_, i) => ({ ...structuredClone(s.channels[i % 4]), id: i + 1, name: `C${i + 1}`, mixerTrack: i + 1 }));
  s.patterns = Array.from({ length: 16 }, (_, p) => ({
    id: p + 1, name: '', notes: Object.fromEntries(s.channels.map((c) => [c.id, Array.from({ length: 8 }, (_, i): PackedNote => [i * 2, 0, 60, 0, 0.4, 0])])),
  }));
  s.clips = Array.from({ length: 128 }, (_, i) => ({ pattern: (i % 16) + 1, track: i % 8, start: (i >> 1) * 16 }));
  for (let i = 0; i < 48; i++) s.clips.push({ audio: (i % 24) + 1, seconds: 0.4, track: 20 + (i % 10), start: i * 20 });
  for (let i = 0; i < 16; i++) {
    s.patterns.push({ id: 17 + i, name: `V${i}`, length: 64, notes: {}, curve: { target: `c${i + 1}.volume`, points: [[0, 0.2], [0.5, 1, 0.3], [1, 0.2]] } });
    s.clips.push({ pattern: 17 + i, track: 40 + (i % 10), start: (i % 8) * 64 });
  }
  s.lastPattern = 40;
  return [...new Uint8Array(await (await encodeProject(s, [], [], { compression: 'store' })).arrayBuffer())];
}

// Lo que gasta la página, sin el audio. Con otra carga en la máquina no vale. Los topes son anchos: avisan de un
// disparate, y lo fino se ve en los números.
test('banco de la interfaz', async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/bench.html');
  const file = await page.evaluate(bigSong);
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const spent = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!.value;
  /** Tanto por ciento del hilo de la página en esos ms. */
  const busy = async (ms: number) => {
    const before = await spent();
    await page.waitForTimeout(ms);
    return ((await spent()) - before) / ms * 1e5;
  };
  await page.evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'grande.mudio'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, file);
  await expect(page.locator('.channel')).toHaveCount(24);
  await page.locator('#open-playlist').click();
  await page.waitForTimeout(1500);
  const idle = await busy(3000);

  await page.locator('.playlist .pick', { hasText: 'V3' }).click();
  await page.getByRole('button', { name: 'Dibujar la curva…' }).click();
  const point = (await page.locator('.curve .lfo-point').nth(1).boundingBox())!;
  await page.evaluate(() => {
    const svg = document.querySelector('.curve svg')!;
    const times: number[] = [];
    Object.assign(window, { times });
    let from = 0;
    addEventListener('pointermove', () => { from = performance.now(); }, true);
    svg.addEventListener('pointermove', () => {
      void document.body.offsetHeight;
      times.push(performance.now() - from);
    });
  });
  await page.mouse.move(point.x + 5, point.y + 5);
  await page.mouse.down();
  for (let i = 0; i < 40; i++) await page.mouse.move(point.x + 5 + (i % 20) * 3, point.y + 5 + (i % 30));
  await page.mouse.up();
  const drag = (await page.evaluate(() => (window as unknown as { times: number[] }).times)).sort((a, b) => a - b);

  await page.locator('#mode-song').click();
  await page.waitForTimeout(1500);
  await page.locator('#play').click();
  await page.waitForTimeout(1500);
  const playing = await busy(4000);
  const f = (x: number) => x.toFixed(1);
  console.log(`interfaz, canción grande
  En reposo: ${f(idle)} % · sonando, con el playlist: ${f(playing)} %
  Arrastrar un punto de una curva, ms: mediana ${f(drag[drag.length >> 1])} · p95 ${f(drag[Math.floor(drag.length * 0.95)])}`);
  expect(idle).toBeLessThan(5);
  expect(drag[drag.length >> 1]).toBeLessThan(12);
});
