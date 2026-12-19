import {
  createInstrument, DEFAULTS, mergeParams, type Instrument, type NoteOptions, type ParamChanges, type SamplerParams,
} from './instrument.ts';
import { STEPS, type Segment } from './step-sequencer.ts';
import type { SampleData } from './types.ts';

/** El valor de fábrica. Aquí equivale a no tocar el nivel del sample. */
export const DEFAULT_VOLUME = 0.78;
// Suavizado de los mandos, para que girarlos no suene a escalones.
const SMOOTH = 0.003;

/** Un canal del rack: sample, pasos, volumen, panorama y mute. */
export class Channel {
  params: SamplerParams = DEFAULTS;
  readonly steps = Array<boolean>(STEPS).fill(false);
  private level = DEFAULT_VOLUME;
  private position = 0;
  private silent = false;
  private track = 1;
  private bend = 0;
  private range = 2;
  private cents = 0;
  private readonly listeners = new Set<() => void>();
  private segment: Segment | null = null;
  private readonly gain: GainNode;
  private readonly panner: StereoPannerNode;
  private instrument!: Instrument;

  private constructor(
    private readonly ctx: BaseAudioContext, public name: string, public sample: SampleData, output: AudioNode,
  ) {
    this.gain = new GainNode(ctx);
    this.panner = new StereoPannerNode(ctx);
    this.gain.connect(this.panner).connect(output);
  }

  static async create(ctx: BaseAudioContext, name: string, sample: SampleData, output: AudioNode): Promise<Channel> {
    const channel = new Channel(ctx, name, sample, output);
    channel.instrument = await createInstrument(ctx, sample, channel.params, channel.gain);
    return channel;
  }

  /** Cambia el sample y conserva pasos, mandos y envolvente; el recorte vuelve al sample entero. */
  async load(name: string, sample: SampleData): Promise<void> {
    const next = await createInstrument(this.ctx, sample, {}, this.gain);
    this.instrument.dispose();
    this.instrument = next;
    this.name = name;
    this.sample = sample;
    this.params = { ...this.params, start: 0, end: Infinity };
    next.setParams(this.params);
    this.sendSteps();
    if (this.segment) next.follow(this.segment);
    this.changed();
  }

  /** Avisa de cualquier cambio, para que la fila y la ventana muestren lo mismo. Devuelve cómo darse de baja. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Solo se guarda: todavía no hay mixer. */
  get mixerTrack(): number { return this.track; }
  set mixerTrack(v: number) {
    this.track = v;
    this.changed();
  }

  /** De -1 a 1: cuánto del rango se desvía el tono. */
  get pitch(): number { return this.bend; }
  set pitch(v: number) {
    this.bend = v;
    this.applyTune();
  }

  /** Semitonos que alcanza `pitch` en cada extremo. */
  get pitchRange(): number { return this.range; }
  set pitchRange(v: number) {
    this.range = v;
    this.applyTune();
  }

  /** Afinado fino de la nota base, en centésimas de semitono. */
  get fineTune(): number { return this.cents; }
  set fineTune(v: number) {
    this.cents = v;
    this.applyTune();
  }

  get volume(): number { return this.level; }
  set volume(v: number) {
    this.level = v;
    this.gain.gain.setTargetAtTime((v / DEFAULT_VOLUME) ** 2, this.ctx.currentTime, SMOOTH);
    this.changed();
  }

  /** Silencia los pasos, pero el teclado sigue sonando. */
  get muted(): boolean { return this.silent; }
  set muted(v: boolean) {
    this.silent = v;
    this.sendSteps();
    this.changed();
  }

  get pan(): number { return this.position; }
  set pan(v: number) {
    this.position = v;
    this.panner.pan.setTargetAtTime(v, this.ctx.currentTime, SMOOTH);
    this.changed();
  }

  setStep(index: number, on: boolean): void {
    this.steps[index] = on;
    this.sendSteps();
  }

  setParams(changes: ParamChanges): void {
    this.params = mergeParams(this.params, changes);
    this.instrument.setParams(changes);
    this.changed();
  }

  /** Sigue al transporte. `null` para y apaga lo que suene. */
  follow(segment: Segment | null): void {
    this.segment = segment;
    this.instrument.follow(segment);
  }

  noteOn(note: number, options?: NoteOptions): void { this.instrument.noteOn(note, options); }
  noteOff(note: number, releasedAt?: number): void { this.instrument.noteOff(note, releasedAt); }
  /** Corta todo lo que suene en el canal. */
  silence(): void { this.instrument.stopAll(); }
  flush(): Promise<void> { return this.instrument.flush(); }

  get seconds(): number {
    return this.sample.channels[0].length / this.sample.sampleRate;
  }

  private applyTune(): void {
    this.setParams({ tune: this.bend * this.range + this.cents / 100 });
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private sendSteps(): void {
    this.instrument.setSteps(this.silent ? [] : this.steps);
  }
}
