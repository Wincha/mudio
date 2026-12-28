import type { SampleData } from './types.ts';

/** Lo que se mide de una vez, en segundos. */
const WINDOW = 0.01;
/** Un chasquido suelto no es una palabra. */
const BLIP = 0.03;
export const QUIET = -100;

/** Lo fuerte que suena cada centésima, en dB: el canal que más suene. */
export function levelsOf({ channels, sampleRate }: SampleData): Float32Array {
  const size = Math.max(1, Math.round(WINDOW * sampleRate));
  const levels = new Float32Array(Math.ceil((channels[0]?.length ?? 0) / size)).fill(QUIET);
  for (const pcm of channels) {
    for (let i = 0; i < levels.length; i++) {
      const [from, to] = [i * size, Math.min(pcm.length, (i + 1) * size)];
      let sum = 0;
      for (let k = from; k < to; k++) sum += pcm[k] * pcm[k];
      levels[i] = Math.max(levels[i], 10 * Math.log10(sum / (to - from) + 1e-10));
    }
  }
  return levels;
}

/** Dónde poner el umbral: algo por encima del ruido de fondo, y siempre por debajo de lo que se dice. */
export function guessThreshold(levels: Float32Array): number {
  const heard = levels.filter((v) => v > QUIET + 10).sort();
  if (heard.length === 0) return -50;
  const [floor, loud] = [heard[Math.floor(heard.length * 0.05)], heard[Math.floor(heard.length * 0.9)]];
  return Math.round(Math.max(-70, floor + Math.max(3, (loud - floor) * 0.35)));
}

export interface SilenceOptions {
  /** En dB: por debajo, es silencio. */
  below: number;
  /** Lo que tiene que durar una pausa para quitarla, en segundos. */
  pause: number;
  /** Lo que se deja a cada lado de lo que suena, en segundos. */
  margin: number;
}

/** Los trozos que suenan, en segundos: lo que queda al quitar las pausas. */
export function soundingParts(levels: Float32Array, { below, pause, margin }: SilenceOptions): [from: number, to: number][] {
  const runs: [number, number][] = [];
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] < below) continue;
    const from = i;
    while (i < levels.length && levels[i] >= below) i++;
    runs.push([from * WINDOW, i * WINDOW]);
  }
  const parts: [number, number][] = [];
  for (const [from, to] of runs) {
    const last = parts.at(-1);
    if (last && from - last[1] < pause) last[1] = to;
    else parts.push([from, to]);
  }
  const end = levels.length * WINDOW;
  const kept = parts.filter(([from, to]) => to - from >= BLIP);
  // Con mucho margen, dos trozos se pueden tocar.
  return kept.reduce<[number, number][]>((out, [from, to]) => {
    const [a, b] = [Math.max(0, from - margin), Math.min(end, to + margin)];
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = b;
    else out.push([a, b]);
    return out;
  }, []);
}
