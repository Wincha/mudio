import type { Master } from '../engines/audio-system.ts';
import { channelTables, type Follow, type FollowTable } from './followers.ts';
import { channelGains, channelTarget, compileChannel, type Point } from './automation.ts';
import {
  createInstrument, DEFAULTS, mergeParams, type Instrument, type NoteOptions, type ParamChanges, type SamplerParams,
} from './instrument.ts';
import { knobMessage, strength, type MidiOut, type SentKnob } from './midi/sender.ts';
import type { VisualState } from './visual.ts';
import { controlChange, noteOff, noteOn, notePressure } from './midi/messages.ts';
import { defaultSampleFx, sameSampleFx, type SampleFx } from './sample-fx.ts';
import { WHOLE } from './sample-loop.ts';
import { renderSample, stretchSample } from './sample-renderer.ts';
import { sameTuned, type TunedNote } from './retune.ts';
import { NO_STRETCH, ratioOf, type Stretch } from './stretch.ts';
import { noteEvent, patternLength, STEP_NOTE, stepNote, stepOf, STEPS, type PatternNote } from './notes.ts';
import type { Pad } from './pads.ts';
import type { PluginState } from './plugins.ts';
import { createSynth, type SynthId, type SynthParams, type SynthState } from './synth.ts';
import { eventsIn, pack, type Segment, type Sequence } from './step-sequencer.ts';
import type { SampleData } from './types.ts';
import { STRAIGHT, type ChannelTime } from './song.ts';
import { NO_NOTE_FX, type NoteFx } from './note-fx.ts';
import type { PresetMark } from './presets.ts';
import { LANGUAGES, type Language } from './languages.ts';
import { LiveArp } from './live-arp.ts';
import { LiveEcho } from './live-echo.ts';
import { CLIP_STRIDE, NO_CLIPS, sameEvents, type ClipSequence } from './audio-clip.ts';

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
  /** Efectos que se calculan sobre el sample. */
  fx: SampleFx;
  params: SamplerParams;
  /** Si está, el sample suena estirado o en otro tono. */
  stretch?: Stretch;
  /** Si está, las notas de la voz del sample, cada una con el tono al que se lleva. */
  tuned?: readonly TunedNote[];
  /** Si está, el canal es un sintetizador: toca esto y no el sample. */
  synth?: SynthState;
  /** Si está, lo toca un equipo externo. */
  midi?: MidiOut;
  /** Si está, es un canal de vídeo: no suena, y sus notas son acciones de este plugin. */
  visual?: VisualState;
  /** Swing, retraso y duración máxima de sus notas. */
  time: ChannelTime;
  /** Arpegiador, eco y seguimiento de sus notas. */
  noteFx: NoteFx;
  /** Si está, toca también las notas de ese canal. */
  receives?: number;
  /** El grupo del rack en el que va, por su nombre. Solo es para ver menos a la vez. */
  group?: string;
  /** El canal de los equipos MIDI (de 0 a 15) que lo toca aunque no esté elegido. */
  midiIn?: number;
  /** Las notas de los equipos MIDI que lo golpean aunque no esté elegido. */
  pads?: readonly Pad[];
  /** El preset que se eligió. */
  preset?: PresetMark;
}

/** Al mover un mando de `fx` se espera a que pare este tiempo, en ms, para no recalcular a cada paso. */
const SETTLE = 80;

const sameTime = (a: ChannelTime, b: ChannelTime) => a.swing === b.swing && a.shift === b.shift && a.gate === b.gate;

const sameSequence = (a: Sequence, b: Sequence) => a.offset === b.offset && a.length === b.length && a.seed === b.seed
  && a.events.length === b.events.length && a.events.every((n, i) => n === b.events[i])
  && (a.words?.length ?? 0) === (b.words?.length ?? 0) && (a.words ?? []).every((w, i) => w === b.words![i]);

/** Cómo está estirado lo que suena. Sin estirar, sin modo. */
interface Stretched { mode: string; ratio: number; shift: number }
const sameStretched = (a: Stretched, b: Stretched) => a.mode === b.mode && a.ratio === b.ratio && a.shift === b.shift;

