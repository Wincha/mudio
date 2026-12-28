import { expect, test } from 'vitest';
import { createFrames } from '../../src/ui/frames.ts';

/** Una pantalla de esa frecuencia. */
function screen(hz: number, cost = () => 1) {
  const TICK = 0.05;
  let now = 1000;
  let turn = 0;
  let asked: FrameRequestCallback[] = [];
  let timers: { at: number; run(): void }[] = [];
  /** Los fotogramas que se han pedido al navegador: cada uno le cuesta, se pinte algo o no. */
  let count = 0;
  /** Mientras pinta, el navegador no hace nada más. */
  let busy = 0;
  const frames = createFrames({
    request: (run) => asked.push(run), later: (run, ms) => timers.push({ at: now + ms, run }), now: () => now,
    painted(run) {
      busy = now + cost();
      timers.push({ at: busy, run });
    },
  });
  return {
    ...frames,
    get idle() { return asked.length === 0 && timers.length === 0; },
    get now() { return now; },
    get asked() { return count; },
    /** Pasa ese tiempo, en ms. */
    run(ms: number) {
      for (const end = now + ms; now < end; now += TICK) {
        if (now < busy) continue;
        const due = timers.filter((t) => t.at <= now);
        timers = timers.filter((t) => t.at > now);
        due.forEach((t) => t.run());
        if (Math.floor((now * hz) / 1000) === turn) continue;
        turn = Math.floor((now * hz) / 1000);
        const all = asked;
        if (all.length > 0) count++;
        asked = [];
        all.forEach((f) => f(now));
      }
    },
  };
}
/** Las veces por segundo que se mueve algo que no para. */
function rate(hz: number, cost?: number): number {
  const s = screen(hz, () => cost ?? 1);
  let count = 0;
  const step = () => {
    count++;
    s.next(step);
  };
  s.next(step);
  s.run(1000);
  // Mientras cambia lo que cuesta, alguno se pide antes de tiempo.
  expect(s.asked - count).toBeLessThanOrEqual(cost ? 3 : 0);
  return count;
}

test('en una pantalla corriente se pinta cada fotograma, y en una rápida se salta alguno', () => {
  for (const hz of [60, 75, 90, 100]) expect(rate(hz)).toBeCloseTo(hz, -1);
  expect(rate(120)).toBeCloseTo(60, -1);
  expect(rate(144)).toBeCloseTo(72, -1);
  expect(rate(165)).toBeCloseTo(82, -1);
  expect(rate(240)).toBeCloseTo(80, -1);
});

test('si cada fotograma cuesta mucho, van menos: siempre queda la mitad del tiempo para lo demás', () => {
  expect(rate(60, 6)).toBeCloseTo(60, -1);
  const slow = rate(60, 16);
  expect(slow).toBeGreaterThan(24);
  expect(slow).toBeLessThan(40);
  // Por lento que sea el equipo, algo se mueve.
  expect(rate(60, 60)).toBeGreaterThan(6);
  // Uno suelto que tarda no cambia nada, y al ir rápido otra vez vuelven todos.
  let cost = 2;
  const s = screen(60, () => cost);
  let count = 0;
  const step = () => {
    count++;
    s.next(step);
  };
  s.next(step);
  const during = (ms: number) => {
    const before = count;
    s.run(ms);
    return (count - before) / ms * 1000;
  };
  during(500);
  cost = 100;
  during(17);
  cost = 2;
  expect(during(1000)).toBeGreaterThan(54);
  cost = 25;
  during(2000);
  expect(during(1000)).toBeLessThan(25);
  cost = 2;
  during(2000);
  expect(during(1000)).toBeGreaterThan(54);
});

test('todo lo que se mueve va en los mismos fotogramas, y sin nada que mover no se pide ninguno', () => {
  const s = screen(144);
  const seen: [string, number][] = [];
  const loop = (name: string, times: number) => {
    let left = times;
    const step = (now: number) => {
      seen.push([name, now]);
      if (--left > 0) s.next(step);
    };
    s.next(step);
  };
  loop('a', 10);
  s.run(1000 / 144);
  loop('b', 9);
  s.run(1000);
  const at = (name: string) => seen.filter((x) => x[0] === name).map((x) => x[1]);
  expect(at('a')).toHaveLength(10);
  expect(at('b')).toEqual(at('a').slice(1));
  expect(s.idle).toBe(true);
});

test('lo que ya no hace falta se quita antes de que llegue', () => {
  const s = screen(60);
  let count = 0;
  const [first, second] = [s.next(() => count++), s.next(() => count += 10)];
  s.drop(first);
  s.drop(0);
  s.run(50);
  expect([count, first > 0, second > first]).toEqual([10, true, true]);
  // Y desde otro del mismo fotograma.
  s.next(() => s.drop(later));
  const later = s.next(() => count++);
  s.run(50);
  expect(count).toBe(10);
});

test('con la fluidez entera van todos los de la pantalla, y con la de ahorro, unos treinta', () => {
  const at = (hz: number, how: 'auto' | 'full' | 'low') => {
    const s = screen(hz);
    s.setSmooth(how);
    let count = 0;
    const step = () => {
      count++;
      s.next(step);
    };
    s.next(step);
    s.run(1000);
    return count;
  };
  expect(at(144, 'full')).toBeCloseTo(144, -1);
  for (const hz of [60, 120, 144]) {
    expect(at(hz, 'low')).toBeGreaterThan(26);
    expect(at(hz, 'low')).toBeLessThan(34);
  }
});
