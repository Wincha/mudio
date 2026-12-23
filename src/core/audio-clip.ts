/**
 * Números por clip en `ClipSequence`: el paso en que empieza, los segundos que se salta y los que dura; su volumen, los segundos
 * de sus dos fundidos, los que llevaba ya sonando donde se empieza y los que dura entero.
 */
export const CLIP_STRIDE = 8;
const PLAIN = [1, 0, 0, 0, Infinity];
/** Lo más que se sube un clip. */
export const MAX_CLIP_GAIN = 4;
export type ClipEvent = readonly [start: number, skip: number, seconds: number, ...rest: number[]];
/** En los segundos que se salta: no es un clip, calla lo que suene del canal. */
export const CLIP_CUT = -1;

/** Los clips de audio de un canal. Los segundos son de los que se oyen: el afinado del canal ya está contado. */
export interface ClipSequence {
  /** En la vuelta, ordenados. Los que llegan al final de su sample duran infinito. */
  events: Float64Array;
  /** Pasos que dura la vuelta. */
  length: number;
  /** Paso del transporte en el que empieza una vuelta. */
  offset: number;
  /** En pasos del transporte y una sola vez: lo que ya había empezado donde se empieza a tocar, o donde se retoma tras un cambio. */
  resume: Float64Array;
}

export const NO_CLIPS: ClipSequence = { events: new Float64Array(), length: 16, offset: 0, resume: new Float64Array() };

export const packClips = (clips: readonly ClipEvent[]) =>
  Float64Array.from([...clips].sort((a, b) => a[0] - b[0]).flatMap((c) => [...c, ...PLAIN.slice(c.length - 3)]));

export const sameEvents = (a: Float64Array, b: Float64Array) => a.length === b.length && a.every((n, i) => n === b[i]);
