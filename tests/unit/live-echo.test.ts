import { expect, test } from 'vitest';
import { LiveEcho } from '../../src/core/live-echo.ts';
import { NO_NOTE_FX, type Echo } from '../../src/core/note-fx.ts';

function setup(change: Partial<Echo>) {
  const played: number[][] = [];
  const echo: Echo = { ...NO_NOTE_FX.echo, count: 3, feed: 0.5, time: 2, pitch: 12, ...change };
  const round = (x: number) => Math.round(x * 1000) / 1000;
  const live = new LiveEcho({ echo: () => echo, stepSeconds: () => 0.125, play: (...all) => played.push(all.map(round)) });
  return { live, played, echo, run: (from: number, to: number) => { for (let t = from; t < to; t += 0.025) live.tick(t); } };
}

test('lo tocado se repite a su tiempo, más flojo, en su tono y con lo que duró', () => {
  const { live, played, run } = setup({});
  live.press(60, 0.8, 1);
  live.release(60, 1.1);
  run(1.1, 2);
  expect(played).toEqual([[72, 0.4, 1.25, 0.1], [84, 0.2, 1.5, 0.1], [96, 0.1, 1.75, 0.1]]);
  expect(live.busy).toBe(false);
});

test('con la tecla pulsada, cada eco dura hasta el siguiente; al callar no queda ninguno, ni se recupera lo perdido', () => {
  const { live, played, run, echo } = setup({ pitch: 0 });
  live.press(60, 1, 0);
  run(0, 0.2);
  expect(played).toEqual([[60, 0.5, 0.25, 0.25]]);
  live.clear();
  run(0.2, 1);
  expect(played).toHaveLength(1);
  live.press(60, 1, 2, 0.1);
  live.tick(5);
  expect(played).toHaveLength(1);
  // Lo que se sale del teclado no suena; y sin ecos, no espera.
  echo.pitch = 40;
  live.press(120, 1, 6);
  run(6, 7);
  expect(played).toHaveLength(1);
  echo.count = 0;
  live.press(60, 1, 8);
  live.tick(8);
  expect(live.busy).toBe(false);
});
