import type { Master } from '../engines/audio-system.ts';
import { createWasm } from '../engines/worklet.ts';
import { NO_CLIPS, type ClipSequence } from './audio-clip.ts';
import type { FollowTable } from './followers.ts';
import { soundBank } from './grain.ts';
import { STEP_NOTE, STEPS } from './notes.ts';
import { loopToDsp, WHOLE, type SampleCut } from './sample-loop.ts';
import { DEFAULT_SHAPE, shapeToDsp, type SamplerShape } from './sampler-shape.ts';
import { LANGUAGES, type Language } from './languages.ts';
import { wordTable } from './speech.ts';
import type { Segment, Sequence } from './step-sequencer.ts';
import { synthToDsp, tablesOf, type SynthState } from './synth.ts';
import type { Envelope, LiveNote, SampleData } from './types.ts';

export interface SamplerParams extends SampleCut {
  /** Nota MIDI a la que el sample, o el sintetizador, suena sin transponer. */
  root: number;
  /** Afinación en semitonos, con decimales. */
  tune: number;
  /** Apagada de fábrica: el sample suena entero aunque se suelte la tecla. */
  envelopeOn: boolean;
  /** Cada paso apaga lo que sonara en el canal. El teclado en vivo no corta. */
  cutSelf: boolean;
  /** Grupo de canales que corta cada nota de este, de 1 a 99. Cero, ninguno. */
  cutGroup: number;
  /** El grupo que lo corta a él. */
  cutBy: number;
  /** Voces que pueden sonar a la vez. Al pasarse, calla la más antigua. Cero, sin límite. */
  polyphony: number;
  /** Cómo se suavizan la entrada y la salida de cada nota, para que no chasquee. */
  declick: DeclickMode;
  /** Zona de teclas: la primera y la última nota en las que suena el canal. Fuera de ella, nada. */
  keyFrom: number;
  keyTo: number;
  /** Sigue el tono general del proyecto. */
  mainPitch: boolean;
  envelope: Envelope;
  /** El filtro, los LFO y las demás envolventes. */
  shape: SamplerShape;
}

export type ParamChanges = Partial<Omit<SamplerParams, 'envelope'>> & { envelope?: Partial<Envelope> };

export interface NoteOptions {
  velocity?: number;
  /** Instante en el reloj del AudioContext. Por defecto, cuanto antes. */
  when?: number;
  /**
   * Para tocar en vivo: momento de la pulsación, como `event.timeStamp` o `performance.now()`.
   * Sustituye a `when` y hace que todas las notas tengan el mismo retraso.
   */
  pressedAt?: number;
  /** Sin duración, la nota dura hasta `noteOff`. */
  duration?: number;
  /** Solo para oírla mientras se edita: no se graba. */
  preview?: boolean;
}

export interface Instrument {
  noteOn(note: number, options?: NoteOptions): void;
  /** Suelta la tecla. No afecta a las notas lanzadas con duración. Sin envolvente, el sample sigue hasta el final. */
  noteOff(note: number, releasedAt?: number): void;
  /**
   * Afecta también a las notas que suenan, salvo `start` y `delay`, que ya han pasado.
   * Solo envía números al hilo de audio: se puede llamar al arrastrar un control.
   */
  setParams(changes: ParamChanges): void;
  /** Desvía el tono de todo el canal, en semitonos, sin ser un ajuste: la rueda de un teclado. */
  setWheel(semitones: number): void;
  /** Cambia de sample; las notas que ya suenan acaban con el suyo. */
  setSample(sample: SampleData): void;
  /** Cuántas veces más dura el sample que suena que el que se ve: lo que se le recorte se mide en este. */
  setScale(scale: number): void;
  /** Toca con el sintetizador en lugar del sample; sin valor, al revés. También cambia las notas que suenan. */
  setSynth(synth: SynthState | undefined): void;
  /** Volumen de cada lado. El motor lo suaviza. */
  setGains(left: number, right: number): void;
  /** Notas que se repiten con el transporte. Su duración solo cuenta con envolvente; sin ella, suena el sample entero. */
  setSteps(sequence: Sequence): void;
  /** Los clips de audio que toca con el transporte: su sample, desde donde digan. */
  setClips(clips: ClipSequence): void;
  /** Los mandos que se mueven solos. Mandan sobre los valores fijos mientras suena. */
  setAutomation(sequence: Sequence): void;
  /** Los que siguen a un modulador del mixer. Ver `followers.ts`. */
  setFollows(tables: readonly FollowTable[]): void;
  /** Sigue al transporte. `null` para y apaga lo que suene. */
  follow(segment: Segment | null): void;
  /** Lo que dura un paso, para lo que va al compás. Mientras suena el transporte, manda él. */
  setTempo(stepSeconds: number): void;
  /** Pista del mezclador a la que va, si la salida es uno. */
  route(track: number): void;
  stopAll(): void;
  flush(): Promise<void>;
  dispose(): void;
}

