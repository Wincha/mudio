import { createWasm } from '../engines/worklet.ts';
import type { Envelope, SampleData } from './types.ts';

export interface SamplerParams {
  /** Nota MIDI a la que el sample suena sin transponer. */
  root: number;
  /** Fragmento que se reproduce, en segundos del sample. */
  start: number;
  end: number;
  envelope: Envelope;
}

export type ParamChanges = Partial<Omit<SamplerParams, 'envelope'>> & { envelope?: Partial<Envelope> };

export interface NoteOptions {
  velocity?: number;
  /** Instante en el reloj del AudioContext. Por defecto, cuanto antes. */
  when?: number;
  /**
   * Para tocar en vivo: momento de la pulsación, como `event.timeStamp` o `performance.now()`.
   * Sustituye a `when` y hace que todas las notas tengan el mismo retraso.
   */
  pressedAt?: number;
  /** Sin duración, la nota dura hasta `noteOff`. */
  duration?: number;
}

export interface Instrument {
  noteOn(note: number, options?: NoteOptions): void;
  /** Suelta la tecla. No afecta a las notas lanzadas con duración. */
  noteOff(note: number, releasedAt?: number): void;
  /**
   * Afecta también a las notas que suenan, salvo `start` y `delay`, que ya han pasado.
   * Solo envía números al hilo de audio: se puede llamar al arrastrar un control.
   */
  setParams(changes: ParamChanges): void;
  stopAll(): void;
  flush(): Promise<void>;
  dispose(): void;
}

/** Sin envolvente: volumen pleno mientras dura la nota. 60 es C5. */
const DEFAULTS: SamplerParams = {
  root: 60, start: 0, end: Infinity,
  envelope: { delay: 0, attack: 0, hold: 0, decay: 0, sustain: 1, release: 0 },
};
/** Solo se suaviza el final; el ataque queda intacto. */
const DECLICK = 0.01;
const SCHEDULED = -1;

/** De `performance.now()` a `Date.now()`, el único reloj que hay también en el hilo de audio. */
const toWallClock = (t?: number) => (t === undefined ? undefined : Date.now() - (performance.now() - t));

export async function createInstrument(
  ctx: BaseAudioContext, sample: SampleData, changes: ParamChanges = {}, output: AudioNode = ctx.destination,
): Promise<Instrument> {
  const merge = (p: SamplerParams, c: ParamChanges): SamplerParams =>
    ({ ...p, ...c, envelope: { ...p.envelope, ...c.envelope } });
  let params = merge(DEFAULTS, changes);
  const engine = await createWasm(ctx, sample, output);

  return {
    noteOn(note, { velocity = 1, when = 0, duration, pressedAt } = {}) {
      engine.noteOn({
        id: duration === undefined ? note : SCHEDULED,
        when, duration: duration ?? Infinity, note, velocity,
        root: params.root, start: params.start, end: params.end,
        adsr: params.envelope, declick: DECLICK,
      }, toWallClock(pressedAt));
    },
    noteOff: (note, releasedAt) => engine.noteOff(note, toWallClock(releasedAt)),
    setParams(next) {
      params = merge(params, next);
      engine.setParams({ root: params.root, end: params.end, envelope: params.envelope });
    },
    stopAll: () => engine.stopAll(),
    flush: () => engine.flush(),
    dispose: () => engine.dispose(),
  };
}
