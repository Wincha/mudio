import type { LiveNote, LiveParams, Note, SampleData } from '../core/types.ts';

export type ToProcessor =
  | { type: 'sample'; sample: SampleData }
  | { type: 'note'; note: Note | LiveNote }
  | { type: 'off'; id: number }
  | { type: 'params'; params: LiveParams }
  | { type: 'stop' }
  | { type: 'ping' }
  /** Apaga las voces y, cuando ya no suena nada, libera el procesador y contesta 'closed'. */
  | { type: 'close' };

export interface WasmOptions {
  wasm: ArrayBuffer;
}

export type ToProbe = { type: 'arm' } | { type: 'reset' } | { type: 'read' };

export type FromProbe =
  | { type: 'onset'; time: number }
  | { type: 'stats'; blocks: number; maxStep: number; peak: number };
