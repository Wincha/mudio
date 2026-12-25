import type { ClipSequence } from '../core/audio-clip.ts';
import { packZones, type Bank } from '../core/bank.ts';
import type { FollowTable } from '../core/followers.ts';
import type { Segment, Sequence } from '../core/step-sequencer.ts';
import type { LiveNote, LiveParams, Note, SampleData } from '../core/types.ts';
import type { SynthMessage, ToProcessor, WasmOptions } from '../worklets/protocol.ts';
import samplerUrl from '../worklets/sampler.worklet.ts?worker&url';
import wasmWorkletUrl from '../worklets/wasm.worklet.ts?worker&url';
import masterUrl from '../worklets/master.worklet.ts?worker&url';
import wasmUrl from '../wasm/dsp.wasm?url';
import type { Engine } from './engine.ts';
import type { Master } from './audio-system.ts';
import { Link } from './link.ts';

export interface WasmEngine extends Engine {
  /** `pressedAt`: hora de la pulsación, como `Date.now()`. Sustituye a `when`. */
  noteOn(note: Note | LiveNote, pressedAt?: number): void;
  noteOff(id: number, pressedAt?: number): void;
  /** Cambia las notas que están sonando. */
  setParams(params: LiveParams): void;
  /** Filtro, envolventes y LFO del sampler, en el orden de `shape.rs`. */
  setShape(values: number[]): void;
  /** Toca con ese instrumento y estos ajustes, en lugar de con el sample. Con `null`, al revés. */
  setSynth(synth: SynthMessage | null): void;
  /** Las ondas de un oscilador de ese instrumento. Se preparan mientras suena. */
  setTable(oscillator: number, table: Float32Array): void;
  /** Lo que toca un instrumento de samples. Va llegando mientras suena lo demás. */
  setBank(bank: Bank): void;
  /** Volumen de cada lado. El motor lo suaviza. */
  setGains(left: number, right: number): void;
  /** Notas en bucle y lo que tienen en común. Con `cut`, cada paso apaga lo anterior. */
  setSteps(sequence: Sequence, note: LiveNote, cut: boolean): void;
  /** Clips de audio, con la nota de los pasos. */
  setClips(clips: ClipSequence): void;
  /** Cambia de sample; las notas que ya suenan acaban con el suyo. */
  setSample(sample: SampleData): void;
  /** Los mandos que se mueven solos. Mandan sobre los valores fijos mientras suena. */
  setAutomation(sequence: Sequence): void;
  /** Los mandos que siguen a un modulador del mixer. */
  setFollows(tables: readonly FollowTable[]): void;
  follow(segment: Segment | null): void;
  setTempo(stepSeconds: number): void;
  /** Pista del mezclador a la que va, si está en uno. */
  route(track: number): void;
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

/** El nodo del mezclador, con quien habla con él. Los canales que se creen con él como salida suenan dentro. */
export type MasterNode = AudioWorkletNode & Master;

const linkTo = (node: AudioWorkletNode) => new Link(node.port, failure(node));

/** Mezclador y salida general con limitador. Ver `core/mixer.ts`. */
export async function createMaster(ctx: BaseAudioContext): Promise<MasterNode> {
  const [processorOptions] = await Promise.all([fetchDsp(), ctx.audioWorklet.addModule(masterUrl)]);
  // Dos entradas: lo que va directo a la general y la entrada de audio, que va a las pistas que la escuchan.
  const node = new AudioWorkletNode(ctx, 'master', {
    numberOfInputs: 2, channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2], processorOptions,
  });
  node.connect(ctx.destination);
  return Object.assign(node, { link: linkTo(node) });
}

export async function createWasm(sample: SampleData, output: AudioNode | Master): Promise<WasmEngine> {
  let link: Link;
  let leave = () => {};
  if ('link' in output) {
    ({ link } = output);
  } else {
    const ctx = output.context;
    const [processorOptions] = await Promise.all([fetchDsp(), ctx.audioWorklet.addModule(wasmWorkletUrl)]);
    const node = new AudioWorkletNode(ctx, 'wasm-sampler', { numberOfInputs: 0, outputChannelCount: [2], processorOptions });
    node.connect(output);
    [link, leave] = [linkTo(node), () => node.disconnect()];
  }
  const part = link.open();
  const { send, flush } = part;
  send({ type: 'sample', sample: { sampleRate: sample.sampleRate, channels: sample.channels } });
  await flush();
  return {
    flush,
    noteOn: (note, pressedAt) => send({ type: 'note', note, pressedAt }),
    noteOff: (id, pressedAt) => send({ type: 'off', id, pressedAt }),
    setParams: (params) => send({ type: 'params', params }),
    setShape: (values) => send({ type: 'shape', values }),
    setSynth: (synth) => send({ type: 'synth', synth }),
    setTable: (oscillator, table) => send({ type: 'table', oscillator, table }),
    setBank(bank) {
      const packed = packZones(bank);
      send({ type: 'bank', ...packed }, [packed.zones.buffer, packed.pcm.buffer]);
    },
    setGains: (left, right) => send({ type: 'gains', left, right }),
    setSteps: (sequence, note, cut) => send({ type: 'steps', sequence, note, cut }),
    setClips: (clips) => send({ type: 'clips', clips }),
    setSample({ sampleRate, channels }) {
      const copy = channels.map((c) => c.slice());
      send({ type: 'swap', sample: { sampleRate, channels: copy } }, copy.map((c) => c.buffer));
    },
    setAutomation: (sequence) => send({ type: 'automation', sequence }),
    setFollows: (tables) => send({ type: 'follow', tables }),
    follow: (segment) => send({ type: 'transport', segment }),
    setTempo: (stepSeconds) => send({ type: 'tempo', stepSeconds }),
    route: (track) => send({ type: 'route', track }),
    stopAll: () => send({ type: 'stop' }),
    // Desconectar ya cortaría el fundido; no cerrar dejaría vivos el canal y su PCM.
    dispose: () => part.close(leave),
  };
}

async function fromNode(node: AudioWorkletNode, sample: SampleData, output: AudioNode): Promise<Engine> {
  node.connect(output);
  const engine = await fromPort(node.port, failure(node), sample);
  return {
    ...engine,
    dispose() {
      engine.dispose();
      node.disconnect();
    },
  };
}

/** Rechaza si el procesador falla. */
function failure(node: AudioWorkletNode): Promise<never> {
  const failed = new Promise<never>((_, reject) => {
    node.onprocessorerror = () => reject(new Error('El procesador de audio ha fallado'));
  });
  failed.catch((e: Error) => console.error(e.message));
  return failed;
}

async function fromPort(port: MessagePort, failed: Promise<never>, sample: SampleData): Promise<Engine> {
  const send = (msg: ToProcessor) => port.postMessage(msg);
  const engine: Engine = {
    noteOn: (note) => send({ type: 'note', note }),
    stopAll: () => send({ type: 'stop' }),
    flush() {
      const pong = new Promise<void>((resolve) => {
        port.onmessage = () => resolve();
      });
      send({ type: 'ping' });
      return Promise.race([pong, failed]);
    },
    dispose: () => send({ type: 'stop' }),
  };
  send({ type: 'sample', sample: { sampleRate: sample.sampleRate, channels: sample.channels } });
  await engine.flush();
  return engine;
}
