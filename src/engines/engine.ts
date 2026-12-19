import type { Note } from '../core/types.ts';

export const ENGINE_IDS = ['native', 'worklet', 'tone', 'wasm'] as const;
export type EngineId = (typeof ENGINE_IDS)[number];

export interface Engine {
  noteOn(note: Note): void;
  stopAll(): void;
  /** Se resuelve cuando el hilo de audio ha recibido todo lo enviado antes. */
  flush(): Promise<void>;
  dispose(): void;
}
