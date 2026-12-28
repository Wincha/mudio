import type { Shell } from '../core/shell.ts';
import { CLOCK, CLOCK_SIZE, IN, IN_READ, IN_WORDS, IN_WRITE, BYTES, NativeClock, NativePort, OUT, OUT_READ, OUT_WORDS, OUT_WRITE, Ring, TICKS, WAVE, WAVE_AT, WAVE_FRAMES } from './native-memory.ts';

// Donde la ventana no puede compartir memoria con la aplicación (Linux), la página tiene la suya, con los mismos sitios, y aquí se
// ponen al día: lo que escribe se manda, y lo que cuenta el motor se copia. El otro lado es `desktop/src/audio/remote.rs`.

/** Números que se mandan de cada vez, más o menos: hasta el final del mensaje en el que se pase. */
const SOME = 2 ** 16;
/** Lo que se espera si allí no hay sitio, en ms. */
const FULL = 4;
/** Lo que lleva delante cada respuesta: el reloj, hasta dónde llega la onda y cuántos frames trae. */
const HEAD = CLOCK_SIZE + 2;

export class RemoteMemory {
  readonly port: NativePort;
  readonly clock: NativeClock;
  private readonly memory = new ArrayBuffer(BYTES);
  private readonly counters = new Uint32Array(this.memory, 0, 8);
  private readonly inbox = new Ring(this.counters, IN_WRITE, IN_READ, new Float64Array(this.memory, 8 * IN, IN_WORDS));
  private readonly outbox = new Ring(this.counters, OUT_WRITE, OUT_READ, new Float64Array(this.memory, 8 * OUT, OUT_WORDS));
  private sending = false;

  constructor(private readonly invoke: Shell['invoke'], private readonly failed: (e: unknown) => void = console.error) {
    this.port = new NativePort(this.memory, () => void this.send());
    this.clock = new NativeClock(this.memory);
  }

  /** Lo escrito, en orden y de uno en uno. Lo que llegue mientras tanto va en el siguiente. */
  private async send(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      // Lo que se escribe seguido va junto.
      await undefined;
      while (this.inbox.length > 0) {
        const bytes = new Uint8Array(this.whole().buffer);
        while (!await this.invoke<boolean>('audio_send', bytes)) await new Promise((r) => setTimeout(r, FULL));
      }
    } catch (e) {
      this.failed(e);
    } finally {
      this.sending = false;
    }
  }

  /** Los primeros mensajes, enteros: el motor no espera a los que estén a medias. */
  private whole(): Float64Array<ArrayBuffer> {
    const parts: Float64Array[] = [];
    let count = 0;
    while (count < SOME && this.inbox.length > 0) {
      const [size] = this.inbox.take(1);
      parts.push(Float64Array.of(size), this.inbox.take(size - 1));
      count += size;
    }
    const all = new Float64Array(count);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    return all;
  }

  /** Copia lo que ha contado el motor y lo reparte. Hay que volver a llamarlo siempre: él espera a que haya algo. */
  async hear(): Promise<void> {
    const { counters, memory } = this;
    const answer = await this.invoke<ArrayBuffer>('audio_hear', { seen: counters[WAVE_AT] });
    const head = new Float64Array(answer, 0, HEAD);
    const [at, frames] = [head[CLOCK_SIZE], head[CLOCK_SIZE + 1]];
    Atomics.add(counters, TICKS, 1);
    new Float64Array(memory, 8 * CLOCK, CLOCK_SIZE).set(head.subarray(0, CLOCK_SIZE));
    Atomics.add(counters, TICKS, 1);
    for (const side of [0, 1]) {
      const from = new Float32Array(answer, 8 * HEAD + 4 * side * frames, frames);
      const to = new Float32Array(memory, 4 * (WAVE + side * WAVE_FRAMES), WAVE_FRAMES);
      for (let i = 0; i < frames; i++) to[(at - frames + i) & (WAVE_FRAMES - 1)] = from[i];
    }
    counters[WAVE_AT] = at;
    const words = new Float64Array(answer, 8 * (HEAD + frames));
    if (words.length === 0) return;
    this.outbox.push(words);
    this.port.receive();
  }
}
