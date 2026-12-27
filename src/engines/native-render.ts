import type { Shell } from '../core/shell.ts';
import type { EnginePort } from './link.ts';
import { MAIL, REPORT, type ToEngine } from './mail.ts';
import { pack, reportOf } from './native-memory.ts';

/** Un plugin de lo que se calcula, con el número con el que lo conoce el motor: `Seated`, en `desktop/src/offline.rs`. */
export interface RenderPlugin { number: number; path: string; class: string; state: string; name: string }

/** Bytes que se mandan de cada vez. */
const BATCH = 2 ** 23;

/**
 * El motor de la aplicación, calculando sin que suene: en otro proceso y con sus propios plugins. Primero se le dice todo por
 * `port`, que lo guarda, y `run` lo manda y espera lo que salga.
 */
export class NativeRender {
  private readonly messages: ToEngine[] = [];
  readonly port: EnginePort = {
    onmessage: null,
    postMessage: (message) => {
      if ('mail' in message && message.kind === MAIL.ping) {
        // Todavía no hay motor, pero lo de antes ya no se pierde.
        const numbers = Float64Array.of(REPORT.pong, 1, 0, message.to);
        queueMicrotask(() => this.port.onmessage?.({ data: { numbers, samples: new Float32Array() } } as MessageEvent));
        return;
      }
      // Quien manda una tabla de ondas puede seguir cambiándola.
      this.messages.push('data' in message && message.data.type === 'table' ? { ...message, data: { ...message.data, table: message.data.table.slice() } } : message);
    },
  };

  constructor(private readonly shell: Pick<Shell, 'invoke'>, private readonly rate: number, private readonly plugins: readonly RenderPlugin[]) {}

  /** Los dos lados. Si se cancela, rechaza con su motivo. */
  async run(frames: number, { signal, progress }: { signal?: AbortSignal; progress?(done: number): void } = {}): Promise<Float32Array<ArrayBuffer>[]> {
    const { invoke } = this.shell;
    signal?.throwIfAborted();
    const id = await invoke<number>('render_open', { order: { rate: this.rate, frames, plugins: this.plugins } });
    const heard = (e: Event) => {
      const { detail } = e as CustomEvent<{ id: number; done: number }>;
      if (detail.id === id) progress?.(detail.done);
    };
    globalThis.addEventListener?.('render', heard);
    let cancel = () => {};
    const stopped = new Promise<never>((_, reject) => { cancel = () => reject(signal!.reason); });
    signal?.addEventListener('abort', cancel);
    const work = async () => {
      signal?.throwIfAborted();
      for (const bytes of this.batches()) await invoke('render_feed', bytes, { headers: { render: String(id) } });
      return invoke<ArrayBuffer>('render_run', { id });
    };
    try {
      return this.read(await Promise.race([work(), stopped]));
    } catch (e) {
      void invoke('render_cancel', { id }).catch(console.error);
      throw e;
    } finally {
      signal?.removeEventListener('abort', cancel);
      globalThis.removeEventListener?.('render', heard);
    }
  }

  /** Los mensajes, seguidos, en trozos que no pasen de `BATCH`: uno solo nunca es tan largo. */
  private *batches(): Generator<Uint8Array<ArrayBuffer>> {
    let bytes = new Uint8Array(BATCH);
    let count = 0;
    for (const message of this.messages) {
      for (const words of pack(message)) {
        if (count + words.byteLength > BATCH) {
          yield bytes.subarray(0, count);
          bytes = new Uint8Array(BATCH);
          count = 0;
        }
        bytes.set(new Uint8Array(words.buffer), count);
        count += words.byteLength;
      }
    }
    if (count > 0) yield bytes.subarray(0, count);
  }

  private read(answer: ArrayBuffer): Float32Array<ArrayBuffer>[] {
    const [frames, count] = new Float64Array(answer, 0, 2);
    const reports = new Float64Array(answer, 16, count);
    for (let at = 0; at < count; at += reports[at]) this.port.onmessage?.({ data: reportOf(reports.slice(at + 1, at + reports[at])) } as MessageEvent);
    return [0, 1].map((side) => new Float32Array(answer, 16 + 8 * count + 4 * frames * side, frames));
  }
}
