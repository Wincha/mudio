import { number } from './effects.ts';
import { readSlices } from './slicer.ts';

/** El bucle de un sample: ninguno, hacia delante o de ida y vuelta. En el orden del motor. */
export const LOOPS = ['off', 'forward', 'pingPong'] as const;
export type LoopMode = (typeof LOOPS)[number];

/** Lo que se toca de un sample, en segundos, y lo que se repite mientras dura la nota. Infinito es el final. */
export interface SampleCut {
  start: number;
  end: number;
  loop: LoopMode;
  loopStart: number;
  loopEnd: number;
  /** Parte del bucle en que el final se mezcla con lo que hay antes del inicio. */
  loopFade: number;
  /** Troceado: dónde empieza cada trozo, en segundos. Con alguno, cada nota desde C5 toca uno (ver `slicer.ts`). */
  slices: number[];
}
/** Como se guarda: en JSON no hay infinito, y en su lugar va `null`. */
export type PackedCut = Omit<SampleCut, 'end' | 'loopEnd'> & { end: number | null; loopEnd: number | null };

export const WHOLE: SampleCut = { start: 0, end: Infinity, loop: 'off', loopStart: 0, loopEnd: Infinity, loopFade: 0, slices: [] };

const finite = (x: number) => (Number.isFinite(x) ? x : null);
export const packCut = ({ start, end, loop, loopStart, loopEnd, loopFade, slices }: SampleCut): PackedCut =>
  ({ start, end: finite(end), loop, loopStart, loopEnd: finite(loopEnd), loopFade, slices: [...slices] });

/** Lee uno guardado, que puede venir de cualquier sitio o ser de antes de que hubiera bucles. */
export function readCut(raw: Readonly<Record<string, unknown>>): SampleCut {
  const until = (x: unknown) => (typeof x === 'number' ? number(x, 0, 1e6, Infinity) : Infinity);
  return {
    start: number(raw.start, 0, 1e6, 0), end: until(raw.end),
    loop: LOOPS.find((x) => x === raw.loop) ?? 'off',
    loopStart: number(raw.loopStart, 0, 1e6, 0), loopEnd: until(raw.loopEnd), loopFade: number(raw.loopFade, 0, 1, 0),
    slices: readSlices(raw.slices),
  };
}

export const loopToDsp = ({ loop, loopStart, loopEnd, loopFade }: SampleCut) =>
  ({ mode: LOOPS.indexOf(loop), start: loopStart, end: loopEnd, fade: loopFade });

/** Los puntos de bucle que trae un wav, del primero que tenga. Nada si no es un wav o no trae ninguno. */
export function readWavLoop(file: ArrayBuffer): Pick<SampleCut, 'loopStart' | 'loopEnd'> | undefined {
  const v = new DataView(file);
  const name = (at: number) => String.fromCharCode(...new Uint8Array(file, at, 4));
  if (file.byteLength < 12 || name(0) !== 'RIFF' || name(8) !== 'WAVE') return undefined;
  let rate = 0;
  let loop: [number, number] | undefined;
  for (let at = 12; at + 8 <= file.byteLength;) {
    const start = at + 8;
    const size = v.getUint32(at + 4, true);
    const whole = Math.min(size, file.byteLength - start);
    const id = name(at);
    if (id === 'fmt ' && whole >= 8) rate = v.getUint32(start + 4, true);
    if (id === 'smpl' && whole >= 60 && v.getUint32(start + 28, true) > 0) loop = [v.getUint32(start + 44, true), v.getUint32(start + 48, true)];
    at = start + size + (size % 2);
  }
  // El último frame también suena.
  return loop && rate > 0 && loop[1] > loop[0] ? { loopStart: loop[0] / rate, loopEnd: (loop[1] + 1) / rate } : undefined;
}
