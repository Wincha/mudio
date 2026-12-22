import { parseTarget, type Point } from './automation.ts';
import { lfoHeight, type LfoPoint } from './wave.ts';

/** Un clip de automatización: el mando que mueve y su dibujo, de 0 a 1 de lo que dura el patrón que lo lleva. */
export interface Curve {
  target: string;
  points: readonly LfoPoint[];
}
export const MAX_CURVE_POINTS = 64;
/** Cada cuántos pasos se manda un valor. */
const GRID = 1 / 4;

/** El valor en ese lugar, de 0 a 1. Con dos puntos en el mismo, el segundo: es un salto. */
export function curveAt(points: readonly LfoPoint[], x: number): number {
  const i = points.findLastIndex((p) => p[0] <= x);
  if (i < 0) return points[0][1];
  return i === points.length - 1 ? points[i][1] : lfoHeight(points[i], points[i + 1], x);
}

/** Lo último que se calculó de cada dibujo: solo se toca uno cada vez, y los demás son los mismos. */
const sampled = new WeakMap<readonly LfoPoint[], { length: number; events: readonly Point[] }>();

/** Los eventos de la curva a lo largo de esos pasos. Lo que no cambia no se repite. */
export function sampleCurve(points: readonly LfoPoint[], length: number): readonly Point[] {
  const known = sampled.get(points);
  if (known?.length === length) return known.events;
  const out: Point[] = [];
  for (let step = 0; step <= length; step += GRID) {
    const value = Math.round(curveAt(points, step / length) * 1e5) / 1e5;
    if (out.at(-1)?.[1] !== value) out.push([step, value]);
  }
  sampled.set(points, { length, events: out });
  return out;
}

/** El punto dentro de su sitio, y con tensión solo si la tiene: en JSON, un hueco se leería como otra cosa. */
export function tidy([x, y, bend]: LfoPoint): LfoPoint {
  const [at, value] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
  return Number.isFinite(bend) && bend !== 0 ? [at, value, Math.min(1, Math.max(-1, bend!))] : [at, value];
}

/** La de un archivo: un mando que existe y al menos los dos extremos, en orden. Si no, ninguna. */
export function readCurve(raw: unknown): Curve | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { target, points } = raw as Record<string, unknown>;
  if (typeof target !== 'string' || !parseTarget(target) || !Array.isArray(points)) return undefined;
  const kept = points.filter((p): p is LfoPoint => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .slice(0, MAX_CURVE_POINTS).map(tidy);
  const fine = kept.length >= 2 && kept[0][0] === 0 && kept.at(-1)![0] === 1 && kept.every((p, i) => i === 0 || p[0] >= kept[i - 1][0]);
  return fine ? { target, points: kept } : undefined;
}
