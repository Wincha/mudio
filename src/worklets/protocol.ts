import type { ClipSequence } from '../core/audio-clip.ts';
import type { FollowTable } from '../core/followers.ts';
import type { Segment, Sequence } from '../core/step-sequencer.ts';
import type { LiveNote, LiveParams, Note, SampleData } from '../core/types.ts';

/** `pressedAt`: hora de la pulsación, como `Date.now()`. Sustituye a `when`. */
export type ToProcessor =
  | { type: 'sample'; sample: SampleData }
  /** Cambia de sample sin callar lo que suena. El PCM se entrega, no se copia. */
  | { type: 'swap'; sample: SampleData }
  | { type: 'note'; note: Note | LiveNote; pressedAt?: number }
  | { type: 'off'; id: number; pressedAt?: number }
  | { type: 'params'; params: LiveParams }
  /** Filtro, envolventes y LFO del sampler, en su orden. */
  | { type: 'shape'; values: number[] }
  /** Instrumento y sus ajustes, en su orden: desde aquí el canal lo es. Con `null` vuelve a tocar su sample. */
  | { type: 'synth'; synth: SynthMessage | null }
  /** Las ondas de un oscilador del instrumento, seguidas. */
  | { type: 'table'; oscillator: number; table: Float32Array }
  /** Las zonas y los samples de un instrumento de samples, como los da `packZones`. Se entregan, no se copian. */
  | { type: 'bank'; zones: Float64Array; pcm: Int16Array }
  /** Los mandos que siguen a un modulador del mixer. */
  | { type: 'follow'; tables: readonly FollowTable[] }
  /** Pista del mezclador a la que va. */
  | { type: 'route'; track: number }
  | { type: 'gains'; left: number; right: number }
  | { type: 'steps'; sequence: Sequence; note: LiveNote; cut: boolean }
  /** Los clips de audio. Usan la nota de los pasos. */
  | { type: 'clips'; clips: ClipSequence }
  /** Lo que se mueve solo. Ver `core/automation.ts`. */
  | { type: 'automation'; sequence: Sequence }
  | { type: 'transport'; segment: Segment | null }
  /** El tempo mientras está parado. */
  | { type: 'tempo'; stepSeconds: number }
  | { type: 'stop' }
  | { type: 'ping' }
  /** Apaga las voces y, cuando ya no suena nada, libera el procesador y contesta 'closed'. */
  | { type: 'close' };

export interface SynthMessage { kind: number; params: number[] }

export interface WasmOptions {
  wasm: ArrayBuffer;
}

export type ToProbe = { type: 'arm' } | { type: 'reset' } | { type: 'read' };

export type FromProbe =
  | { type: 'onset'; time: number }
  | { type: 'stats'; blocks: number; maxStep: number; peak: number };
