import { TRACKS } from '../core/mixer.ts';
import type { Segment, Sequence } from '../core/step-sequencer.ts';
import type { LiveNote, LiveParams, Note, SampleData } from '../core/types.ts';
import type { ToProcessor, WasmOptions } from '../worklets/protocol.ts';
import samplerUrl from '../worklets/sampler.worklet.ts?worker&url';
import wasmWorkletUrl from '../worklets/wasm.worklet.ts?worker&url';
import masterUrl from '../worklets/master.worklet.ts?worker&url';
import wasmUrl from '../wasm/dsp.wasm?url';
import type { Engine } from './engine.ts';

export interface WasmEngine extends Engine {
  /** `pressedAt`: hora de la pulsación, como `Date.now()`. Sustituye a `when`. */
  noteOn(note: Note | LiveNote, pressedAt?: number): void;
  noteOff(id: number, pressedAt?: number): void;
  /** Cambia las notas que están sonando. */
  setParams(params: LiveParams): void;
  /** Toca con el sintetizador y estos ajustes, en lugar de con el sample. Con `null`, al revés. */
  setSynth(params: number[] | null): void;
  /** Volumen de cada lado. El motor lo suaviza. */
  setGains(left: number, right: number): void;
  /** Notas en bucle y lo que tienen en común. Con `cut`, cada paso apaga lo anterior. */
  setSteps(sequence: Sequence, note: LiveNote, cut: boolean): void;
  /** Cambia de sample; las notas que ya suenan acaban con el suyo. */
  setSample(sample: SampleData): void;
  follow(segment: Segment | null): void;
  /** Cambia la entrada de la salida a la que va: la pista del mezclador. */
  route(input: number): void;
}

export async function createTsWorklet(ctx: BaseAudioContext, sample: SampleData, output: AudioNode): Promise<Engine> {
  await ctx.audioWorklet.addModule(samplerUrl);
  return fromNode(new AudioWorkletNode(ctx, 'ts-sampler', { numberOfInputs: 0, outputChannelCount: [2] }), sample, output);
}

async function fetchDsp(): Promise<WasmOptions> {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`No se pudo cargar el DSP: HTTP ${response.status}`);
  return { wasm: await response.arrayBuffer() };
}

/** Mezclador y salida general con limitador, con una entrada por pista. Ver `core/mixer.ts`. */
export async function createMaster(ctx: BaseAudioContext): Promise<AudioWorkletNode> {
  const [processorOptions] = await Promise.all([fetchDsp(), ctx.audioWorklet.addModule(masterUrl)]);
  const node = new AudioWorkletNode(ctx, 'master', {
    numberOfInputs: TRACKS, channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2], processorOptions,
  });
  node.connect(ctx.destination);
  return node;
}

export async function createWasm(ctx: BaseAudioContext, sample: SampleData, output: AudioNode): Promise<WasmEngine> {
  const [processorOptions] = await Promise.all([fetchDsp(), ctx.audioWorklet.addModule(wasmWorkletUrl)]);
  const node = new AudioWorkletNode(ctx, 'wasm-sampler', {
    numberOfInputs: 0, outputChannelCount: [2], processorOptions,
  });
  const send = (msg: ToProcessor) => node.port.postMessage(msg);
  return {
    ...await fromNode(node, sample, output),
    noteOn: (note, pressedAt) => send({ type: 'note', note, pressedAt }),
    noteOff: (id, pressedAt) => send({ type: 'off', id, pressedAt }),
    setParams: (params) => send({ type: 'params', params }),
    setSynth: (params) => send({ type: 'synth', params }),
    setGains: (left, right) => send({ type: 'gains', left, right }),
    setSteps: (sequence, note, cut) => send({ type: 'steps', sequence, note, cut }),
    setSample({ sampleRate, channels }) {
      const copy = channels.map((c) => c.slice());
      const msg: ToProcessor = { type: 'swap', sample: { sampleRate, channels: copy } };
      node.port.postMessage(msg, copy.map((c) => c.buffer));
    },
    follow: (segment) => send({ type: 'transport', segment }),
    route(input) {
      node.disconnect();
      node.connect(output, 0, input);
    },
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
