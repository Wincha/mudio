import {
  createInstrument, DEFAULTS, mergeParams, type Instrument, type NoteOptions, type ParamChanges, type SamplerParams,
} from './instrument.ts';
import { noteEvent, patternLength, stepNote, stepOf, STEPS, type PatternNote } from './notes.ts';
import { eventsIn, pack, type Segment, type Sequence } from './step-sequencer.ts';
import type { SampleData } from './types.ts';

/** El valor de fábrica. Con 100 % como nivel original, deja margen para mezclar. */
export const DEFAULT_VOLUME = 0.78;

/** Todo lo que se ajusta en un canal, sin el sample ni las notas. */
export interface ChannelSettings {
  name: string;
  color?: string;
  volume: number;
  pan: number;
  muted: boolean;
  mixerTrack: number;
  pitch: number;
  pitchRange: number;
  fineTune: number;
  params: SamplerParams;
}

/** Un canal del rack: sample, pasos, volumen, panorama y mute. */
export class Channel {
  params: SamplerParams = DEFAULTS;
  /** Las notas que se ven y se editan: las del patrón elegido. Tras cambiarlas hay que llamar a `edited`. */
  notes: PatternNote[] = [];
  /** Duración de ese patrón, para rellenar y rotar. */
  length = STEPS;
  /** Avisa a la canción de que las notas han cambiado. */
  onNotesChange: () => void = () => {};
  /** Lo que ha compilado la canción. Sin canción, el canal repite sus propias notas. */
  private sequence?: Sequence;
  private sent: Sequence = { events: new Float64Array(), length: STEPS, offset: 0 };
  /** Color del botón, como `#rrggbb`. */
  color?: string;
  private level = DEFAULT_VOLUME;
  private position = 0;
  private silent = false;
  private track = 0;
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
    channel.instrument.route(channel.track);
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
    next.route(this.track);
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
    copy.restore(this.settings);
    return copy;
  }

  get settings(): ChannelSettings {
    const { name, color, volume, pan, muted, mixerTrack, pitch, pitchRange, fineTune, params } = this;
    return { name, color, volume, pan, muted, mixerTrack, pitch, pitchRange, fineTune, params };
  }

  /** Pone todos los ajustes a la vez. */
  restore(to: ChannelSettings): void {
    this.name = to.name;
    this.color = to.color;
    this.level = to.volume;
    this.position = to.pan;
    if (this.track !== to.mixerTrack) {
      this.track = to.mixerTrack;
      this.instrument.route(this.track);
    }
    this.bend = to.pitch;
    this.range = to.pitchRange;
    this.cents = to.fineTune;
    const muted = this.silent !== to.muted;
    this.silent = to.muted;
    this.sendGains();
    if (muted) this.sendSteps();
    this.setParams(to.params);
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

  /** Pista del mezclador. 0, directo a la general. */
  get mixerTrack(): number { return this.track; }
  set mixerTrack(v: number) {
    if (v === this.track) return;
    this.track = v;
    this.instrument.route(v);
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

  /** Enciende o apaga un paso. Apagarlo quita todas las notas que empiezan en él. */
  setStep(index: number, on: boolean): void {
    const here = this.notes.some((n) => stepOf(n) === index);
    if (here === on) return;
    if (on) this.notes.push(stepNote(index));
    else this.notes.splice(0, Infinity, ...this.notes.filter((n) => stepOf(n) !== index));
    this.edited();
  }

  /** Sustituye todas las notas por copias de estas. */
  setNotes(notes: readonly PatternNote[]): void {
    this.notes.splice(0, Infinity, ...notes.map((n) => ({ ...n })));
    this.edited();
  }

  /** Cambia las notas que se ven y se editan. */
  showNotes(notes: PatternNote[]): void {
    this.notes = notes;
    this.changed();
  }

  setSequence(next: Sequence): void {
    const now = this.sequence;
    const same = now && now.offset === next.offset && now.length === next.length
      && now.events.length === next.events.length && now.events.every((n, i) => n === next.events[i]);
    if (same) return;
    this.sequence = next;
    this.sendSteps();
  }

  /** Si alguna nota empieza en ese tramo del transporte. Silenciado, nunca. */
  soundsIn(from: number, to: number): boolean {
    let any = false;
    eventsIn(this.sent, from, to, () => { any = true; });
    return any;
  }

  /** Desplaza las notas dentro del patrón; lo que sale por un lado entra por el otro. */
  rotate(by: number): void {
    const { length } = this;
    this.setNotes(this.notes.map((n) => ({ ...n, start: (n.start + by + length) % length })));
  }

  edited(): void {
    if (!this.sequence) this.sendSteps();
    this.changed();
    this.onNotesChange();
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
    const own = () => ({ events: pack(this.notes.map(noteEvent)), length: patternLength([this.notes]), offset: 0 });
    const sequence = this.sequence ?? own();
    this.sent = this.silent ? { ...sequence, events: new Float64Array() } : sequence;
    this.instrument.setSteps(this.sent);
  }
}
