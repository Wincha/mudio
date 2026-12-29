import { expect, test } from 'vitest';
import { audibleTime, avoidHang, HeardClock } from '../../src/core/live-clock.ts';

test('lo que se oye a una hora no va a saltos, aunque el reloj del audio sí', () => {
  let wall = 0;
  // Avanza de 10 en 10 ms, y a veces se para y se pone al día.
  let stuck = 0;
  const ctx = { get currentTime() { return Math.floor((wall - stuck) / 10) / 100; } };
  const clock = new HeardClock(ctx, () => wall);
  const errors: number[] = [];
  for (wall = 0; wall < 3000; wall += 7) {
    stuck = wall % 500 < 20 ? 18 : 0;
    const heard = clock.at(wall);
    if (wall > 200) errors.push(Math.abs(heard * 1000 - wall));
  }
  expect(Math.max(...errors)).toBeLessThan(2);
  // Vale para una hora que ya ha pasado.
  expect(clock.at(wall - 100) * 1000).toBeCloseTo(wall - 100, -1);
});

test('si el audio se para de verdad, el reloj de lo que se oye se vuelve a ajustar', () => {
  let wall = 1000;
  let lost = 0;
  const clock = new HeardClock({ get currentTime() { return (wall - lost) / 1000; } }, () => wall);
  expect(clock.at(1000)).toBeCloseTo(1, 3);
  // Mucho, enseguida; y poco, en cuanto olvida lo de antes.
  [wall, lost] = [1500, 300];
  expect(clock.at(1500)).toBeCloseTo(1.2, 3);
  lost = 330;
  for (; wall < 2700; wall += 16) clock.at(wall);
  expect(clock.at(wall)).toBeCloseTo((wall - 330) / 1000, 2);
});

test('una parada corta que no se recupera se admite en un cuarto de segundo, no al olvidar lo de antes', () => {
  let wall = 1000;
  let lost = 0;
  // Avanza de 10 en 10 ms, como en Firefox.
  const clock = new HeardClock({ get currentTime() { return Math.floor((wall - lost) / 10) / 100; } }, () => wall);
  for (; wall < 2000; wall += 16) clock.at(wall);
  // El equipo, cargado: se pierden 87 ms.
  lost = 87;
  for (; wall < 2300; wall += 16) clock.at(wall);
  for (; wall < 3500; wall += 16) expect(Math.abs(clock.at(wall) * 1000 - (wall - 87)), String(wall)).toBeLessThan(11);
  // Si se pone al día, no se mueve.
  const caught = new HeardClock({ get currentTime() { return (wall - lost) / 1000; } }, () => wall);
  lost = 0;
  for (const end = wall + 3000; wall < end; wall += 16) {
    lost = wall % 1000 < 200 ? 60 : 0;
    if (wall > end - 1900) expect(caught.at(wall) * 1000, String(wall)).toBeCloseTo(wall, 0);
    else caught.at(wall);
  }
});

test('al arrancar el sonido, lo que se creía antes de saber lo que tarda en oírse no se recuerda', () => {
  // Medido en Chromium: el audio arranca a los 60 ms, y lo que tarda en oírse, 40, no lo dice hasta unos 100 después.
  let wall = 24;
  const running = () => Math.max(0, wall - 60) / 1000;
  const ctx = {
    get currentTime() { return running(); },
    get outputLatency() { return wall < 100 ? 0 : wall < 150 ? 0.032 : 0.04; },
  };
  const clock = new HeardClock(ctx, () => wall);
  for (; wall < 300; wall += 8) clock.at(wall);
  for (; wall < 2000; wall += 8) expect(clock.at(wall) * 1000, String(wall)).toBeCloseTo(wall - 100, 0);
});

test('a un Firefox de Linux que se cuelga si se le pregunta mientras suena no se le pregunta lo que tarda en oírse', () => {
  const agent = (system: string, version: number) => `Mozilla/5.0 (${system}; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
  const ask = (userAgent: string) => {
    let asked = 0;
    const ctx = {
      currentTime: 3,
      get outputLatency() { asked++; return 0.5; },
      getOutputTimestamp() { asked++; return { contextTime: 2.5, performanceTime: 1000 }; },
    };
    avoidHang(ctx, userAgent);
    return { heard: audibleTime(ctx, 1000, 1000), asked };
  };
  for (const system of ['X11; Linux x86_64', 'X11; Ubuntu; Linux x86_64', 'Wayland; Linux x86_64']) {
    const { heard, asked } = ask(agent(system, 163));
    expect(asked, system).toBe(0);
    // Con lo que suele tardar.
    expect(heard).toBeLessThan(3);
    expect(heard).toBeGreaterThan(2.9);
  }
  // Desde el 164 ya no se cuelga, y en los demás sistemas, nunca.
  for (const fine of [
    agent('X11; Linux x86_64', 164), agent('Windows NT 10.0; Win64; x64', 162), agent('Macintosh; Intel Mac OS X 10.15', 162),
    'Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
  ]) expect(ask(fine), fine).toEqual({ heard: 2.5, asked: 2 });
});
