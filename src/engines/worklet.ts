import type { LiveNote, Note, SampleData } from '../core/types.ts';
import type { ToProcessor, WasmOptions } from '../worklets/protocol.ts';
import samplerUrl from '../worklets/sampler.worklet.ts?worker&url';
import wasmWorkletUrl from '../worklets/wasm.worklet.ts?worker&url';
import wasmUrl from '../wasm/dsp.wasm?url';
import type { Engine } from './engine.ts';

export interface WasmEngine extends Engine {
  noteOn(note: Note | LiveNote): void;
  noteOff(id: number): void;
  /** Sustituye el PCM y se queda con su memoria: los arrays de `sample` dejan de ser utilizables. */
  setSample(sample: SampleData): void;
}

export async function createTsWorklet(ctx: BaseAudioContext, sample: SampleData, output: AudioNode): Promise<Engine> {
  await ctx.audioWorklet.addModule(samplerUrl);
  return fromNode(new AudioWorkletNode(ctx, 'ts-sampler', { numberOfInputs: 0, outputChannelCount: [2] }), sample, output);
}

export async function createWasm(ctx: BaseAudioContext, sample: SampleData, output: AudioNode): Promise<WasmEngine> {
  const [response] = await Promise.all([fetch(wasmUrl), ctx.audioWorklet.addModule(wasmWorkletUrl)]);
  if (!response.ok) throw new Error(`No se pudo cargar el DSP: HTTP ${response.status}`);
  const processorOptions: WasmOptions = { wasm: await response.arrayBuffer() };
  const node = new AudioWorkletNode(ctx, 'wasm-sampler', {
    numberOfInputs: 0, outputChannelCount: [2], processorOptions,
  });
  const send = (msg: ToProcessor, transfer: Transferable[] = []) => node.port.postMessage(msg, transfer);
  return {
    ...await fromNode(node, sample, output),
    noteOff: (id) => send({ type: 'off', id }),
    setSample: (next) => send({ type: 'sample', sample: next }, next.channels.map((c) => c.buffer)),
  };
}

async function fromNode(node: AudioWorkletNode, sample: SampleData, output: AudioNode): Promise<Engine> {
  const send = (msg: ToProcessor) => node.port.postMessage(msg);
  const failed = new Promise<never>((_, reject) => {
    node.onprocessorerror = () => reject(new Error('El procesador de audio ha fallado'));
  });
  failed.catch((e: Error) => console.error(e.message));
  const engine: Engine = {
    noteOn: (note) => send({ type: 'note', note }),
    stopAll: () => send({ type: 'stop' }),
    flush() {
      const pong = new Promise<void>((resolve) => {
        node.port.onmessage = () => resolve();
      });
      send({ type: 'ping' });
      return Promise.race([pong, failed]);
    },
    dispose() {
      send({ type: 'stop' });
      node.disconnect();
    },
  };
  node.connect(output);
  send({ type: 'sample', sample });
  await engine.flush();
  return engine;
}
