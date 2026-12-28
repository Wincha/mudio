import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { audibleTime } from '../../src/core/live-clock.ts';
import { NativeOutput } from '../../src/engines/native-audio.ts';
import { BYTES, NativeClock, NativePort } from '../../src/engines/native-memory.ts';
import type { FromEngine, ToEngine } from '../../src/engines/mail.ts';

const rust = (file: string) => readFileSync(`desktop/src/audio/${file}.rs`, 'utf8');
const page = readFileSync('src/engines/native-memory.ts', 'utf8');

/** Los sitios de `shared.rs`, por su nombre. */
const places: Record<string, number> = {};
for (const [, name, value] of rust('shared').matchAll(/^(?:pub )?const (\w+): usize = ([^;]+);/gm)) {
  places[name] = Function(...Object.keys(places), `return ${value.replace('1 <<', '2 **')}`)(...Object.values(places)) as number;
}

test('la página y el motor de la aplicación usan los mismos sitios y los mismos números', () => {
  expect(BYTES).toBe(places.BYTES);
  const value = (text: string) => Function(...Object.keys(places), `return ${text}`)(...Object.values(places)) as number;
  const seen: string[] = [];
  for (const [, names, values] of page.matchAll(/^(?:export )?const \[([A-Z_, ]+)\] = \[([^\]]+)\];/gm)) {
    names.split(', ').forEach((name, i) => {
      if (!(name in places)) return;
      seen.push(name);
      expect(value(values.split(', ')[i]), name).toBe(places[name]);
    });
  }
  expect(seen).toEqual(expect.arrayContaining(['IN_WRITE', 'IN_READ', 'OUT_WRITE', 'OUT_READ', 'WAITING', 'TICKS', 'WAVE_AT', 'WAVE', 'WAVE_FRAMES', 'IN', 'IN_WORDS', 'OUT', 'OUT_WORDS']));
  const kinds = [...rust('player').matchAll(/^const (SAMPLE|SWAP|TABLE|BANK|IMPULSE|MAIL): usize = (\d+);/gm)].map(([, name, n]) => [name.toLowerCase(), Number(n)]);
  expect(Object.fromEntries(kinds)).toEqual({ sample: 0, swap: 1, table: 2, bank: 3, impulse: 4, mail: 5 });
  expect(page).toContain('{ sample: 0, swap: 1, table: 2, bank: 3, impulse: 4, mail: 5 }');
  expect(rust('player')).toMatch(/const DATA: usize = 64;\nconst CHUNK: usize = 65;/);
});

/** El otro lado: lee lo que manda la página como lo hace `player.rs`, y cuenta cosas. */
class FakeEngine {
  readonly memory = new ArrayBuffer(places.BYTES);
  private readonly counters = new Uint32Array(this.memory, 0, 8);
  private readonly words = new Float64Array(this.memory, 8 * places.IN, places.IN_WORDS);
  private readonly out = new Float64Array(this.memory, 8 * places.OUT, places.OUT_WORDS);
  readonly got: { to: number; kind: number; numbers: number[] }[] = [];
  /** Los audios enteros: de quién, qué es, sus números y sus bytes. */
  readonly audio: { to: number; kind: number; numbers: number[]; bytes: Uint8Array }[] = [];
  private readonly arriving = new Map<number, { kind: number; numbers: number[]; bytes: Uint8Array; done: number }>();

  /** Como si quien lee y quien escribe llevaran ya un rato: los contadores, cerca de dar la vuelta. */
  constructor(from = 2 ** 32 - 1000) { this.counters.fill(from, 0, 4); }

