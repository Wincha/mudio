import {
  createInstrument, DEFAULTS, mergeParams, type Instrument, type NoteOptions, type ParamChanges, type SamplerParams,
} from './instrument.ts';
import { MAX_STEPS, patternLength, STEPS, type Segment, type Sequence } from './step-sequencer.ts';
import type { SampleData } from './types.ts';

/** El valor de fábrica. Con 100 % como nivel original, deja margen para mezclar. */
export const DEFAULT_VOLUME = 0.78;

/** Un canal del rack: sample, pasos, volumen, panorama y mute. */
export class Channel {
  params: SamplerParams = DEFAULTS;
  /** Los pasos que se ven y se editan: los del patrón elegido. */
  steps = Array<boolean>(MAX_STEPS).fill(false);
  /** Duración de ese patrón, para rellenar y rotar. */
  length = STEPS;
  /** Avisa a la canción de que los pasos han cambiado. */
  onStepsChange: () => void = () => {};
  /** Lo que ha compilado la canción. Sin canción, el canal repite sus propios pasos. */
  private sequence?: Sequence;
  private sent: Sequence = { steps: new Uint8Array(), offset: 0 };
  /** Color del botón, como `#rrggbb`. */
  color?: string;
  private level = DEFAULT_VOLUME;
  private position = 0;
  private silent = false;
  private track = 1;
  private bend = 0;
  private range = 2;
  private cents = 0;
  private readonly listeners = new Set<() => void>();
  /** Avisa de cada nota tocada en vivo. Las de los pasos salen del hilo de audio y no pasan por aquí. */
  onLiveNote: () => void = () => {};
  private segment: Segment | null = null;
  private disposed = false;
  private instrument!: Instrument;

  private constructor(
    private readonly ctx: BaseAudioContext, public name: string, public sample: SampleData, private readonly output: AudioNode,
  ) {}

  static async create(ctx: BaseAudioContext, name: string, sample: SampleData, output: AudioNode): Promise<Channel> {
    const channel = new Channel(ctx, name, sample, output);
    channel.instrument = await createInstrument(ctx, sample, channel.params, output);
    channel.sendGains();
    return channel;
  }

  /** Cambia el sample y conserva pasos, mandos y envolvente; el recorte vuelve al sample entero. */
  async load(name: string, sample: SampleData): Promise<void> {
    const next = await createInstrument(this.ctx, sample, {}, this.output);
    // Se ha podido eliminar el canal mientras cargaba.
    if (this.disposed) return next.dispose();
    this.instrument.dispose();
    this.instrument = next;
    this.name = name;
    this.sample = sample;
    this.params = { ...this.params, start: 0, end: Infinity };
    next.setParams(this.params);
    this.sendGains();
    this.sendSteps();
    if (this.segment) next.follow(this.segment);
    this.changed();
  }

  /** Copia con todos los ajustes y sin pasos. */
  async clone(): Promise<Channel> {
    const copy = await Channel.create(this.ctx, this.name, this.sample, this.output);
    copy.color = this.color;
    copy.level = this.level;
    copy.position = this.position;
    copy.silent = this.silent;
    copy.track = this.track;
    copy.bend = this.bend;
    copy.range = this.range;
    copy.cents = this.cents;
    copy.setParams(this.params);
    copy.sendGains();
    copy.sendSteps();
    return copy;
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.instrument.dispose();
  }

  describe(name: string, color: string | undefined): void {
    this.name = name;
    this.color = color;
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
    this.sendGains();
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
    this.sendGains();
    this.changed();
  }

  setStep(index: number, on: boolean): void {
    this.steps[index] = on;
    this.edited();
  }

  setSteps(steps: readonly boolean[]): void {
    steps.forEach((on, i) => { this.steps[i] = on; });
    this.edited();
  }

  /** Cambia los pasos que se ven y se editan. */
  showSteps(steps: boolean[]): void {
    this.steps = steps;
    this.changed();
  }

  setSequence(next: Sequence): void {
    const now = this.sequence;
    const same = now && now.offset === next.offset && now.steps.length === next.steps.length
      && now.steps.every((n, i) => n === next.steps[i]);
    if (same) return;
    this.sequence = next;
    this.sendSteps();
  }

  /** Si toca algo en ese punto de la vuelta. Silenciado, nunca. */
  soundsAt(index: number): boolean { return this.sent.steps[index] > 0; }

  /** Desplaza los pasos dentro del patrón; lo que sale por un lado entra por el otro. */
  rotate(by: number): void {
    const { length } = this;
    this.setSteps(this.steps.slice(0, length).map((_, i) => this.steps[(i - by + length) % length]));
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

  noteOn(note: number, options?: NoteOptions): void {
    this.instrument.noteOn(note, options);
    this.onLiveNote();
  }
  noteOff(note: number, releasedAt?: number): void { this.instrument.noteOff(note, releasedAt); }
  /** Corta todo lo que suene en el canal. */
  silence(): void { this.instrument.stopAll(); }
  flush(): Promise<void> { return this.instrument.flush(); }

  get seconds(): number {
    return this.sample.channels[0].length / this.sample.sampleRate;
  }

  private edited(): void {
    if (!this.sequence) this.sendSteps();
    this.changed();
    this.onStepsChange();
  }

  private applyTune(): void {
    this.setParams({ tune: this.bend * this.range + this.cents / 100 });
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  private sendGains(): void {
    // Balance: girar hacia un lado solo baja el otro. Subir el primero saturaría la salida.
    const level = this.level ** 2;
    this.instrument.setGains(level * Math.min(1, 1 - this.position), level * Math.min(1, 1 + this.position));
  }

  private sendSteps(): void {
    const own = () => ({ steps: Uint8Array.from(this.steps.slice(0, patternLength([this.steps])), Number), offset: 0 });
    this.sent = this.silent ? { steps: new Uint8Array(), offset: 0 } : this.sequence ?? own();
    this.instrument.setSteps(this.sent);
  }
}
