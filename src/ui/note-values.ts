import { DEFAULT_VELOCITY, STEP_NOTE, stepOf, type PatternNote } from '../core/notes.ts';
import { t, type Key } from '../i18n/index.ts';
import { formatPan } from './channel-controls.ts';
import { noteName } from '../core/note-name.ts';

/** Algo que se puede ajustar en cada nota. */
export interface NoteValue {
  label: Key;
  min: number;
  max: number;
  /** Valor de fábrica. */
  reset: number;
  /** Desde dónde crece la barra. */
  origin: number;
  get(n: PatternNote): number;
  set(n: PatternNote, value: number): void;
  format(value: number): string;
}

export const VALUES: NoteValue[] = [
  {
    label: 'note', min: STEP_NOTE - 24, max: STEP_NOTE + 24, reset: STEP_NOTE, origin: STEP_NOTE,
    get: (n) => n.note, set: (n, v) => { n.note = v; }, format: noteName,
  },
  {
    label: 'velocity', min: 0, max: 100, reset: DEFAULT_VELOCITY * 100, origin: 0,
    get: (n) => Math.round(n.velocity * 100), set: (n, v) => { n.velocity = v / 100; }, format: (v) => `${v} %`,
  },
  {
    label: 'fine', min: -100, max: 100, reset: 0, origin: 0,
    get: (n) => n.fine, set: (n, v) => { n.fine = v; }, format: (n) => t('unit.cents', { n }),
  },
  {
    label: 'pan', min: -100, max: 100, reset: 0, origin: 0,
    get: (n) => Math.round(n.pan * 100), set: (n, v) => { n.pan = v / 100; },
    format: formatPan,
  },
  {
    label: 'shift', min: 0, max: 99, reset: 0, origin: 0,
    get: (n) => Math.round((n.start - stepOf(n)) * 100), set: (n, v) => { n.start = stepOf(n) + v / 100; },
    format: (n) => t('unit.ofStep', { n }),
  },
  {
    label: 'chance', min: 0, max: 100, reset: 100, origin: 0,
    get: (n) => Math.round((n.chance ?? 1) * 100),
    set: (n, v) => {
      if (v >= 100) delete n.chance;
      else n.chance = Math.max(0, v) / 100;
    },
    format: (v) => `${v} %`,
  },
];
export const VELOCITY = VALUES[1];

/** Valor que corresponde a una altura, de 0 (abajo) a 1. */
export const valueAt = (v: NoteValue, height: number) =>
  Math.round(v.min + Math.min(1, Math.max(0, height)) * (v.max - v.min));

/** Coloca la barra de un valor con `bottom` y `height`, en tanto por ciento. */
export function paintBar(el: HTMLElement, v: NoteValue, value: number): void {
  const at = (x: number) => ((Math.min(v.max, Math.max(v.min, x)) - v.min) / (v.max - v.min)) * 100;
  const [a, b] = [at(v.origin), at(value)];
  el.style.bottom = `${Math.min(a, b)}%`;
  // En el origen queda una línea, para que se vea que hay algo.
  el.style.height = `max(2px, ${Math.abs(a - b)}%)`;
}
