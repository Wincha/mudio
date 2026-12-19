import type { Note, SampleData } from '../core/types.ts';

export type ToProcessor =
  | { type: 'sample'; sample: SampleData }
  | { type: 'note'; note: Note }
  | { type: 'stop' }
  | { type: 'ping' };

export interface WasmOptions {
  wasm: ArrayBuffer;
}

export type ToProbe = { type: 'arm' } | { type: 'reset' } | { type: 'read' };

export type FromProbe =
  | { type: 'onset'; time: number }
  | { type: 'stats'; blocks: number; maxStep: number; peak: number };