const STRAIGHT = { attackTension: 0, decayTension: 0, releaseTension: 0, tempo: 0 } as const;
const FLAT: Envelope = { delay: 0, attack: 0, hold: 0, decay: 0, sustain: 1, release: 0, ...STRAIGHT };

/** Modos de antichasquido. Se guardan por nombre: solo se añade. */
export const DECLICK_MODES = ['out', 'transient', 'transientBleed', 'generic', 'smooth', 'crossfade'] as const;
export type DeclickMode = (typeof DECLICK_MODES)[number];
/**
 * Rampa de entrada y fundido de salida, en segundos, y si el fundido de un fin recortado sigue leyendo
 * el sample (`bleed`) o acaba en él. El de fábrica solo suaviza el final, para no tocar el golpe.
 */
export const DECLICKING: Record<DeclickMode, { in: number; out: number; bleed: boolean }> = {
  out: { in: 0, out: 0.01, bleed: false },
  transient: { in: 0.0005, out: 0.01, bleed: false },
  transientBleed: { in: 0.0005, out: 0.02, bleed: true },
  generic: { in: 0.02, out: 0.02, bleed: true },
  smooth: { in: 0.1, out: 0.1, bleed: true },
  crossfade: { in: 0.2, out: 0.2, bleed: true },
};

/** La nota 60 es C5. La envolvente arranca apagada, con una forma visible al encenderla. */
export const DEFAULTS: SamplerParams = {
  root: 60, ...WHOLE, tune: 0, envelopeOn: false, cutSelf: false, cutGroup: 0, cutBy: 0, polyphony: 0, declick: 'out', keyFrom: 0, keyTo: 127, mainPitch: true,
  envelope: { delay: 0, attack: 0.02, hold: 0.1, decay: 0.2, sustain: 0.5, release: 0.1, ...STRAIGHT },
  shape: DEFAULT_SHAPE,
};
/** Hasta dónde llegan los grupos de corte y el límite de voces. */
export const MAX_GROUP = 99;
export const MAX_POLYPHONY = 64;
const SCHEDULED = -1;

/** De `performance.now()` a `Date.now()`, el único reloj que hay también en el hilo de audio. */
const toWallClock = (t?: number) => (t === undefined ? undefined : Date.now() - (performance.now() - t));

export function mergeParams(p: SamplerParams, c: ParamChanges): SamplerParams {
  return { ...p, ...c, envelope: { ...p.envelope, ...c.envelope }, shape: c.shape ? { ...p.shape, ...c.shape } : p.shape };
}