/** Un canal del rack: sample o sintetizador, pasos, volumen, panorama y mute. */
export class Channel {
  /** El suyo en el proyecto. Lo pone quien lo tenga. */
  id = 0;
  params: SamplerParams = DEFAULTS;
  synth?: SynthState;
  /** El equipo externo que lo toca, en vez de sonar aquí. */
  midi?: MidiOut;
  /** El plugin de vídeo que pinta sus notas, en vez de sonar. */
  visual?: VisualState;
  preset?: PresetMark;
  private timing: ChannelTime = STRAIGHT;
  private noteEffects: NoteFx = NO_NOTE_FX;
  private from?: number;
  /** Lo que hay que mandarle ya. */
  onSend: (to: MidiOut, data: readonly number[], time?: number) => void = () => {};
  /** Las notas que se ven y se editan: las del patrón elegido. Tras cambiarlas hay que llamar a `edited`. */
  notes: PatternNote[] = [];
  /** Duración de ese patrón, para rellenar y rotar. */
  length = STEPS;
  /** Avisa a la canción de que las notas han cambiado. */
  onNotesChange: () => void = () => {};
  /** Lo que ha compilado la canción. Sin canción, el canal repite sus propias notas. */
  private sequence?: Sequence;
  /** Los clips de audio que le ha dado la canción, y lo que de eso tiene ya el hilo de audio. */
  private clips?: ClipSequence;
  private sentClips: ClipSequence = NO_CLIPS;
  /** Lo que duraba el sample cuando la canción los colocó. */
  private clipLength = 0;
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
  private main = 0;
  private turned = 0;
  private readonly listeners = new Set<() => void>();
  /** Avisa de cada nota tocada en vivo. Las de los pasos salen del hilo de audio y no pasan por aquí. */
  onLiveNote: () => void = () => {};
  /** Lo que se toca, para grabarlo: la nota, su fuerza y la hora, como en `noteOn`. */
  onPlay: (note: number, velocity: number, at: number) => void = () => {};
  onRelease: (note: number, at: number) => void = () => {};
  /** Un golpe en uno de sus pads, para grabarlo. */
  onHit: (note: number, velocity: number, at: number) => void = () => {};
  /** Los canales que reciben sus notas: en vivo suenan con él, y no se graban aparte. */
  layers: () => readonly Channel[] = () => [];
  /** Con quién suena cada tecla pulsada: se suelta ahí, aunque ya no las reciba. */
  private readonly layered = new Map<number, readonly Channel[]>();
  /** La rueda de tono de un teclado, para grabarla. */
  onWheel: (turned: number) => void = () => {};
  /** Los últimos tramos del transporte, para dárselos a otro instrumento. Más de uno si cambia el tempo. */
  private segments: Segment[] = [];
  private stepSeconds?: number;
  /** Los mandos que se mueven solos, y lo que de eso tiene ya el hilo de audio. */
  private moves: { lanes: ReadonlyMap<string, readonly Point[]>; length: number; offset: number } = { lanes: new Map(), length: STEPS, offset: 0 };
  private automated: Sequence = { events: new Float64Array(), length: STEPS, offset: 0 };
  private disposed = false;
  /** Cómo se estira el sample. */
  private stretching?: Stretch;
  /** A qué velocidad se toca la canción, para practicar. */
  private speed = 1;
  /** Ya estirado para lo que viene. */
  private prepared?: { base: SampleData; to: Stretched; sample: SampleData };
  /** Las notas de su voz, con el tono al que se llevan. */
  private tuning?: readonly TunedNote[];
  private tempo = 130;
  /** Con qué se ha calculado `sample`, y con qué se ha estirado lo que suena. */
  private made: { source: SampleData; fx: SampleFx; tuned?: readonly TunedNote[] };
  private stretched = { mode: '', ratio: 1, shift: 0 };
  private timer?: ReturnType<typeof setTimeout>;
  private rendering?: Promise<void>;
  private instrument!: Instrument;
  /** El arpegio de lo que se toca en vivo. El de los patrones ya va en sus notas. */
  private readonly liveArp = new LiveArp({
    arp: () => this.noteFx.arp,
    stepSeconds: () => this.segments.at(-1)?.stepSeconds ?? this.stepSeconds ?? 15 / 130,
    stepAt: (time) => {
      const s = this.segments.findLast((x) => x.time <= time);
      return s && s.step + (time - s.time) / s.stepSeconds;
    },
    play: (note, velocity, when, seconds) => {
      if (note > 127) return;
      this.playLate(note, velocity, when, seconds);
      if (this.noteFx.echo.count > 0) this.liveEcho.press(note, velocity, when, seconds);
    },
  });
  /** Y su eco. */
  private readonly liveEcho = new LiveEcho({
    echo: () => this.noteFx.echo,
    stepSeconds: () => this.segments.at(-1)?.stepSeconds ?? this.stepSeconds ?? 15 / 130,
    play: (note, velocity, when, seconds) => this.playLate(note, velocity, when, seconds),
  });
  /** Mira si toca mandar más, mientras quede arpegio o eco. */
  private following?: ReturnType<typeof setInterval>;

