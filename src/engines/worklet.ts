import type { Segment } from '../core/step-sequencer.ts';
import type { LiveNote, LiveParams, Note, SampleData } from '../core/types.ts';
import type { ToProcessor, WasmOptions } from '../worklets/protocol.ts';
import samplerUrl from '../worklets/sampler.worklet.ts?worker&url';
import wasmWorkletUrl from '../worklets/wasm.worklet.ts?worker&url';
import wasmUrl from '../wasm/dsp.wasm?url';
import type { Engine } from './engine.ts';

export interface WasmEngine extends Engine {
  /** `pressedAt`: hora de la pulsación, como `Date.now()`. Sustituye a `when`. */
  noteOn(note: Note | LiveNote, pressedAt?: number): void;
  noteOff(id: number, pressedAt?: number): void;
  /** Cambia las notas que están sonando. */
  setParams(params: LiveParams): void;
  /** Pasos encendidos y la nota que toca cada uno. Con `gate`, la nota dura un paso. */
  setSteps(steps: boolean[], note: LiveNote, gate: boolean): void;
  follow(segment: Segment | null): void;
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
  const send = (msg: ToProcessor) => node.port.postMessage(msg);
  return {
    ...await fromNode(node, sample, output),
    noteOn: (note, pressedAt) => send({ type: 'note', note, pressedAt }),
    noteOff: (id, pressedAt) => send({ type: 'off', id, pressedAt }),
    setParams: (params) => send({ type: 'params', params }),
    setSteps: (steps, note, gate) => send({ type: 'steps', steps, note, gate }),
    follow: (segment) => send({ type: 'transport', segment }),
    dispose() {
      // Desconectar ya cortaría el fundido; no cerrar dejaría vivos el procesador y su PCM.
      node.port.addEventListener('message', ({ data }) => { if (data === 'closed') node.disconnect(); });
      send({ type: 'close' });
    },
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
