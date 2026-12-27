import { expect, test } from 'vitest';
import { Link } from '../../src/engines/link.ts';
import { NativeRender } from '../../src/engines/native-render.ts';
import { MAIL, REPORT } from '../../src/engines/mail.ts';

/** Lo que contesta el otro proceso: los frames, los partes y los dos lados. */
function answer(reports: number[], left: number[], right: number[]): ArrayBuffer {
  const numbers = [left.length, reports.length, ...reports];
  const bytes = new ArrayBuffer(8 * numbers.length + 8 * left.length);
  new Float64Array(bytes, 0, numbers.length).set(numbers);
  new Float32Array(bytes, 8 * numbers.length).set([...left, ...right]);
  return bytes;
}

test('los mensajes van a otro proceso en orden, y vuelve el audio con los partes del motor', async () => {
  const calls: { command: string; args: unknown; id?: string }[] = [];
  const invoke = async (command: string, args?: unknown, options?: { headers: Record<string, string> }) => {
    calls.push({ command, args, id: options?.headers.render });
    if (command === 'render_open') return 7;
    if (command === 'render_run') return answer([5, REPORT.latency, 1, 0, 64], [0.5, 0.25], [0, 1]);
  };
  const plugins = [{ number: 3, path: 'a.vst3', class: 'x', state: '00', name: 'A' }];
  const render = new NativeRender({ invoke: invoke as never }, 48000, plugins);
  const link = new Link(render.port);
  const told: number[][] = [];
  link.onReport = (kind, x) => told.push([kind, ...x]);
  const part = link.open();
  const samples = Float32Array.from({ length: 70000 }, (_, i) => i);
  part.send({ type: 'sample', sample: { sampleRate: 44100, channels: [samples] } });
  await part.flush();
  part.send({ type: 'gains', left: 0.5, right: 1 });
  const sides = await render.run(2);
  expect(sides.map((x) => [...x])).toEqual([[0.5, 0.25], [0, 1]]);
  expect(told.filter(([kind]) => kind !== REPORT.pong)).toEqual([[REPORT.latency, 64]]);

  expect(calls[0]).toMatchObject({ command: 'render_open', args: { order: { rate: 48000, frames: 2, plugins } } });
  expect(calls.at(-1)).toMatchObject({ command: 'render_run', args: { id: 7 } });
  const fed = calls.filter((c) => c.command === 'render_feed');
  expect(fed.every((c) => c.id === '7')).toBe(true);
  const words = new Float64Array(Uint8Array.from(fed.flatMap((c) => [...c.args as Uint8Array])).buffer);
  const messages: Float64Array[] = [];
  for (let at = 0; at < words.length; at += words[at]) messages.push(words.subarray(at + 1, at + words[at]));
  // Abrir, el sample con sus números, en dos trozos, y los volúmenes. Las preguntas se contestan aquí.
  expect(messages.map(([to, kind]) => [to, kind])).toEqual([[0, MAIL.open], [0, 64], [0, 65], [0, 65], [0, MAIL.gains]]);
  expect([...messages[1].subarray(2)]).toEqual([0, 280000, 44100, 70000, 1]);
  const audio = new Float32Array(Float64Array.from([...messages[2].subarray(2), ...messages[3].subarray(2)]).buffer);
  expect(audio).toEqual(samples);
});

test('al cancelar se cierra el otro proceso', async () => {
  const calls: string[] = [];
  const invoke = (command: string) => {
    calls.push(command);
    return command === 'render_run' ? new Promise(() => {}) : Promise.resolve(1);
  };
  const cancel = new AbortController();
  const render = new NativeRender({ invoke: invoke as never }, 48000, []);
  const run = render.run(100, { signal: cancel.signal });
  setTimeout(() => cancel.abort());
  await expect(run).rejects.toThrow('abort');
  expect(calls).toContain('render_cancel');
});
