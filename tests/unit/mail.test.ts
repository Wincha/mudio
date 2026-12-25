import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { join, MAIL, mixerMail, partMail, REPORT, type FromEngine, type ToEngine } from '../../src/engines/mail.ts';
import { Link } from '../../src/engines/link.ts';

const rust = (file: string) => readFileSync(`crates/dsp/src/${file}.rs`, 'utf8');

test('los mensajes y los partes llevan en la página los mismos números que en el motor', () => {
  const numbers = new Map([...(rust('conductor') + rust('host')).matchAll(/^(?:pub )?const (\w+): usize = (\d+);/gm)].map(([, name, n]) => [name, Number(n)]));
  const names: Partial<Record<keyof typeof MAIL, string>> = { note: 'NOTE_ON', off: 'NOTE_OFF' };
  for (const [name, n] of Object.entries(MAIL)) expect(numbers.get(names[name as keyof typeof MAIL] ?? name.toUpperCase()), name).toBe(n);
  const [, reports] = /pub enum Report \{([\s\S]*?)\n\}/.exec(rust('host'))!;
  expect([...reports.matchAll(/^ {4}(\w+),/gm)].map(([, name]) => name.toLowerCase())).toEqual(Object.keys(REPORT));
  expect(Object.values(REPORT)).toEqual(Object.keys(REPORT).map((_, i) => i));
});

/** Un motor de mentira: apunta lo que le llega y cuenta lo que se le diga. */
function fakeEngine() {
  const sent: ToEngine[] = [];
  const port = { postMessage: (m: ToEngine) => void sent.push(m), onmessage: null as ((e: MessageEvent<FromEngine>) => void) | null };
  const tell = (numbers: number[], samples: number[] = []) =>
    port.onmessage!({ data: { numbers: Float64Array.from(numbers), samples: Float32Array.from(samples) } } as MessageEvent<FromEngine>);
  return { sent, tell, link: new Link(port) };
}

test('cada canal tiene su número, que vuelve a valer cuando acaba de cerrarse, y ya cerrado no manda nada', async () => {
  const { sent, tell, link } = fakeEngine();
  const [a, b] = [link.open(), link.open()];
  a.send({ type: 'route', track: 3 });
  b.send({ type: 'route', track: 4 });
  expect(sent.map((m) => m.to)).toEqual([0, 1, 0, 1]);
  let closed = 0;
  a.close(() => closed++);
  a.send({ type: 'route', track: 5 });
  // Aún se está apagando: su número no está libre.
  link.open();
  expect(sent.slice(4).map((m) => m.to)).toEqual([0, 2]);
  tell([REPORT.closed, 1, 0, 0]);
  expect(closed).toBe(1);
  link.open();
  expect(sent.at(-1)!.to).toBe(0);
  await a.flush();
});

test('en un bloque puede haber varios partes seguidos, cada uno con su audio y para quien sea', async () => {
  const { tell, link } = fakeEngine();
  const part = link.open();
  const heard: [number, number[], number[]][] = [];
  link.onReport = (kind, x, samples) => heard.push([kind, [...x], [...samples]]);
  const [first, second] = [part.flush(), part.flush()];
  tell([REPORT.input, 1, 2, 480, REPORT.pong, 1, 0, 0, REPORT.pong, 1, 0, 0, REPORT.output, 0, 4, REPORT.pong, 1, 0, -1], [0.5, 0.25, 1, 2, 3, 4]);
  await Promise.all([first, second]);
  expect(heard).toEqual([[REPORT.input, [480], [0.5, 0.25]], [REPORT.output, [], [1, 2, 3, 4]], [REPORT.pong, [-1], []]]);
});

test('un mensaje son sus números seguidos, en el orden del motor', () => {
  expect([...join(...mixerMail({ type: 'effect', track: 2, slot: 1, kind: 4, wet: 0.5, params: [7, 8] }))]).toEqual([2, 1, 4, 0.5, 7, 8]);
  expect([...join(...mixerMail({ type: 'sends', track: 2, sends: [{ track: 0, gain: 1 }, { track: 5, gain: 0.5 }] }))]).toEqual([2, 0, 1, 5, 0.5]);
  expect([...join(...partMail({ type: 'synth', synth: { kind: 3, params: [1, 2] } }))]).toEqual([3, 1, 2]);
  expect([...join(...partMail({ type: 'synth', synth: null }))]).toEqual([]);
  expect([...join(...partMail({ type: 'transport', segment: { time: 1, step: 2, stepSeconds: 0.1 } }))]).toEqual([1, 2, 0.1]);
});