  private constructor(
    private readonly ctx: { readonly currentTime: number }, public name: string,
    /** El sample tal como se cargó. */
    public source: SampleData,
    /** El que suena: el cargado, con sus efectos. */
    public sample: SampleData,
    public fx: SampleFx, private readonly output: AudioNode | Master, tuned?: readonly TunedNote[],
  ) {
    this.tuning = tuned;
    this.made = { source, fx, tuned };
  }

  static async create(
    ctx: { readonly currentTime: number }, name: string, source: SampleData, output: AudioNode | Master,
    { fx = defaultSampleFx(), stretch, tuned, tempo = 130 }: Partial<Pick<ChannelSettings, 'fx' | 'stretch' | 'tuned'>> & { tempo?: number } = {},
  ): Promise<Channel> {
    const channel = new Channel(ctx, name, source, await renderSample(source, fx, tuned), fx, output, tuned);
    channel.stretching = stretch;
    channel.tempo = tempo;
    // Ya estirado: cambiarlo después tarda unos bloques, y la primera nota sonaría sin estirar.
    const to = channel.wanted();
    const played = stretch ? await stretchSample(channel.sample, stretch, to.ratio) : channel.sample;
    channel.stretched = to;
    channel.instrument = await createInstrument(ctx, played, channel.params, output);
    channel.instrument.setScale(to.ratio);
    channel.instrument.route(channel.track);
    channel.sendGains();
    return channel;
  }

  /**
   * Cambia el sample, o el sintetizador por un sample, y conserva pasos, mandos, efectos y envolvente; el recorte vuelve al sample
   * entero, sin bucle. Con `synth`, lo que trae es un instrumento y se toca con él.
   */
  async load(name: string, source: SampleData, other?: SampleFx, synth?: SynthState): Promise<void> {
    const fx = other ?? this.fx;
    const sample = await renderSample(source, fx);
    const next = await createInstrument(this.ctx, sample, {}, this.output);
    // Se ha podido eliminar el canal mientras cargaba.
    if (this.disposed) return next.dispose();
    this.instrument.dispose();
    this.instrument = next;
    next.route(this.track);
    if (this.stepSeconds !== undefined) next.setTempo(this.stepSeconds);
    this.name = name;
    this.source = source;
    this.synth = synth;
    this.midi = undefined;
    this.visual = undefined;
    this.stretching = undefined;
    this.tuning = undefined;
    this.stretched = { mode: '', ratio: 1, shift: 0 };
    this.sample = sample;
    this.made = { source, fx };
    if (other) this.fx = other;
    this.params = { ...this.params, ...WHOLE };
    next.setParams(this.params);
    if (synth) next.setSynth(synth);
    if (this.turned) next.setWheel(this.turned * this.range);
    this.sendGains();
    this.sendSteps();
    if (this.clips) next.setClips(this.sentClips = { ...this.sentClips, resume: NO_CLIPS.resume });
    if (this.automated.events.length > 0) next.setAutomation(this.automated);
    if (this.tables.length > 0) next.setFollows(this.tables);
    for (const s of this.segments) next.follow(s);
    this.changed();
    // Los mandos han podido moverse mientras cargaba.
    void this.render();
  }

  /** Cómo se estira. Se oye en las notas siguientes, en cuanto está calculado. */
  get stretch(): Stretch | undefined { return this.stretching; }
  set stretch(to: Stretch | undefined) {
    this.stretching = to;
    this.later();
    this.changed();
  }

  /** Las notas de la voz del sample, en segundos del que se cargó. Como lo demás, se oye en las notas siguientes. */
  get tuned(): readonly TunedNote[] | undefined { return this.tuning; }
  set tuned(to: readonly TunedNote[] | undefined) {
    this.tuning = to;
    this.later();
    this.changed();
  }

  /** El tempo de la canción, el del campo: lo que lo siga dura lo que le toque. */
  get songTempo(): number { return this.tempo; }
  set songTempo(bpm: number) {
    if (bpm === this.tempo) return;
    this.tempo = bpm;
    if (this.stretching?.bpm) this.later();
  }

  /**
   * A qué velocidad se toca la canción. Sus clips, y lo que siga al tempo, se estiran para seguirla sin cambiar de tono. Con
   * `prepare` antes, al momento.
   */
  get rate(): number { return this.speed; }
  set rate(rate: number) {
    if (rate === this.speed) return;
    this.speed = rate;
    if (!this.fits()) void this.ready();
    // Un vídeo no se estira: se ve más despacio.
    else if (this.visual) this.changed();
  }
  /** Calcula ya lo que hará falta a esa velocidad. */
  async prepare(rate: number, withClips: boolean): Promise<void> {
    await this.ready();
    const [to, base] = [this.wanted(rate, withClips), this.sample];
    if (sameStretched(to, this.stretched) || (this.prepared?.base === base && sameStretched(to, this.prepared.to))) return;
    const sample = await stretchSample(base, this.how(), to.ratio);
    this.prepared = { base, to, sample };
  }

