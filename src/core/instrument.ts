import { createWasm } from '../engines/worklet.ts';
import { cutFragment } from './fragment.ts';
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
  /** Sin duración, la nota dura hasta `noteOff`. */
  duration?: number;
}

export interface Instrument {
  noteOn(note: number, options?: NoteOptions): void;
  /** Suelta la tecla. No afecta a las notas lanzadas con duración. */
  noteOff(note: number): void;
  /**
   * Afecta a las notas siguientes. Cambiar `start` o `end` sustituye el PCM
   * del hilo de audio, y eso corta las notas que estén sonando.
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
const DECLICK = 0.003;
const SCHEDULED = -1;

export async function createInstrument(
  ctx: BaseAudioContext, sample: SampleData, changes: ParamChanges = {}, output: AudioNode = ctx.destination,
): Promise<Instrument> {
  const merge = (p: SamplerParams, c: ParamChanges): SamplerParams =>
    ({ ...p, ...c, envelope: { ...p.envelope, ...c.envelope } });
  let params = merge(DEFAULTS, changes);
  let fragment = cutFragment(sample, params.start, params.end);
  const engine = await createWasm(ctx, fragment.sample, output);

  return {
    noteOn(note, { velocity = 1, when = 0, duration } = {}) {
      engine.noteOn({
        id: duration === undefined ? note : SCHEDULED,
        when, duration: duration ?? Infinity, note, velocity,
        root: params.root, start: fragment.start, end: fragment.end,
        adsr: params.envelope, declick: DECLICK,
      });
    },
    noteOff: (note) => engine.noteOff(note),
    setParams(next) {
      const { start, end } = params;
      params = merge(params, next);
      if (params.start === start && params.end === end) return;
      fragment = cutFragment(sample, params.start, params.end);
      engine.setSample(fragment.sample);
    },
    stopAll: () => engine.stopAll(),
    flush: () => engine.flush(),
    dispose: () => engine.dispose(),
  };
}