  read(most = Infinity): void {
    const { counters, words } = this;
    const at = (i: number) => words[(counters[1] + i) % words.length];
    for (let n = 0; n < most && counters[0] !== counters[1]; n++) {
      const [size, to, kind] = [at(0), at(1), at(2)];
      const numbers = Array.from({ length: size - 3 }, (_, i) => at(3 + i));
      counters[1] += size;
      if (kind === 64) {
        const [what, bytes, ...rest] = numbers;
        this.arriving.set(to, { kind: what, numbers: rest, bytes: new Uint8Array(bytes), done: 0 });
      } else if (kind === 65) {
        const x = this.arriving.get(to)!;
        const piece = new Uint8Array(Float64Array.from(numbers).buffer).subarray(0, x.bytes.length - x.done);
        x.bytes.set(piece, x.done);
        x.done += piece.length;
      } else this.got.push({ to, kind, numbers });
      const x = this.arriving.get(to);
      if (x && x.done >= x.bytes.length) {
        this.arriving.delete(to);
        this.audio.push({ to, kind: x.kind, numbers: x.numbers, bytes: x.bytes });
        this.got.push({ to, kind: 1000 + x.kind, numbers: [] });
      }
    }
  }

  tell(numbers: number[], samples: number[]): void {
    const packed = new Float64Array(Math.ceil(samples.length / 2));
    new Float32Array(packed.buffer).set(samples);
    for (const x of [1 + numbers.length + packed.length, ...numbers, ...packed]) this.out[this.counters[2]++ % this.out.length] = x;
  }
  get waiting(): boolean { return this.counters[4] !== 0; }
}

