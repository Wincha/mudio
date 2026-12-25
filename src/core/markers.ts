import { MAX_STEPS, STEPS } from './notes.ts';

/**
 * Marcadores del playlist: `jump`, un sitio con nombre al que saltar; `loop`, el principio de un bucle que acaba en
 * el siguiente marcador de saltar o de bucle (o al final); `meter`, un cambio de compás; `chord`, un acorde (su nombre, «Am7»), hasta el siguiente. Se guardan por nombre: solo
 * se añade.
 */
export const MARKER_KINDS = ['jump', 'loop', 'meter', 'chord'] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];

export interface Marker {
  /** En pasos de la canción. */
  step: number;
  kind: MarkerKind;
  name: string;
  /** En los de compás: tiempos del compás y la figura que vale uno (4, negra; 8, corchea). */
  beats?: number;
  unit?: number;
}

export const [MAX_BEATS, UNITS] = [32, [2, 4, 8, 16] as const];
/** El compás de fábrica, el de los proyectos sin marcadores. */
export const COMMON = { beats: 4, unit: 4 };
export const MAX_NAME = 60;

const ends = (m: Marker) => m.kind === 'jump' || m.kind === 'loop';

/** El bucle de lo que empieza en `start`, en una canción de `length` pasos: el suyo o, si no, el primero. */
export function loopRegion(markers: readonly Marker[], start: number, length: number): [number, number] | undefined {
  const loops = markers.filter((m) => m.kind === 'loop' && m.step < length);
  const own = loops.findLast((m) => m.step <= start) ?? loops[0];
  if (!own) return undefined;
  const end = markers.find((m) => ends(m) && m.step > own.step)?.step ?? length;
  return [own.step, Math.min(end, length)];
}

/** El siguiente marcador de saltar o de bucle (`by` 1) o el anterior (-1) a ese paso. */
export function nextMarker(markers: readonly Marker[], step: number, by: 1 | -1): Marker | undefined {
  const all = markers.filter(ends);
  return by > 0 ? all.find((m) => m.step > step) : all.findLast((m) => m.step < step);
}

/** Pasos de un compás. */
export const barSteps = ({ beats, unit }: { beats: number; unit: number }) => (beats * STEPS) / unit;
/** Pasos de un tiempo. */
export const beatSteps = ({ unit }: { unit: number }) => STEPS / unit;

/** Un compás de la canción: dónde empieza, su número (desde 1) y cómo es. */
export interface Bar {
  step: number;
  bar: number;
  beats: number;
  unit: number;
}

/** Los compases que empiezan antes de `until`. Un cambio de compás empieza uno nuevo, aunque el anterior se quede corto. */
export function barsUntil(markers: readonly Marker[], until: number): Bar[] {
  const changes = markers.filter((m) => m.kind === 'meter');
  const out: Bar[] = [];
  let meter = COMMON;
  let next = 0;
  for (let step = 0, bar = 1; step < until; bar++) {
    while (next < changes.length && changes[next].step <= step) {
      const { beats = COMMON.beats, unit = COMMON.unit } = changes[next++];
      meter = { beats, unit };
    }
    out.push({ step, bar, ...meter });
    step = Math.min(step + barSteps(meter), changes[next]?.step ?? Infinity);
  }
  return out;
}

/** Un trozo con el mismo compás de punta a punta, en pasos: lo que dura uno y lo que dura un tiempo. */
export interface MeterZone { start: number; end: number; bar: number; beat: number }

/** Las zonas de unos compases hasta `until`: una nueva donde cambian o donde uno se queda corto. */
export function meterZones(bars: readonly Bar[], until: number): MeterZone[] {
  const zones: MeterZone[] = [];
  for (const each of bars) {
    const [bar, beat] = [barSteps(each), beatSteps(each)];
    const last = zones.at(-1);
    if (last?.bar === bar && last.beat === beat && (each.step - last.start) % bar === 0) continue;
    if (last) last.end = each.step;
    zones.push({ start: each.step, end: until, bar, beat });
  }
  return zones;
}

/** Dónde empieza y dónde acaba el compás en que cae ese paso. */
export function barAround(bars: (until: number) => readonly Bar[], step: number): [number, number] {
  const upTo = (to: number) => bars(to + 1e-6).at(-1)!;
  const own = upTo(Math.max(0, step));
  return [own.step, upTo(own.step + barSteps(own)).step];
}

/** Los compases de un patrón que suena desde ese paso de la canción, contados desde su principio. */
export function patternBars(markers: readonly Marker[], from: number, until: number): Bar[] {
  const all = barsUntil(markers, from + until);
  const first = Math.max(0, all.findLastIndex((b) => b.step <= from));
  return all.slice(first).map((b, i) => ({ ...b, step: Math.max(0, b.step - from), bar: i + 1 }));
}

/** Si hay algún cambio de compás. Sin ellos, todo va de 4 en 4. */
export const hasMeter = (markers: readonly Marker[]) => markers.some((m) => m.kind === 'meter');

/** Los de un archivo, en orden, sin dos en el mismo paso y con valores que valen. */
export function readMarkers(raw: unknown): Marker[] {
  if (!Array.isArray(raw)) return [];
  const read = raw.flatMap((x): Marker[] => {
    if (typeof x !== 'object' || x === null) return [];
    const { step, kind, name, beats, unit } = x as Record<string, unknown>;
    if (!(MARKER_KINDS as readonly unknown[]).includes(kind) || typeof step !== 'number' || !Number.isFinite(step)) return [];
    const m: Marker = { step: Math.max(0, Math.min(MAX_STEPS * 64, Math.round(step))), kind: kind as MarkerKind, name: typeof name === 'string' ? name.slice(0, MAX_NAME) : '' };
    if (m.kind === 'meter') {
      m.beats = typeof beats === 'number' && Number.isFinite(beats) ? Math.max(1, Math.min(MAX_BEATS, Math.round(beats))) : COMMON.beats;
      m.unit = (UNITS as readonly unknown[]).includes(unit) ? (unit as number) : COMMON.unit;
    }
    return [m];
  });
  return sortMarkers(read);
}

/** En orden; de dos en el mismo paso y del mismo tipo, el último. */
export function sortMarkers(markers: readonly Marker[]): Marker[] {
  const by = new Map<string, Marker>();
  for (const m of markers) by.set(`${m.kind}${m.step}`, m);
  return [...by.values()].sort((a, b) => a.step - b.step || MARKER_KINDS.indexOf(a.kind) - MARKER_KINDS.indexOf(b.kind));
}
