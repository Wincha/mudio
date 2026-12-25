import { EVERYONE, MAIL, type FromEngine, type ToEngine } from '../engines/mail.ts';
import { Feeder } from './feeder.ts';

/** Lo que se usa del motor desde aquí. Una instancia lleva todos los canales, el mezclador y la salida. */
export interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number): void;
  out_ptr(side: number): number;
  /** Dónde escribir lo que entra. */
  in_ptr(side: number): number;

  /** Dónde escribir un mensaje de esos números, y dárselo a un canal o, con -1, a todo. Ver `engines/mail.ts`. */
  mail_ptr(length: number): number;
  command(part: number, kind: number): void;
  /** Toca un bloque de todos los canales, cada uno en su pista. */
  conduct(frame: number, frames: number): void;
  /** Un canal suelto: queda en `out_ptr`. Contesta 1 si se ha cerrado. */
  conduct_alone(part: number, frame: number, frames: number, now: number): number;
  /** Mezcla en una pista lo que haya en `out_ptr`. */
  mix_track(track: number, frames: number): void;
  /** Lo que ha entrado, que está en `in_ptr`, a quien lo escuche. Con `sound` a 0, no hay nada conectado. */
  hear(frames: number, sound: number): void;
  /** La mezcla, con todo ya en sus pistas. `now`, como `Date.now()`. */
  conduct_end(frames: number, now: number): void;
  /** Lo que se ha tardado en hacer el bloque. */
  report_load(ms: number, frames: number): void;
  /** Cuántos números hay que contar a la página, y cuántas muestras. Tras leerlos, `reports_sent`. */
  reports(): number;
  reports_ptr(): number;
  report_samples(): number;
  report_samples_ptr(): number;
  reports_sent(): void;

  /** Elige el canal del que hablan todas las de este grupo. */
  select_channel(index: number): void;
  alloc_sample(frames: number, channels: number, sampleRate: number): number;
  begin_sample(frames: number, channels: number, sampleRate: number): number;
  chunk_ptr(): number;
  chunk_size(): number;
  push_chunk(count: number): void;
  commit_sample(): void;
  /** Dónde escribir la tabla, o 0 si el instrumento no usa. */
  synth_table(oscillator: number, frames: number): number;
  /** Dónde escribir los samples (de 16 bits), o 0 si no usa o no caben. No suena hasta `synth_bank_ready`. */
  synth_bank(zones: number, frames: number): number;
  synth_bank_zones(): number;
  synth_bank_ready(): void;

  /** Dónde escribir la respuesta al impulso (la izquierda y, detrás, la derecha), o 0 si no usa. */
  effect_impulse(track: number, slot: number, frames: number): number;
  effect_impulse_ready(track: number, slot: number): void;
}

/** Lo más largo que puede ser un bloque. Es `MAX_BLOCK` de `lib.rs`. */
const MAX_BLOCK = 4096;

/** El motor en un hilo de audio: le da lo que llega por el puerto, y por él manda lo que cuente. */
export class Engine {
  readonly dsp: Dsp;
  private readonly views: Record<'in' | 'out', Float32Array[]> = { in: [], out: [] };
  private readonly feeders: (Feeder | undefined)[] = [];
  /** El instrumento de cada canal. */
  private readonly synths: (number | undefined)[] = [];

  constructor(wasm: ArrayBuffer, private readonly port: MessagePort) {
    this.dsp = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports as unknown as Dsp;
    this.dsp.init(sampleRate);
    port.onmessage = ({ data }: MessageEvent<ToEngine>) => {
      this.receive(data);
      // Parado no hay bloques, y puede haber alguien esperando.
      this.report();
    };
  }

  private receive(message: ToEngine): void {
    const { dsp } = this;
    const { to } = message;
    if ('data' in message) {
      const { data } = message;
      if (data.type !== 'impulse') return this.feeders[to]?.receive(data);
      const { track, slot, sides } = data;
      const frames = sides[0].length;
      const ptr = dsp.effect_impulse(track, slot, frames);
      if (!ptr) return;
      const place = new Float32Array(dsp.memory.buffer, ptr, 2 * frames);
      sides.forEach((x, i) => place.set(x, i * frames));
      return dsp.effect_impulse_ready(track, slot);
    }
    const { kind, mail } = message;
    if (to !== EVERYONE && kind === MAIL.open) {
      this.feeders[to] = new Feeder(dsp, to);
      this.synths[to] = undefined;
    }
    if (kind === MAIL.synth && mail[0] !== this.synths[to]) {
      this.feeders[to]?.forget();
      this.synths[to] = mail[0];
    }
    if (kind === MAIL.close) this.feeders[to] = undefined;
    // Pedir el sitio puede hacer crecer la memoria, y con eso su búfer pasa a ser otro.
    const place = dsp.mail_ptr(mail.length);
    new Float64Array(dsp.memory.buffer, place, mail.length).set(mail);
    dsp.command(to, kind);
  }

  /** Copia un trozo de lo que esté llegando. Antes de cada bloque. */
  feed(): void { for (const f of this.feeders) f?.feed(); }

  /** Los dos lados de la salida, o de la entrada. Al crecer la memoria, las vistas anteriores quedan con longitud 0. */
  sides(which: 'in' | 'out'): Float32Array[] {
    if (!this.views[which][0]?.length) {
      this.views[which] = [0, 1].map((c) => new Float32Array(this.dsp.memory.buffer, this.dsp[`${which}_ptr`](c), MAX_BLOCK));
    }
    return this.views[which];
  }

  /** Copia el bloque a la salida del nodo. */
  copyTo(out: Float32Array[], frames: number): void {
    const from = this.sides('out');
    for (let side = 0; side < 2; side++) {
      const [a, b] = [from[side], out[side]];
      for (let i = 0; i < frames; i++) b[i] = a[i];
    }
  }

  /** Manda lo que haya que contar. */
  report(): void {
    const { dsp } = this;
    const count = dsp.reports();
    if (count === 0) return;
    const numbers = new Float64Array(dsp.memory.buffer, dsp.reports_ptr(), count).slice();
    const samples = new Float32Array(dsp.memory.buffer, dsp.report_samples_ptr(), dsp.report_samples()).slice();
    dsp.reports_sent();
    this.port.postMessage({ numbers, samples } satisfies FromEngine, [numbers.buffer, samples.buffer]);
  }
}