export async function createInstrument(
  ctx: { readonly currentTime: number; readonly destination?: AudioNode }, sample: SampleData, changes: ParamChanges = {},
  output: AudioNode | Master = ctx.destination!,
): Promise<Instrument> {
  let params = mergeParams(DEFAULTS, changes);
  let sequence: Sequence = { events: new Float64Array(), length: STEPS, offset: 0 };
  let clips = NO_CLIPS;
  /** Los clips llevan la misma nota que los pasos. */
  const playing = () => sequence.events.length > 0 || clips.events.length > 0 || clips.resume.length > 0;
  /** Lo que se ha enviado ya. */
  let kind: SynthState['id'] | undefined;
  let tables: readonly Float32Array[] = [];
  let wheel = 0;
  let scale = 1;
  /** El recorte, en segundos del que suena. */
  const cut = () => (scale === 1 ? params : {
    ...params, start: params.start * scale, end: params.end * scale, loopStart: params.loopStart * scale, loopEnd: params.loopEnd * scale,
    slices: params.slices.map((x) => x * scale),
  });
  const root = () => params.root - params.tune - wheel;
  const sendParams = () => {
    const { envelopeOn: gated, polyphony, cutGroup, cutBy, keyFrom, keyTo } = params;
    const { end, slices } = cut();
    engine.setParams({
      root: root(), end, gated, envelope: envelope(), polyphony, cutGroup, cutBy, keyFrom, keyTo, loop: loopToDsp(cut()), slices,
    });
  };
  const envelope = () => (params.envelopeOn ? params.envelope : FLAT);
  const engine = await createWasm(sample, output);
  sendParams();
  const sendShape = () => engine.setShape(shapeToDsp(params.shape));
  if (changes.shape) sendShape();

  const makeNote = (id: number, note: number, velocity: number, when: number, duration: number): LiveNote => {
    const { in: declickIn, out: declick, bleed } = DECLICKING[params.declick];
    return {
      id, when, duration, note, velocity, root: root(), start: cut().start, end: cut().end,
      key: Infinity, gated: params.envelopeOn, adsr: envelope(), declick, declickIn, bleed,
    };
  };
  /** Lo que canta una voz. Tiene que llegar antes que las notas que lo usan. */
  let words: readonly string[] = [''];
  const sendWords = () => { if (kind === 'voice') engine.setTable(0, wordTable(words, reads)); };
  /** Lo que toca un instrumento de samples. */
  const sendBank = () => {
    if (kind === 'multi' && sample.bank) engine.setBank(sample.bank);
    else if (kind === 'grain' && !sample.bank) engine.setBank(soundBank(sample));
  };
  /** En qué idioma. */
  let reads: Language = 'es';
  const sendSteps = () => engine.setSteps(sequence, makeNote(SCHEDULED, STEP_NOTE, 1, 0, Infinity), params.cutSelf);

  return {
    noteOn(note, { velocity = 1, when = 0, duration, pressedAt } = {}) {
      const id = duration === undefined ? note : SCHEDULED;
      engine.noteOn(makeNote(id, note, velocity, when, duration ?? Infinity), toWallClock(pressedAt));
    },
    noteOff(note, releasedAt) {
      engine.noteOff(note, toWallClock(releasedAt));
    },
    setParams(next) {
      params = mergeParams(params, next);
      sendParams();
      if (next.shape) sendShape();
      if (playing()) sendSteps();
    },
    setWheel(semitones) {
      wheel = semitones;
      sendParams();
      if (playing()) sendSteps();
    },
    setSample(next) {
      sample = next;
      engine.setSample(next);
      sendBank();
    },
    setScale(next) {
      if (next === scale) return;
      scale = next;
      sendParams();
      if (playing()) sendSteps();
    },
    setSynth(next) {
      engine.setSynth(next ? synthToDsp(next) : null);
      // Otro instrumento empieza sin tablas.
      const other = next?.id !== kind;
      const language = LANGUAGES[next?.params.language ?? 0] ?? 'es';
      const again = language !== reads;
      reads = language;
      if (other) tables = [];
      kind = next?.id;
      if (other) sendBank();
      if (other || again) sendWords();
      const now = next ? tablesOf(next) : [];
      now.forEach((table, i) => { if (table !== tables[i]) engine.setTable(i, table); });
      tables = now;
    },
    setGains: (left, right) => engine.setGains(left, right),
    setSteps(next) {
      const said = next.words ?? [''];
      if (said.length !== words.length || said.some((w, i) => w !== words[i])) {
        words = said;
        sendWords();
      }
      sequence = next;
      sendSteps();
    },
    setClips(next) {
      clips = next;
      sendSteps();
      engine.setClips(next);
    },
    setAutomation: (next) => engine.setAutomation(next),
    setFollows: (tables) => engine.setFollows(tables),
    follow: (segment) => engine.follow(segment),
    setTempo: (stepSeconds) => engine.setTempo(stepSeconds),
    route: (track) => engine.route(track),
    stopAll: () => engine.stopAll(),
    flush: () => engine.flush(),
    dispose: () => engine.dispose(),
  };
}
