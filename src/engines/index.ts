import type { SampleData } from '../core/types.ts';
import type { Engine, EngineId } from './engine.ts';
import { createNative } from './native.ts';
import { createTone } from './tone.ts';
import { createTsWorklet, createWasm } from './worklet.ts';

export async function createEngine(
  id: EngineId, ctx: BaseAudioContext, sample: SampleData, output: AudioNode = ctx.destination,
): Promise<Engine> {
  switch (id) {
    case 'native': return createNative(ctx, sample, output);
    case 'tone': return createTone(ctx, sample, output);
    case 'worklet': return createTsWorklet(ctx, sample, output);
    case 'wasm': return createWasm(ctx, sample, output);
  }
}
