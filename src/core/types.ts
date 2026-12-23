import type { Bank } from './bank.ts';

/** PCM ya decodificado, un Float32Array por canal. */
export interface SampleData {
  sampleRate: number;
  channels: Float32Array<ArrayBuffer>[];
  /** Si está, no es un sonido sino un instrumento entero, y lo toca `multi.rs`. */
  bank?: Bank;
}

/** Los dos lados juntos, para escuchar qué hay o dibujarlo. */
export function monoOf({ channels, sampleRate }: SampleData): { x: Float32Array<ArrayBuffer>; rate: number } {
  const x = new Float32Array(channels[0]?.length ?? 0);
  for (const side of channels) for (let i = 0; i < x.length; i++) x[i] += side[i] / channels.length;
  return { x, rate: sampleRate };
}

/** Tiempos en segundos, sustain 0..1. Todos los tramos son lineales. */
export interface Adsr {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

/** Envolvente completa: delay → attack → hold → decay → sustain → release. Solo el motor WASM. */
export interface Envelope extends Adsr {
  delay: number;
  hold: number;
  /** Cuánto se curva cada tramo, de -1 a 1. En positivo va primero deprisa. */
  attackTension: number;
  decayTension: number;
  releaseTension: number;
  /** Con 1, los tiempos van en negras y siguen el tempo. */
  tempo: number;
}

export interface Note {
  /** Instante de inicio en el reloj del AudioContext. Pasado = cuanto antes. */
  when: number;
  /** Tiempo con la tecla pulsada; después empieza el release. */
  duration: number;
  /** Nota MIDI que suena y nota MIDI a la que el sample suena sin transponer. */
  note: number;
  root: number;
  velocity: number;
  /** Fragmento del sample que se reproduce, en segundos del sample. */
  start: number;
  end: number;
  adsr: Adsr;
}

/** Lo que se puede cambiar mientras una nota suena. */
export interface LiveParams {
  gated: boolean;
  root: number;
  end: number;
  envelope: Envelope;
  /** Voces que pueden sonar a la vez. Cero, todas. */
  polyphony: number;
  /** Grupo de canales que corta cada nota, y el que corta a este. Cero, ninguno. */
  cutGroup: number;
  cutBy: number;
  /** Las notas de la primera a la última suenan; las demás, no. */
  keyFrom: number;
  keyTo: number;
  /** Bucle del sample mientras dura la tecla. El modo, en el orden de `LOOPS`; el fundido, de 0 a 1 de lo que mide. */
  loop: { mode: number; start: number; end: number; fade: number };
  /** Dónde empieza cada trozo del sample, en segundos: con alguno, cada nota desde C5 toca uno, sin transponer. */
  slices?: number[];
}

/** Nota con lo que solo entiende el motor WASM. */
export interface LiveNote extends Note {
  /** Identifica la nota para soltarla. */
  id: number;
  /** Lo que dura la tecla, en segundos. A diferencia de `duration`, solo cuenta con `gated`. */
  key: number;
  /** Con envolvente. Sin ella, el sample suena entero. */
  gated: boolean;
  adsr: Envelope;
  /** Fundido mínimo al soltar, robar, parar o llegar a un fin recortado. */
  declick: number;
  /** Rampa mínima de entrada, también al principio del sample. */
  declickIn?: number;
  /** El fundido de un fin recortado sigue leyendo el sample en vez de acabar en él. */
  bleed?: boolean;
}

export const MAX_VOICES = 512;

export function playbackRate(note: number, root: number): number {
  return 2 ** ((note - root) / 12);
}
