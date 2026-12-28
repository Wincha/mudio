import { expect, test } from 'vitest';
import type { FromEngine } from '../../src/engines/mail.ts';
import { RemoteMemory } from '../../src/engines/remote-memory.ts';
import { NativeOutput } from '../../src/engines/native-audio.ts';

/** Una aplicación que apunta lo que le llega y cuenta lo que se le diga. */
function app(answers: ArrayBuffer[] = [], room = () => true) {
  const got: number[][] = [];
  const invoke = async (command: string, args: unknown) => {
    await Promise.resolve();
    if (command === 'audio_hear') return answers.shift()!;
    if (!room()) return false;
    got.push([...new Float64Array((args as Uint8Array<ArrayBuffer>).slice().buffer)]);
    return true;
  };
  return { got, memory: new RemoteMemory(invoke as never, (e) => { throw e; }) };
}
const rest = () => new Promise((r) => setTimeout(r, 20));

test('lo que se escribe seguido se manda junto, en orden y con los mensajes enteros', async () => {
  let turns = 2;
  const { got, memory } = app([], () => turns-- <= 0);
  memory.port.postMessage({ to: 3, kind: 0, mail: [1, 2] } as never);
  memory.port.postMessage({ to: 3, kind: 1, mail: [] } as never);
  await rest();
  memory.port.postMessage({ to: 4, kind: 2, mail: [9] } as never);
  await rest();
  expect(got).toEqual([[5, 3, 0, 1, 2, 3, 3, 1], [4, 4, 2, 9]]);
});

test('un audio largo llega entero, a trozos', async () => {
  const { got, memory } = app();
  const pcm = Float32Array.from({ length: 700_000 }, (_, i) => i);
  memory.port.postMessage({ to: 1, data: { type: 'sample', sample: { sampleRate: 48000, channels: [pcm] } } } as never);
  await rest();
  const floats: number[] = [];
  for (const words of got) {
    for (let at = 0; at < words.length; at += words[at]) if (words[at + 2] === 65) floats.push(...new Float32Array(Float64Array.from(words.slice(at + 3, at + words[at])).buffer));
  }
  expect(got.length).toBeGreaterThan(2);
  expect(floats.length).toBe(pcm.length);
  expect(floats.every((x, i) => x === i)).toBe(true);
});

test('lo que cuenta el motor deja puestos el reloj y la onda, y llega como en Windows', async () => {
  const wave = new Float32Array(new ArrayBuffer(8 * 2 * 1));
  wave.set([0.5, 0.25, -0.5, -0.25]);
  const words = [7, 6, 2, 1, 100, 200, new Float64Array(Float32Array.of(0.75, 0).buffer)[0]];
  const answer = Float64Array.of(512, 100, 1, 1.5, 256, 0, 2, 2, ...new Float64Array(wave.buffer), ...words);
  const { memory } = app([answer.buffer]);
  const heard: FromEngine[] = [];
  memory.port.onmessage = ({ data }) => heard.push(data);
  await memory.hear();
  expect(memory.clock.read()).toEqual({ made: 512, heard: 100, heardAt: 1, now: 1.5, period: 256, input: 0 });
  const out = new Float32Array(4);
  memory.clock.wave(out);
  expect([...out]).toEqual([0.5, 0.25, -0.5, -0.25]);
  expect(heard).toHaveLength(1);
});

test('entre noticia y noticia el reloj sigue, sin pasarse y sin volver atrás', () => {
  let page = 10_000;
  let moment = { made: 48000, heard: 0, heardAt: 5, now: 5, period: 384, input: 0 };
  const ctx = new NativeOutput({ read: () => moment }, 48000, () => page, true);
  expect(ctx.currentTime).toBeCloseTo(1);
  page += 50;
  expect(ctx.currentTime).toBeCloseTo(1.05);
  page += 5000;
  expect(ctx.currentTime).toBeCloseTo(1.3);
  // El motor se ha quedado atrás.
  moment = { ...moment, made: 48000 * 1.1, now: 10.05 };
  expect(ctx.currentTime).toBeCloseTo(1.3);
  moment = { ...moment, made: 48000 * 1.5 };
  expect(ctx.currentTime).toBeCloseTo(1.5);
});
