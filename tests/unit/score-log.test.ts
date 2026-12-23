import { expect, test } from 'vitest';
import { ScoreLog } from '../../src/core/score-log.ts';

const STEP = 125;
/** Toca notas de un canal: nota, cuándo y cuánto, en pasos. Con `playing`, el transporte va por ahí. */
function play(log: ScoreLog<string>, notes: [number, number, number][], from = 0, playing?: (step: number) => { step: number; index: number }) {
  const all = notes.flatMap(([note, start, length]) => [{ at: start, note, on: true }, { at: start + length, note, on: false }]).sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on));
  for (const { at, note, on } of all) {
    if (on) log.on('a', note, 0.5, from + at * STEP, playing?.(at));
    else log.off('a', note, from + at * STEP);
  }
}
const brief = (notes: readonly { note: number; start: number; length: number }[] | undefined) => notes?.map((n) => [n.note, n.start, n.length]);

test('parado, lo tocado empieza en el principio, al tempo de la canción', () => {
  const log = new ScoreLog<string>();
  play(log, [[60, 3, 2], [64, 5.5, 1], [67, 5.5, 4]], 9000);
  const [take] = log.takes(20000);
  expect(take.count).toBe(3);
  expect(brief(take.notes(STEP, 0.5).get('a'))).toEqual([[60, 0, 2], [64, 2.5, 1], [67, 2.5, 4]]);
  // Sin rejilla que seguir, no se ajusta.
  play(log, [[60, 0, 1], [62, 1.3, 1]], 60000);
  expect(log.takes(90000)[0].notes(STEP, 1).get('a')![1].start).toBeCloseTo(1.3);
});

test('sonando, cada nota cae donde se tocó, y se ajusta a la rejilla', () => {
  const log = new ScoreLog<string>();
  // Un patrón de 32 pasos que va por la tercera vuelta: la frase empieza en su segundo compás.
  play(log, [[60, 0, 1], [62, 2.1, 1], [64, 30, 1]], 0, (at) => ({ step: 84 + at, index: (84 + at) % 32 }));
  const [take] = log.takes(9000);
  expect(brief(take.notes(STEP, 0.5).get('a'))).toEqual([[60, 4, 1], [62, 6, 1], [64, 34, 1]]);
  expect(take.lap).toBe(16);
});

test('cuatro segundos de silencio, o parar y arrancar, son otra toma; las últimas, primero', () => {
  const log = new ScoreLog<string>();
  play(log, [[60, 0, 1]], 0);
  play(log, [[61, 0, 1], [62, 20, 1]], 5000);
  play(log, [[63, 0, 1]], 5000 + 22 * STEP, (at) => ({ step: at, index: at }));
  // El transporte ha vuelto atrás.
  play(log, [[64, 0, 1]], 5000 + 24 * STEP, (at) => ({ step: at, index: at }));
  expect(log.takes(20000).map((t) => [...t.notes(STEP, 0).values()].flat().map((n) => n.note))).toEqual([[64], [63], [61, 62], [60]]);
  for (let i = 0; i < 9; i++) play(log, [[70 + i, 0, 1]], 60000 * (i + 1));
  expect(log.takes(1e7)).toHaveLength(5);
  expect(log.takes(9 * 60000 + 30000)[0].ago).toBeCloseTo(29.875);
});

test('de una toma que no cabe en un patrón queda el final, en compases enteros', () => {
  const log = new ScoreLog<string>();
  play(log, Array.from({ length: 60 }, (_, i): [number, number, number] => [i, i * 10, 1]));
  const notes = log.takes(1e6)[0].notes(STEP, 0).get('a')!;
  // 590 pasos: sobran 78, que son cinco compases.
  expect(notes.at(-1)).toMatchObject({ note: 59, start: 510 });
  expect(notes[0]).toMatchObject({ note: 8, start: 0 });
});

test('una nota tenida no corta la toma, y la que sigue pulsada llega hasta ahora', () => {
  const log = new ScoreLog<string>();
  log.on('a', 48, 0.5, 0);
  log.on('a', 60, 0.5, 10000);
  log.off('a', 60, 10125);
  const takes = log.takes(12500);
  expect(takes).toHaveLength(1);
  expect(brief(takes[0].notes(STEP, 0).get('a'))).toEqual([[48, 0, 100], [60, 80, 1]]);
  expect(log.takes(0)).toHaveLength(1);
});

test('la misma nota pulsada otra vez cierra la de antes; un canal que se va se lleva las suyas', () => {
  const log = new ScoreLog<string>();
  log.on('a', 60, 0.5, 0);
  log.on('a', 60, 0.5, 250);
  log.on('b', 62, 0.5, 250);
  log.off('a', 60, 500);
  log.off('b', 62, 500);
  log.off('b', 99, 500);
  expect(brief(log.takes(500)[0].notes(STEP, 0).get('a'))).toEqual([[60, 0, 2], [60, 2, 2]]);
  expect(log.takes(500, (c) => c === 'b')[0].count).toBe(1);
  expect(log.takes(500, () => false)).toEqual([]);
});
