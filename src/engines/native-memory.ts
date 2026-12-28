import type { EnginePort } from './link.ts';
import { join, type Data, type FromEngine, type ToEngine } from './mail.ts';

// La memoria que comparten la página y el hilo de audio de la aplicación de escritorio. Los sitios son los de
// `desktop/src/audio/shared.rs`, y los mensajes que solo hay aquí, los de `player.rs`.

export const [IN_WRITE, IN_READ, OUT_WRITE, OUT_READ, WAITING, TICKS, WAVE_AT] = [0, 1, 2, 3, 4, 5, 6];
export const [CLOCK, CLOCK_SIZE] = [8, 6];
export const [WAVE, WAVE_FRAMES] = [64, 8192];
export const [IN, IN_WORDS] = [8256, 2 ** 20];
export const [OUT, OUT_WORDS] = [IN + IN_WORDS, 2 ** 18];
export const BYTES = 8 * (OUT + OUT_WORDS);

/** El audio va a trozos, entre los demás mensajes: qué es, cuántos bytes tiene y sus números, y cada trozo. */
const [DATA, CHUNK] = [64, 65];
/** Lo que puede ser. `mail` es un mensaje tan largo que no cabría de una vez. */
const DATA_KINDS = { sample: 0, swap: 1, table: 2, bank: 3, impulse: 4, mail: 5 } as const;
/** Lo que lleva cada mensaje delante: cuántos números son, para quién y qué es. */
const HEAD = 3;
/** Números de cada trozo de audio. */
const PIECE = 32768;
/** Lo que se espera si no hay sitio, en ms. */
const FULL = 4;

/** Un anillo de números con un solo escritor y un solo lector. Los contadores no paran de subir: su resto es el sitio. */
export class Ring {
  constructor(private readonly counters: Uint32Array, private readonly write: number, private readonly read: number, private readonly words: Float64Array) {}

  get length(): number { return (Atomics.load(this.counters, this.write) - Atomics.load(this.counters, this.read)) >>> 0; }
  get free(): number { return this.words.length - this.length; }

  /** Escribe esas partes seguidas, si caben todas. */
  push(...parts: ArrayLike<number>[]): boolean {
    const { counters, words } = this;
    if (this.free < parts.reduce((n, p) => n + p.length, 0)) return false;
    let at = counters[this.write];
    for (const part of parts) {
      const place = at % words.length;
      const first = Math.min(part.length, words.length - place);
      if (first === part.length) words.set(part, place);
      else {
        const all = Float64Array.from(part);
        words.set(all.subarray(0, first), place);
        words.set(all.subarray(first), 0);
      }
      at += part.length;
    }
    Atomics.store(counters, this.write, at);
    return true;
  }

  /** Lee ese número de números, que son suyos: se pueden quedar. */
  take(count: number): Float64Array<ArrayBuffer> {
    const { counters, words } = this;
    const at = counters[this.read];
    const place = at % words.length;
    const out = new Float64Array(count);
    const first = Math.min(count, words.length - place);
    out.set(words.subarray(place, place + first));
    out.set(words.subarray(0, count - first), first);
    Atomics.store(counters, this.read, at + count);
    return out;
  }
}

/** Un audio por mandar: sus números, sus partes y los bytes que ya se han mandado. */
interface Sending { to: number; head: number[]; parts: Uint8Array[]; bytes: number; sent: number; begun: boolean }
type Waiting = Sending | { to: number; kind: number; mail: ArrayLike<number> };

const bytesOf = (x: ArrayBufferView): Uint8Array => new Uint8Array(x.buffer, x.byteOffset, x.byteLength);

function sending(to: number, kind: number, numbers: ArrayLike<number>, audio: readonly ArrayBufferView[]): Sending {
  const parts = audio.map(bytesOf);
  const bytes = parts.reduce((n, p) => n + p.length, 0);
  return { to, head: [kind, bytes, ...Array.from(numbers)], parts, bytes, sent: 0, begun: false };
}
function audioOf(to: number, data: Data): Sending {
  switch (data.type) {
    case 'sample': case 'swap': {
      const { sampleRate, channels } = data.sample;
      return sending(to, DATA_KINDS[data.type], [sampleRate, channels[0].length, channels.length], channels);
    }
    // Se copia: quien la manda puede seguir cambiándola mientras espera.
    case 'table': return sending(to, DATA_KINDS.table, [data.oscillator], [data.table.slice()]);
    case 'bank': return sending(to, DATA_KINDS.bank, data.zones, [data.pcm]);
    case 'impulse': return sending(to, DATA_KINDS.impulse, [data.track, data.slot], data.sides);
  }
}

/** Un mensaje como lo lee el motor, en uno o varios trozos que empiezan diciendo cuántos números tienen. */
export function* pack(message: ToEngine): Generator<Float64Array<ArrayBuffer>> {
  const next = waitingOf(message);
  if ('mail' in next) return void (yield join([HEAD + next.mail.length, next.to, next.kind], Float64Array.from(next.mail)));
  yield join([HEAD + next.head.length, next.to, DATA], next.head);
  for (; next.sent < next.bytes; next.sent += 8 * PIECE) {
    const count = Math.min(8 * PIECE, next.bytes - next.sent);
    const words = new Float64Array(HEAD + Math.ceil(count / 8));
    words.set([words.length, next.to, CHUNK]);
    copy(next.parts, next.sent, bytesOf(words).subarray(8 * HEAD, 8 * HEAD + count));
    yield words;
  }
}
const waitingOf = (message: ToEngine): Waiting => ('data' in message ? audioOf(message.to, message.data)
  : message.mail.length > IN_WORDS / 4 ? sending(message.to, DATA_KINDS.mail, [message.kind], [message.mail]) : message);