  /** Cambia los efectos del sample. Se oyen en las notas siguientes, en cuanto están calculados. */
  setFx(changes: Partial<SampleFx>): void {
    this.fx = { ...this.fx, ...changes };
    this.later();
    this.changed();
  }
  private later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.render(), SETTLE);
  }

  /** Espera a que suene con los efectos que tiene puestos. */
  ready(): Promise<void> {
    clearTimeout(this.timer);
    return this.render();
  }

  /** Calcula el sample hasta que esté al día. De uno en uno: lo que cambie entre medias se recoge después. */
  private render(): Promise<void> {
    return this.rendering ??= this.renderAll().finally(() => { this.rendering = undefined; });
  }

  private async renderAll(): Promise<void> {
    while (!this.disposed && (!this.fresh() || !this.fits())) {
      if (this.fresh()) {
        await this.stretchNow();
        continue;
      }
      const { source, fx, tuned } = this;
      let sample = this.sample;
      try {
        sample = await renderSample(source, fx, tuned);
      } catch (e) {
        // Sigue sonando como estaba, por ejemplo si no cabe en memoria.
        console.error(e);
      }
      // Se ha podido cargar otro sample, que ya viene con sus efectos.
      if (this.disposed || source !== this.source) continue;
      this.made = { source, fx, tuned };
      if (sample === this.sample) continue;
      this.sample = sample;
      // Lo que suena hay que volver a estirarlo, si se estira.
      this.stretched = { mode: '', ratio: 1, shift: 0 };
      if (!this.fits()) continue;
      this.instrument.setScale(1);
      this.instrument.setSample(sample);
      this.changed();
    }
  }

  private fresh(): boolean { return this.made.source === this.source && sameSampleFx(this.made.fx, this.fx) && sameTuned(this.made.tuned, this.tuning); }
  /** Lo que tendría que estar puesto. Sin estirar, da igual el modo. */
  private wanted(rate = this.speed, withClips = this.clips !== undefined): Stretched {
    const follows = this.stretching !== undefined && this.stretching.bpm > 0;
    // Lo que solo toca con notas y no sigue al tempo, un bombo, suena igual a cualquier velocidad.
    const slow = !follows && withClips && !this.synth && !this.midi && !this.visual ? rate : 1;
    const [ratio, shift] = [ratioOf(this.stretching, follows ? this.tempo * rate : this.tempo) / slow, this.stretching?.shift ?? 0];
    return { mode: ratio === 1 && shift === 0 ? '' : this.how().mode, ratio, shift };
  }
  private how(): Stretch { return this.stretching ?? { ...NO_STRETCH, mode: 'music' }; }
  private fits(): boolean {
    return sameStretched(this.stretched, this.wanted());
  }
  private async stretchNow(): Promise<void> {
    const [to, base] = [this.wanted(), this.sample];
    let sample = base;
    try {
      const { prepared } = this;
      if (prepared?.base === base && sameStretched(prepared.to, to)) sample = prepared.sample;
      else sample = await stretchSample(base, this.how(), to.ratio);
    } catch (e) {
      console.error(e);
    }
    if (this.disposed || base !== this.sample) return;
    this.prepared = undefined;
    this.stretched = to;
    this.instrument.setScale(to.ratio);
    this.instrument.setSample(sample);
    this.changed();
  }

  /** Copia con todos los ajustes y sin pasos. */
  async clone(): Promise<Channel> {
    const copy = await Channel.create(this.ctx, this.name, this.source, this.output, { ...this.settings, tempo: this.tempo });
    copy.restore(this.settings);
    return copy;
  }

  get settings(): ChannelSettings {
    const { name, color, volume, pan, muted, mixerTrack, pitch, pitchRange, fineTune, fx, stretch, tuned, params, synth, midi, visual, time, noteFx, receives, midiIn, pads, preset, group } = this;
    return { name, color, volume, pan, muted, mixerTrack, pitch, pitchRange, fineTune, fx, ...(stretch && { stretch }), ...(tuned && { tuned }), params, synth, midi, visual, time, noteFx, ...(receives !== undefined && { receives }), ...(midiIn !== undefined && { midiIn }), ...(pads.length > 0 && { pads }), ...(preset && { preset }), ...(group && { group }) };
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
    this.fx = to.fx;
    this.stretching = to.stretch;
    this.tuning = to.tuned;
    void this.ready();
    if (this.synth !== to.synth) {
      this.synth = to.synth;
      this.instrument.setSynth(this.synth);
    }
    this.hears = to.midiIn;
    this.struck = to.pads ?? [];
    this.within = to.group;
    this.preset = to.preset;
    this.midi = to.midi;
    this.visual = to.visual;
    if (this.from !== to.receives || !sameTime(this.timing, to.time) || JSON.stringify(this.noteEffects) !== JSON.stringify(to.noteFx)) {
      this.timing = to.time;
      this.noteEffects = to.noteFx;
      this.from = to.receives;
      this.onNotesChange();
    }
    const muted = this.silent !== to.muted;
    this.silent = to.muted;
    this.sendGains();
    if (muted) this.mute();
    this.setParams(to.params);
    // El afinado guardado lleva el tono general de entonces.
    this.applyTune();
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    clearInterval(this.following);
    this.listeners.clear();
    this.instrument.dispose();
  }

  describe(name: string, color: string | undefined): void {
    this.name = name;
    this.color = color;
    this.changed();
  }

  /** Identificador de uno de sus mandos. Ver `automation.ts`. */
  target(param: string): string { return channelTarget(this.id, param); }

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
    this.sendKnob('pitch', this.bend + this.turned);
  }

  /** Semitonos que alcanza `pitch` en cada extremo. */
  get pitchRange(): number { return this.range; }
  set pitchRange(v: number) {
    this.range = v;
    this.applyTune();
  }

  /** El tono general del proyecto, en centésimas. Lo sigue si `params.mainPitch`. No se guarda con el canal. */
  get mainPitch(): number { return this.main; }
  set mainPitch(v: number) {
    if (v === this.main) return;
    this.main = v;
    this.applyTune();
  }

  /** Afinado fino de la nota base, en centésimas de semitono. */
  get fineTune(): number { return this.cents; }
  set fineTune(v: number) {
    this.cents = v;
    this.applyTune();
  }

  /** La rueda de tono de un teclado, de -1 a 1 del mismo rango. Es de tocar: no se guarda con el canal. */
  get wheel(): number { return this.turned; }
  set wheel(v: number) {
    // Dos canales pueden recibir el uno del otro: solo se pasa una vez.
    for (const c of [this, ...this.layers()]) c.turn(v);
  }
  private turn(v: number): void {
    this.turned = v;
    this.instrument.setWheel(v * this.range);
    this.sendKnob('pitch', this.bend + v);
    this.onWheel(v);
  }

  get volume(): number { return this.level; }
  set volume(v: number) {
    this.level = v;
    this.sendGains();
    this.sendKnob('volume', v * 2 - 1);
    this.changed();
  }

  /** Silencia los pasos, pero el teclado sigue sonando. */
  get muted(): boolean { return this.silent; }
  set muted(v: boolean) {
    this.silent = v;
    this.mute();
    this.changed();
  }

  private mute(): void {
    this.sendSteps();
    // Un clip puede durar minutos: calla ya, y al volver sigue por donde va la canción.
    if (this.clips) this.onNotesChange();
  }

  /** Swing, retraso y duración máxima de sus notas. Los aplica la canción al compilar lo que suena. */
  get time(): ChannelTime { return this.timing; }
  set time(time: ChannelTime) {
    if (sameTime(time, this.timing)) return;
    this.timing = time;
    this.onNotesChange();
    this.changed();
  }

  /** Arpegiador, eco y seguimiento de sus notas. Los aplica la canción al compilar lo que suena. */
  /** El canal del que toca también las notas, en su tiempo y con sus efectos. */
  private hears?: number;
  get midiIn(): number | undefined { return this.hears; }
  set midiIn(channel: number | undefined) {
    this.hears = channel;
    this.changed();
  }
  private struck: readonly Pad[] = [];
  get pads(): readonly Pad[] { return this.struck; }
  set pads(to: readonly Pad[]) {
    this.struck = to;
    this.changed();
  }
  /** En qué idioma canta. Si no canta, nada. */
  get language(): Language | undefined { return this.synth?.id === 'voice' ? LANGUAGES[this.synth.params.language ?? 0] : undefined; }
  private within?: string;
  get group(): string | undefined { return this.within; }
  set group(name: string | undefined) {
    this.within = name;
    this.changed();
  }
  get receives(): number | undefined { return this.from; }
  set receives(id: number | undefined) {
    this.from = id;
    this.onNotesChange();
    this.changed();
  }
  get noteFx(): NoteFx { return this.noteEffects; }
  set noteFx(fx: NoteFx) {
    if (JSON.stringify(fx) === JSON.stringify(this.noteEffects)) return;
    this.noteEffects = fx;
    this.onNotesChange();
    this.changed();
  }

  get pan(): number { return this.position; }
  set pan(v: number) {
    this.position = v;
    this.sendGains();
    this.sendKnob('pan', v);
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
    if (this.sequence && sameSequence(this.sequence, next)) return;
    this.sequence = next;
    this.sendSteps();
  }

  /** Segundos que se oyen del sample: el fragmento, a su tono. Un instrumento, un equipo o un vídeo, nada. */
  get clipSeconds(): number {
    if (this.visual) return (this.visual.media?.seconds ?? 0) / this.speed;
    return this.secondsAt(this.stretched.ratio);
  }
  get songSeconds(): number {
    if (this.speed === 1) return this.clipSeconds;
    return this.visual ? this.visual.media?.seconds ?? 0 : this.secondsAt(this.wanted(1).ratio);
  }
  private secondsAt(ratio: number): number {
    if (this.synth || this.midi) return 0;
    const { start, end, root, tune } = this.params;
    return Math.max(0, Math.min(end, this.seconds) - start) * ratio * 2 ** ((root - tune - STEP_NOTE) / 12);
  }
  get clipStretch(): number { return this.visual ? 1 / this.speed : this.stretched.ratio; }

  /** Una foto dura lo que se quiera. */
  get clipStretches(): boolean { return this.visual?.media?.kind === 'image'; }
  /** Sus clips, como los tiene quien los toca. */
  get playingClips(): ClipSequence { return this.sentClips; }

  /** Los clips de audio que toca. Lo que ya sonaba sigue, salvo que cambien sus clips. */
  setClips(clips: ClipSequence | undefined): void {
    const had = this.clips !== undefined;
    this.clips = clips;
    // El primero que tiene, practicando a otra velocidad: hay que estirarlo.
    if (this.speed !== 1 && had !== (clips !== undefined)) this.later();
    this.clipLength = this.clipSeconds;
    const { events, resume, ...lap } = clips ?? NO_CLIPS;
    // Calladas las notas, también los clips. Si se calla solo, lo decide el hilo de audio.
    const quiet = this.silent && !this.moves.lanes.has('muted');
    const next: ClipSequence = { ...lap, events: quiet ? NO_CLIPS.events : events, resume: quiet ? resume.filter((_, i) => i < CLIP_STRIDE && resume[1] < 0) : resume };
    const same = sameEvents(next.events, this.sentClips.events);
    const starting = resume.length > 0 && resume[1] >= 0;
    if (same && !starting) {
      if (next.length === this.sentClips.length && next.offset === this.sentClips.offset && this.sentClips.resume.length === 0) return;
      next.resume = NO_CLIPS.resume;
    }
    this.sentClips = next;
    // Los de una foto o un vídeo solo se ven.
    if (!this.visual) this.instrument.setClips(next);
  }

  /** Los mandos que se mueven solos mientras suena, por parámetro, en una vuelta como la de `setSequence`. */
  setAutomation(lanes: ReadonlyMap<string, readonly Point[]>, length: number, offset: number): void {
    const mute = this.moves.lanes.has('muted') !== lanes.has('muted');
    this.moves = { lanes, length, offset };
    this.automate();
    if (mute) this.sendSteps();
  }

  private followed: readonly Follow[] = [];
  private tables: readonly FollowTable[] = [];
  /** Los mandos suyos que siguen a un modulador del mixer. */
  setFollows(follows: readonly Follow[]): void {
    if (follows.length === 0 && this.followed.length === 0) return;
    const gone = this.followed.some((f) => !follows.some((x) => x.target === f.target));
    this.followed = follows;
    this.sendFollows();
    if (gone) this.sendBase();
  }
  private sendFollows(): void {
    if (this.followed.length === 0 && this.tables.length === 0) return;
    const next = channelTables(this.settings, this.followed);
    if (next.length === this.tables.length && next.every((x, i) => x.place === this.tables[i].place && x.table.length === this.tables[i].table.length
      && x.table.every((n, k) => n === this.tables[i].table[k]))) return;
    this.tables = next;
    this.instrument.setFollows(next);
  }

  private automate(): void {
    this.sendFollows();
    const { lanes, length, offset } = this.moves;
    if (lanes.size === 0 && this.automated.events.length === 0) return;
    const next = { events: compileChannel(this.settings, lanes), length, offset };
    if (sameSequence(this.automated, next)) return;
    this.automated = next;
    this.instrument.setAutomation(next);
    // Lo que ya no se mueva solo vuelve a su sitio. Lo demás no lo nota.
    this.sendBase();
  }

  private sendBase(): void {
    this.sendGains();
    if (this.synth) this.instrument.setSynth(this.synth);
    else this.instrument.setParams({ shape: this.params.shape });
  }

  /** Si alguna nota empieza en ese tramo del transporte. Silenciado, nunca. */
  soundsIn(from: number, to: number): boolean {
    let any = false;
    eventsIn(this.sent, from, to, () => { any = true; });
    eventsIn(this.sentClips, from, to, (_, i) => { any ||= this.sentClips.events[i + 1] >= 0; }, CLIP_STRIDE);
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
    const followed = this.params.mainPitch;
    this.params = mergeParams(this.params, changes);
    this.instrument.setParams(changes);
    if (this.params.mainPitch !== followed && this.main !== 0) this.applyTune();
    this.changed();
  }

  /** Cambia ajustes del sintetizador. Un canal que no era ese pasa a serlo, con los demás de fábrica. */
  setSynth(changes: SynthParams = {}, id: SynthId = this.synth?.id ?? 'trio'): void {
    this.midi = undefined;
    this.visual = undefined;
    this.synth = this.synth?.id === id ? { ...this.synth, params: { ...this.synth.params, ...changes } } : createSynth(id, changes);
    this.instrument.setSynth(this.synth);
    this.changed();
  }

  /** Lo toca ese plugin. Con el que ya tenía, lo que haya cambiado de él. */
  setPlugin(plugin: PluginState): void {
    this.synth = createSynth('plugin', {}, plugin);
    this.setSynth({}, 'plugin');
  }

  /** El tempo mientras está parado, para lo que va al compás. */
  setTempo(bpm: number): void {
    this.stepSeconds = 15 / bpm;
    this.instrument.setTempo(this.stepSeconds);
  }

  /** Sigue al transporte. `null` para y apaga lo que suene. */
  follow(segment: Segment | null): void {
    if (!segment) this.segments = [];
    else this.segments = [...this.segments.slice(-31), segment];
    this.instrument.follow(segment);
    if (!segment && this.automated.events.length > 0) this.sendBase();
  }

  /** Pone el equipo externo que lo toca, o sus ajustes. Deja de ser un sintetizador. */
  setMidi(midi: MidiOut): void {
    if (this.midi) this.silence();
    if (this.synth) this.instrument.setSynth(undefined);
    this.synth = undefined;
    this.visual = undefined;
    this.midi = midi;
    if (midi.program !== undefined) this.onSend(midi, [0xc0 | midi.channel, midi.program]);
    this.changed();
  }

  /** Pasa a ser un canal de vídeo con ese plugin, o cambia sus ajustes. No suena: su sample es el vacío. */
  setVisual(visual: VisualState): void {
    if (this.synth) this.instrument.setSynth(undefined);
    this.synth = undefined;
    this.midi = undefined;
    this.visual = visual;
    this.changed();
  }

  /** Lo que toca, como lo tiene el hilo de audio. */
  get playing(): Sequence { return this.sent; }
  /** Lo que tocaría aunque esté silenciado. */
  get compiled(): Sequence { return this.sequence ?? this.sent; }
  get automation() { return this.moves; }

  /** De -1 a 1. Se oye en el equipo al momento. */
  private sendKnob(knob: SentKnob, value: number): void {
    if (this.midi) this.onSend(this.midi, knobMessage(knob, this.midi.channel, (Math.min(1, Math.max(-1, value)) + 1) / 2));
  }

  private toMidi(note: number, velocity: number, at?: number, seconds?: number): void {
    if (!this.midi) return;
    this.onSend(this.midi, noteOn(this.midi.channel, note, strength(velocity)), at);
    if (seconds !== undefined) this.onSend(this.midi, noteOff(this.midi.channel, note), (at ?? performance.now()) + seconds * 1000);
  }
  /** Una nota con su hora y lo que dura, del arpegio o del eco. */
  private playLate(note: number, velocity: number, when: number, seconds: number): void {
    // Sin envolvente, un sample suena entero, como en el patrón.
    const duration = this.synth || this.params.envelopeOn ? seconds : Math.max(seconds, this.seconds);
    if (this.midi) this.toMidi(note, velocity, performance.now() + (when - this.ctx.currentTime) * 1000, seconds);
    else this.instrument.noteOn(note, { velocity, when, duration });
    this.onLiveNote();
  }
  private follows(): void {
    this.following ??= setInterval(() => {
      this.liveArp.tick(this.ctx.currentTime);
      this.liveEcho.tick(this.ctx.currentTime);
      if (this.liveArp.busy || this.liveEcho.busy) return;
      clearInterval(this.following);
      this.following = undefined;
    }, 25);
  }

  noteOn(note: number, options?: NoteOptions): void {
    this.sound(note, options);
    if (options?.preview) return;
    if (options?.duration === undefined) {
      const layers = this.layers().filter((c) => !c.muted);
      for (const layer of layers) layer.sound(note, options);
      if (layers.length) this.layered.set(note, layers);
    }
    this.onPlay(note, options?.velocity ?? 1, options?.pressedAt ?? performance.now());
  }
  /** Un golpe: suena como un paso del rack, dure lo que dure el toque. */
  hit(velocity = 1, at = performance.now()): void {
    for (const c of [this, ...this.layers().filter((c) => !c.muted)]) c.strike(velocity, at);
    this.onHit(STEP_NOTE, velocity, at);
  }
  /** Apaga lo que suena del canal y de sus capas, como un plato al agarrarlo. */
  choke(): void {
    for (const c of [this, ...this.layers()]) {
      // En un equipo, el canal MIDI puede ser el de toda la batería: solo esa nota.
      if (c.midi) for (const value of [127, 0]) c.onSend(c.midi, notePressure(c.midi.channel, STEP_NOTE, value));
      else c.silence();
    }
  }
  private strike(velocity: number, pressedAt: number): void {
    const seconds = this.segments.at(-1)?.stepSeconds ?? this.stepSeconds ?? 15 / 130;
    // Sin envolvente, un sample suena entero, como en el patrón.
    const duration = this.synth || this.params.envelopeOn ? seconds : Math.max(seconds, this.seconds);
    if (this.midi) this.toMidi(STEP_NOTE, velocity, undefined, seconds);
    else this.instrument.noteOn(STEP_NOTE, { velocity, pressedAt, duration });
    this.onLiveNote();
  }
  /** Suena, sin decir a nadie que se ha tocado. */
  private sound(note: number, options?: NoteOptions): void {
    const velocity = options?.velocity ?? 1;
    // Lo que toca la página con su duración, y lo que solo se oye al editar, van tal cual.
    const live = !options?.preview && options?.duration === undefined;
    if (this.noteFx.arp.mode !== 'off' && live) {
      // Las teclas no suenan: dicen qué notas recorre.
      this.liveArp.press(note, velocity, this.ctx.currentTime);
      this.follows();
    } else {
      if (live && this.noteFx.echo.count > 0) {
        this.liveEcho.press(note, velocity, this.ctx.currentTime);
        this.follows();
      }
      if (this.midi) this.toMidi(note, velocity, undefined, options?.duration);
      else this.instrument.noteOn(note, options);
      this.onLiveNote();
    }
  }
  noteOff(note: number, releasedAt?: number): void {
    this.hush(note, releasedAt);
    for (const layer of this.layered.get(note) ?? []) layer.hush(note, releasedAt);
    this.layered.delete(note);
    this.onRelease(note, releasedAt ?? performance.now());
  }
  private hush(note: number, releasedAt?: number): void {
    this.liveEcho.release(note, this.ctx.currentTime);
    if (this.liveArp.release(note)) {
      // Era del arpegio: sus notas ya se sueltan solas.
    } else if (this.midi) this.onSend(this.midi, noteOff(this.midi.channel, note));
    else this.instrument.noteOff(note, releasedAt);
  }
  /** Corta todo lo que suene en el canal. */
  silence(): void {
    this.liveArp.clear();
    this.liveEcho.clear();
    this.instrument.stopAll();
    // Callar todo, y soltar todas las teclas.
    if (this.midi) for (const control of [120, 123]) this.onSend(this.midi, controlChange(this.midi.channel, control, 0));
  }
  flush(): Promise<void> { return this.instrument.flush(); }

  get seconds(): number {
    return this.sample.channels[0].length / this.sample.sampleRate;
  }

  private applyTune(): void {
    const main = this.params.mainPitch ? this.main : 0;
    this.setParams({ tune: this.bend * this.range + (this.cents + main) / 100 });
  }

  private changed(): void {
    this.automate();
    // Otro sample, otro recorte u otro tono: sus clips duran otra cosa.
    if (this.clips && this.clipSeconds !== this.clipLength) this.onNotesChange();
    for (const listener of this.listeners) listener();
  }

  private sendGains(): void {
    this.instrument.setGains(...channelGains(this.level, this.position));
  }

  private sendSteps(): void {
    const own = () => {
      const words = [''];
      return { events: pack(this.notes.map(noteEvent), words), words, length: patternLength([this.notes]), offset: 0 };
    };
    const sequence = this.sequence ?? own();
    // Si se calla solo, lo decide el hilo de audio.
    this.sent = this.silent && !this.moves.lanes.has('muted') ? { ...sequence, events: new Float64Array() } : sequence;
    this.instrument.setSteps(this.sent);
  }
}
