import { expect, test } from 'vitest';
import { LiveArp } from '../../src/core/live-arp.ts';
import { NO_NOTE_FX, type Arpeggio } from '../../src/core/note-fx.ts';

const STEP = 0.125;
function setup(change: Partial<Arpeggio>, stepAt: (t: number) => number | undefined = () => undefined) {
  const played: [number, number, number, number][] = [];
  let arp: Arpeggio = { ...NO_NOTE_FX.arp, mode: 'up', time: 1, gate: 0.5, ...change };
  const live = new LiveArp({ arp: () => arp, stepSeconds: () => STEP, stepAt, play: (note, velocity, when, seconds) => played.push([note, velocity, Math.round(when * 1000) / 1000, seconds]) });
  return { live, played, set: (next: Partial<Arpeggio>) => { arp = { ...arp, ...next }; }, run: (from: number, to: number) => { for (let t = from; t < to; t += 0.025) live.tick(t); } };
}

test('la primera nota suena al pulsar, y las demás a su ritmo mientras se aguanten', () => {
  const { live, played, run } = setup({});
  live.press(60, 0.5, 1);
  live.press(64, 0.8, 1.001);
  run(1, 1.3);
  expect(played).toEqual([[60, 0.5, 1, STEP / 2], [64, 0.8, 1.125, STEP / 2], [60, 0.5, 1.25, STEP / 2], [64, 0.8, 1.375, STEP / 2]]);
  expect(live.release(60)).toBe(true);
  expect(live.release(99)).toBe(false);
  live.release(64);
  const before = played.length;
  run(1.4, 2);
  expect(played).toHaveLength(before);
  expect(live.busy).toBe(false);
});

test('octavas y repeticiones, con la fuerza de su tecla', () => {
  const { live, played, run } = setup({ range: 2, repeat: 2, mode: 'down' });
  live.press(60, 0.5, 0);
  run(0, 0.5);
  expect(played.map(([n, v]) => [n, v]).slice(0, 4)).toEqual([[72, 0.5], [72, 0.5], [60, 0.5], [60, 0.5]]);
});

test('con la canción sonando, tras la primera va en su rejilla', () => {
  const { live, played, run } = setup({ time: 2 }, (t) => t / STEP);
  // Se pulsa en el paso 8,8: la siguiente es en el 10, y no en el 10,8.
  live.press(60, 1, 8.8 * STEP);
  run(8.8 * STEP, 13 * STEP);
  expect(played.map(([, , when]) => when / STEP).map((s) => Math.round(s * 100) / 100)).toEqual([8.8, 10, 12]);
  // Pulsada justo antes de un golpe, se salta ese, que ya es ella.
  live.clear();
  played.length = 0;
  live.press(60, 1, 21.9 * STEP);
  run(21.9 * STEP, 24.5 * STEP);
  expect(played.map(([, , when]) => Math.round((when / STEP) * 100) / 100)).toEqual([21.9, 24]);
});

test('al apagarlo con teclas pulsadas, calla; tras una parada no recupera lo perdido', () => {
  const { live, played, run, set } = setup({});
  live.press(60, 1, 0);
  live.tick(10);
  expect(played.length).toBeLessThanOrEqual(3);
  set({ mode: 'off' });
  run(10.2, 11);
  expect(live.busy).toBe(false);
});