/** Un parte del motor, sin el número que dice lo que ocupa. */
export function reportOf(words: Float64Array<ArrayBuffer>): FromEngine {
  const [, count, length] = words;
  const numbers = words.subarray(0, 3 + count);
  return { numbers, samples: new Float32Array(words.buffer, 8 * numbers.length, length) };
}

/** El motor de la aplicación, con lo que hace falta de un puerto. `receive`, cuando avise de que ha contado algo. */
export class NativePort implements EnginePort {
  onmessage: EnginePort['onmessage'] = null;
  private readonly inbox: Ring;
  private readonly outbox: Ring;
  private readonly counters: Uint32Array;
  /** Lo que no cabía, o va detrás de un audio que aún se está mandando. */
  private queue: Waiting[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly piece = new Float64Array(PIECE);

  /** `wrote`, cada vez que escribe algo: donde la memoria no es la misma, hay que mandarlo. */
  constructor(memory: ArrayBuffer, private readonly wrote?: () => void) {
    this.counters = new Uint32Array(memory, 0, 8);
    this.inbox = new Ring(this.counters, IN_WRITE, IN_READ, new Float64Array(memory, 8 * IN, IN_WORDS));
    this.outbox = new Ring(this.counters, OUT_WRITE, OUT_READ, new Float64Array(memory, 8 * OUT, OUT_WORDS));
  }

  postMessage(message: ToEngine): void {
    const next = waitingOf(message);
    if (this.queue.length === 0 && this.write(next)) return this.wrote?.();
    this.queue.push(next);
    this.pump();
  }

  /** Manda lo que quepa, en orden. Un audio a medias no hace esperar a los demás canales, solo al suyo. */
  private pump(): void {
    const held = new Set<number>();
    let full = false;
    this.queue = this.queue.filter((next) => {
      if (full || held.has(next.to)) return true;
      if (this.write(next)) return false;
      if ('mail' in next) full = true;
      else held.add(next.to);
      return true;
    });
    this.wrote?.();
    if (this.queue.length === 0) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.pump();
    }, FULL);
  }

  /** Si se ha mandado entero. */
  private write(next: Waiting): boolean {
    const { inbox, piece } = this;
    if ('mail' in next) return inbox.push([HEAD + next.mail.length, next.to, next.kind], next.mail);
    // Siempre queda sitio para lo que no puede esperar.
    const room = () => inbox.free > IN_WORDS / 2;
    if (!next.begun && !(next.begun = room() && inbox.push([HEAD + next.head.length, next.to, DATA], next.head))) return false;
    while (next.sent < next.bytes) {
      if (!room()) return false;
      const count = Math.min(8 * PIECE, next.bytes - next.sent);
      copy(next.parts, next.sent, bytesOf(piece).subarray(0, count));
      const words = Math.ceil(count / 8);
      inbox.push([HEAD + words, next.to, CHUNK], piece.subarray(0, words));
      next.sent += count;
    }
    return true;
  }

  /** Reparte lo que haya contado el motor, y le pide que avise cuando haya más. */
  receive(): void {
    const { outbox, counters } = this;
    do {
      while (outbox.length > 0) {
        const [size] = outbox.take(1);
        this.onmessage?.({ data: reportOf(outbox.take(size - 1)) } as MessageEvent<FromEngine>);
      }
      Atomics.store(counters, WAITING, 1);
      // Lo que haya llegado justo antes de pedirlo no se avisa.
    } while (outbox.length > 0);
  }
}

/** Copia en `out` lo que hay desde ese byte, con las partes una detrás de otra. */
function copy(parts: readonly Uint8Array[], from: number, out: Uint8Array): void {
  let done = 0;
  for (const part of parts) {
    if (from >= part.length) {
      from -= part.length;
      continue;
    }
    const some = part.subarray(from, from + out.length - done);
    out.set(some, done);
    done += some.length;
    from = 0;
    if (done === out.length) return;
  }
}

/** Por dónde va el audio: todo en frames menos las horas, en segundos, y lo que tarda en llegar lo que entra. */
export interface Moment { made: number; heard: number; heardAt: number; now: number; period: number; input: number }

/** El reloj y la onda de lo que suena. */
export class NativeClock {
  private readonly ticks: Uint32Array;
  private readonly clock: Float64Array;
  private readonly sides: readonly Float32Array[];

  constructor(memory: ArrayBuffer) {
    this.ticks = new Uint32Array(memory, 0, 8);
    this.clock = new Float64Array(memory, 8 * CLOCK, CLOCK_SIZE);
    this.sides = [0, 1].map((side) => new Float32Array(memory, 4 * (WAVE + side * WAVE_FRAMES), WAVE_FRAMES));
  }

  /** Cuántas veces se ha escrito. */
  get turn(): number { return Atomics.load(this.ticks, TICKS); }

  read(): Moment {
    for (;;) {
      const turn = this.turn;
      const [made, heard, heardAt, now, period, input] = this.clock;
      // Impar, a medio escribir; otro, ha cambiado mientras se leía.
      if (turn % 2 === 0 && this.turn === turn) return { made, heard, heardAt, now, period, input };
    }
  }

  /** Lo último que ha sonado: los dos lados, uno detrás de otro, de la más vieja a la más nueva. */
  wave(out: Float32Array): void {
    const frames = out.length / 2;
    const from = Atomics.load(this.ticks, WAVE_AT) - frames;
    this.sides.forEach((side, s) => {
      for (let i = 0; i < frames; i++) out[s * frames + i] = side[(from + i) & (WAVE_FRAMES - 1)];
    });
  }
}