const mail = (to: number, kind: number, ...numbers: number[]): ToEngine => ({ to, kind, mail: Float64Array.from(numbers) });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test('los números llegan en orden, también al dar la vuelta la memoria', () => {
  const engine = new FakeEngine();
  const port = new NativePort(engine.memory);
  let sent = 0;
  // Más de lo que cabe, leyendo entre medias.
  for (let turn = 0; turn < 300; turn++) {
    for (let i = 0; i < 10; i++) port.postMessage(mail(i, 3, ...Array.from({ length: 700 }, () => sent++)));
    engine.read();
  }
  expect(engine.got).toHaveLength(3000);
  expect(engine.got.flatMap((m) => m.numbers).every((x, i) => x === i)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test('un audio largo va a trozos: los demás canales no lo esperan, y el suyo sí', () => {
  const engine = new FakeEngine();
  const port = new NativePort(engine.memory);
  // Más de la mitad de lo que cabe, con lados de un número impar de muestras.
  const frames = 3_000_001;
  const channels = [1, 2].map((side) => Float32Array.from({ length: frames }, (_, i) => side * i));
  port.postMessage({ to: 4, data: { type: 'swap', sample: { sampleRate: 44100, channels } } });
  port.postMessage(mail(4, 0, 7));
  port.postMessage(mail(5, 0, 8));
  engine.read();
  expect(engine.got).toEqual([{ to: 5, kind: 0, numbers: [8] }]);
  for (let i = 0; i < 20; i++) {
    vi.advanceTimersByTime(4);
    engine.read();
  }
  expect(engine.got.slice(1)).toEqual([{ to: 4, kind: 1001, numbers: [] }, { to: 4, kind: 0, numbers: [7] }]);
  const [{ numbers, bytes }] = engine.audio;
  expect(numbers).toEqual([44100, frames, 2]);
  const got = new Float32Array(bytes.buffer);
  expect(got.length).toBe(2 * frames);
  expect(channels.every((side, s) => side.every((x, i) => got[s * frames + i] === x))).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test('si nadie lee, lo que no cabe espera su turno y no se pierde', () => {
  const engine = new FakeEngine();
  const port = new NativePort(engine.memory);
  const many = Array.from({ length: 100_000 }, (_, i) => i);
  for (let i = 0; i < 25; i++) port.postMessage(mail(0, 3, i, ...many));
  for (let i = 0; i < 5; i++) {
    engine.read();
    vi.advanceTimersByTime(4);
  }
  engine.read();
  expect(engine.got.map((m) => m.numbers[0])).toEqual(Array.from({ length: 25 }, (_, i) => i));
});

test('un mensaje larguísimo va como el audio, y un sample vacío también llega', () => {
  const engine = new FakeEngine();
  const port = new NativePort(engine.memory);
  const long = Float64Array.from({ length: 400_000 }, (_, i) => i / 3);
  port.postMessage({ to: 2, kind: 4, mail: long });
  port.postMessage({ to: 3, data: { type: 'sample', sample: { sampleRate: 48000, channels: [new Float32Array()] } } });
  for (let i = 0; i < 10; i++) {
    engine.read();
    vi.advanceTimersByTime(4);
  }
  expect(engine.audio.map(({ to, kind, numbers }) => ({ to, kind, numbers }))).toEqual([{ to: 2, kind: 5, numbers: [4] }, { to: 3, kind: 0, numbers: [48000, 0, 1] }]);
  expect(new Float64Array(engine.audio[0].bytes.buffer)).toEqual(long);
});

test('lo que cuenta el motor se reparte entero, y después se le pide que avise', () => {
  const engine = new FakeEngine();
  const port = new NativePort(engine.memory);
  const heard: number[][] = [];
  port.onmessage = ({ data }: MessageEvent<FromEngine>) => heard.push([...data.numbers], [...data.samples]);
  port.receive();
  expect([heard, engine.waiting]).toEqual([[], true]);
  engine.tell([6, 2, 3, 40, 41], [0.5, 0.25, -1]);
  engine.tell([0, 1, 0, -1], []);
  port.receive();
  expect(heard).toEqual([[6, 2, 3, 40, 41], [0.5, 0.25, -1], [0, 1, 0, -1], []]);
});

test('la hora de lo que se oye sale en el reloj de la página, y mejora cuanto antes se lea', () => {
  const memory = new ArrayBuffer(places.BYTES);
  const [ticks, clock] = [new Uint32Array(memory, 0, 8), new Float64Array(memory, 8 * places.CLOCK, places.CLOCK_SIZE)];
  // El reloj de Windows lleva 1000 s más que la página.
  let now = 5000;
  const ctx = new NativeOutput(new NativeClock(memory), 48000, () => now);
  expect([ctx.currentTime, ctx.outputLatency, ctx.getOutputTimestamp().performanceTime]).toEqual([0, 0, 0]);
  const tick = (made: number, at: number) => {
    // Lo que se calcula ahora se oye 20 ms después.
    clock.set([made, made - 960, 1000 + at / 1000, 1000 + at / 1000, 480, 0]);
    ticks[places.TICKS] += 2;
  };
  tick(48000, 5000);
  now = 5007;
  expect(ctx.currentTime).toBe(1);
  expect(ctx.outputLatency).toBeCloseTo(0.02, 9);
  expect(audibleTime(ctx, 5007, 5007)).toBeCloseTo(0.98, 9);
  tick(48480, 5010);
  now = 5010.02;
  expect(audibleTime(ctx, 5010.02, 5010.02)).toBeCloseTo(0.99, 6);
  // Aunque después se lea tarde, ya sabe la diferencia.
  now = 5016;
  expect(audibleTime(ctx, 5016, 5016)).toBeCloseTo(0.99598, 5);
  expect(ctx.baseLatency).toBe(0.01);
});

test('la onda son las últimas muestras de cada lado, de la más vieja a la más nueva', () => {
  const memory = new ArrayBuffer(places.BYTES);
  const sides = [0, 1].map((side) => new Float32Array(memory, 4 * (places.WAVE + side * places.WAVE_FRAMES), places.WAVE_FRAMES));
  const at = 3 * places.WAVE_FRAMES + 5;
  for (let i = at - 100; i < at; i++) sides.forEach((x, side) => { x[i % places.WAVE_FRAMES] = side ? -i : i; });
  new Uint32Array(memory)[places.WAVE_AT] = at;
  const out = new Float32Array(16);
  new NativeClock(memory).wave(out);
  expect([...out]).toEqual([...Array.from({ length: 8 }, (_, i) => at - 8 + i), ...Array.from({ length: 8 }, (_, i) => -(at - 8 + i))]);
});
