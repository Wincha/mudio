import { valueAt, type Point } from './automation.ts';
import type { Segment } from './step-sequencer.ts';

/** Los BPM que caben en el campo del tempo, y en su mando grabado (`main.tempo`), de 0 a 1. */
export const [TEMPO_MIN, TEMPO_MAX] = [10, 522];
export const bpmOf = (fraction: number) => TEMPO_MIN + fraction * (TEMPO_MAX - TEMPO_MIN);
export const fractionOfBpm = (bpm: number) => (bpm - TEMPO_MIN) / (TEMPO_MAX - TEMPO_MIN);
/**
 * Los BPM que se ven al dibujar esos, el más bajo y el más alto: con sitio alrededor y de cuarenta en cuarenta, para que una línea de
 * cuatro sean diez justos. Con todo el recorrido a la vista no se podría afinar.
 */
export function tempoView(bpms: readonly number[]): [low: number, high: number] {
  const [min, max] = [Math.min(...bpms), Math.max(...bpms)];
  const around = Math.max(20, (max - min) / 4);
  const low = Math.max(TEMPO_MIN, Math.floor((min - around) / 10) * 10);
  return [low, Math.min(TEMPO_MAX, low + Math.ceil((max + around - low) / 40) * 40)];
}
/** Lo que dura un paso a ese tempo. */
export const stepSecondsOf = (bpm: number) => 15 / bpm;

/** Los cambios de tempo de una vuelta, como los de cualquier mando grabado. */
export interface TempoLane {
  points: readonly Point[];
  /** Pasos de la vuelta. */
  length: number;
  /** Paso del transporte en el que empieza una vuelta. */
  offset: number;
}
/** Con el tempo de la canción, el que vale antes del primer cambio de cada vuelta. */
export interface TempoMap extends TempoLane {
  bpm: number;
  /** A qué velocidad se toca, sobre la suya. Sin ella, a la suya. */
  rate?: number;
}

// Una vuelta infinita no da la vuelta.
const mod = (a: number, b: number) => (Number.isFinite(b) ? a - Math.floor(a / b) * b : a);

/** El tempo en ese paso del transporte. */
export function tempoAt({ bpm, points, length, offset, rate = 1 }: TempoMap, step: number): number {
  if (points.length === 0) return bpm * rate;
  const value = valueAt(points, mod(step - offset, length));
  // En BPM enteros, como el campo del tempo.
  return (value === undefined ? bpm : Math.round(bpmOf(value))) * rate;
}

/**
 * Los tramos que siguen a `last`, uno donde cambia el tempo, mirando paso a paso desde `from` (un paso entero, el
 * primero que falta por mirar) hasta que empiece uno en `until`. El tempo cambia al empezar un paso. `scanned`,
 * hasta dónde se ha mirado: por ahí sigue la próxima vez.
 */
export function tempoSegments(map: TempoMap, last: Segment, from: number, until: { time?: number; step?: number }): { segments: Segment[]; scanned: number } {
  const segments: Segment[] = [];
  const [endTime, endStep] = [until.time ?? Infinity, until.step ?? Infinity];
  let now = last;
  let step = Math.ceil(from);
  if (map.points.length === 0) {
    // Sin cambios no hay nada que mirar: se llega de una vez.
    const reach = Math.min(endStep, Math.ceil(now.step + (endTime - now.time) / now.stepSeconds));
    return { segments, scanned: Math.max(step, Number.isFinite(reach) ? reach : step) };
  }
  for (; step < endStep; step++) {
    const time = now.time + (step - now.step) * now.stepSeconds;
    if (time >= endTime) break;
    const stepSeconds = stepSecondsOf(tempoAt(map, step));
    if (Math.abs(stepSeconds - now.stepSeconds) < 1e-12) continue;
    now = { time, step, stepSeconds };
    segments.push(now);
  }
  return { segments, scanned: step };
}

/** El paso, con decimales, al que se llega en esos segundos desde el paso 0. */
export function stepAfter(map: TempoMap, seconds: number): number {
  const first: Segment = { time: 0, step: 0, stepSeconds: stepSecondsOf(tempoAt(map, 0)) };
  const s = tempoSegments(map, first, 1, { time: seconds }).segments.at(-1) ?? first;
  return s.step + (seconds - s.time) / s.stepSeconds;
}

/** Segundos desde el paso 0 hasta ese. */
export function secondsUntil(map: TempoMap, step: number): number {
  const first: Segment = { time: 0, step: 0, stepSeconds: stepSecondsOf(tempoAt(map, 0)) };
  const all = [first, ...tempoSegments(map, first, 1, { step: Math.ceil(step) }).segments];
  const s = all[all.length - 1];
  return s.time + (step - s.step) * s.stepSeconds;
}
