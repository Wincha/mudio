import { LOOKS } from './dancer-looks.ts';
import { FITS, LOOKS as FILTERS, MOTIONS, readMedia, type MediaRef } from './media.ts';
import { STRIDE, type Sequence } from './step-sequencer.ts';

/**
 * Canales de vídeo: no suenan (su sample es el vacío, como el de un equipo MIDI), y cada nota es una acción del
 * plugin que los pinta. Las notas se compilan como las de cualquier canal, así que la acción de cada paso sale de su
 * secuencia: igual al tocar que al exportar.
 */

/** C5: la nota de la primera acción. */
export const VISUAL_ROOT = 60;

export interface VisualAction {
  /** Se guarda en las notas por su lugar en la lista: solo se añade al final. */
  id: string;
  /** Una escena se queda puesta hasta la siguiente; lo demás dura lo que la nota. */
  scene?: boolean;
}

export interface VisualParam {
  id: string;
  min: number;
  max: number;
  reset: number;
  /** Si es una lista: el valor es su lugar en ella (se guarda así, y solo se añade al final). */
  choices?: readonly string[];
  /** Si es un canal: el valor es su identificador, o cero, ninguno. */
  channel?: boolean;
}

export interface VisualSpec {
  actions: readonly VisualAction[];
  params: readonly VisualParam[];
}

/** Los plugins de vídeo. Se guardan por nombre: solo se añaden. */
export const VISUALS = {
  scope: {
    actions: [
      { id: 'wave', scene: true }, { id: 'bars', scene: true }, { id: 'ring', scene: true },
      { id: 'flash' }, { id: 'title' }, { id: 'fade' }, { id: 'shake' },
      { id: 'mirror', scene: true }, { id: 'stars', scene: true }, { id: 'tunnel', scene: true },
    ],
    params: [
      { id: 'hue', min: 0, max: 1, reset: 0.08 },
      { id: 'trail', min: 0, max: 1, reset: 0.35 },
      { id: 'gain', min: 0, max: 1, reset: 0.5 },
    ],
  },
  /** Rótulos: cada campo de la información del proyecto tiene su nota, y otras lo mueven mientras se ve. */
  text: {
    actions: [
      { id: 'title' }, { id: 'author' }, { id: 'genre' }, { id: 'comments' }, { id: 'url' },
      { id: 'scroll' }, { id: 'bounce' }, { id: 'zoom' }, { id: 'ripple' },
    ],
    params: [
      { id: 'size', min: 0, max: 1, reset: 0.5 },
      { id: 'place', min: 0, max: 1, reset: 0.5 },
      { id: 'hue', min: 0, max: 1, reset: 0.12 },
    ],
  },
  /** El bailarín: tres sitios (escenas, se desliza de uno a otro) y pasos de muchos estilos, que se pueden juntar. */
  dancer: {
    actions: [
      { id: 'center', scene: true }, { id: 'left', scene: true }, { id: 'right', scene: true },
      { id: 'groove' }, { id: 'sway' }, { id: 'clap' }, { id: 'armsUp' }, { id: 'disco' }, { id: 'robot' }, { id: 'twist' },
      { id: 'kick' }, { id: 'jump' }, { id: 'spin' }, { id: 'armWave' }, { id: 'march' }, { id: 'salsa' }, { id: 'shuffle' },
      { id: 'headbang' }, { id: 'bow' },
    ],
    params: [
      { id: 'size', min: 0, max: 1, reset: 0.6 },
      { id: 'hue', min: 0, max: 1, reset: 0.55 },
      { id: 'offset', min: 0, max: 1, reset: 0.5 },
      { id: 'look', min: 0, max: LOOKS.length - 1, reset: 0, choices: LOOKS },
    ],
  },
  /** Una foto o un vídeo. Se ve en sus clips del playlist, o mientras dura su nota. */
  media: {
    actions: [{ id: 'show' }],
    params: [
      { id: 'fit', min: 0, max: FITS.length - 1, reset: 0, choices: FITS },
      { id: 'motion', min: 0, max: MOTIONS.length - 1, reset: 0, choices: MOTIONS },
      { id: 'filter', min: 0, max: FILTERS.length - 1, reset: 0, choices: FILTERS },
      { id: 'fade', min: 0, max: 1, reset: 0 },
      { id: 'opacity', min: 0, max: 1, reset: 1 },
      { id: 'scale', min: 0, max: 1, reset: 0.5 },
      { id: 'offset', min: 0, max: 1, reset: 0.5 },
      { id: 'place', min: 0, max: 1, reset: 0.5 },
      { id: 'brightness', min: 0, max: 1, reset: 0.5 },
      { id: 'contrast', min: 0, max: 1, reset: 0.5 },
      { id: 'saturation', min: 0, max: 1, reset: 0.5 },
      { id: 'blur', min: 0, max: 1, reset: 0 },
    ],
  },
  /** La letra del proyecto, que se va iluminando. Está siempre; sus notas la esconden. */
  karaoke: {
    actions: [{ id: 'hide' }],
    params: [
      { id: 'size', min: 0, max: 1, reset: 0.5 },
      { id: 'place', min: 0, max: 1, reset: 0.75 },
      { id: 'hue', min: 0, max: 1, reset: 0.12 },
      { id: 'melody', min: 0, max: Number.MAX_SAFE_INTEGER, reset: 0, channel: true },
    ],
  },
} satisfies Record<string, VisualSpec>;
export type VisualId = keyof typeof VISUALS;

export interface VisualState {
  id: VisualId;
  params: Record<string, number>;
  /** El archivo, en los de foto o vídeo. */
  media?: MediaRef;
}

export const isVisual = (id: unknown): id is VisualId => typeof id === 'string' && Object.hasOwn(VISUALS, id);

export function createVisual(id: VisualId): VisualState {
  return { id, params: Object.fromEntries(VISUALS[id].params.map((p) => [p.id, p.reset])) };
}

/** La acción de esa nota, si la tiene. */
export function actionAt(id: VisualId, note: number): VisualAction | undefined {
  const i = Math.round(note) - VISUAL_ROOT;
  return i >= 0 ? VISUALS[id].actions[i] : undefined;
}

/** Una acción que está pasando: su número, lo que lleva hecho (de 0 a 1) y su fuerza. */
export interface Playing {
  action: number;
  progress: number;
  velocity: number;
  /** Lo que dura la nota, en pasos. */
  length: number;
}

const mod = (a: number, b: number) => a - Math.floor(a / b) * b;

/** Las acciones de las notas que tapan ese paso del transporte, en el orden de la vuelta. */
export function playingAt({ events, length, offset }: Sequence, step: number): Playing[] {
  const at = mod(step - offset, length);
  const out: Playing[] = [];
  for (let i = 0; i < events.length; i += STRIDE) {
    const start = events[i];
    if (start > at) break;
    const lasts = events[i + 1] || 1;
    if (at < start + lasts) out.push({ action: Math.round(events[i + 2]) - VISUAL_ROOT, progress: (at - start) / lasts, velocity: events[i + 3], length: lasts });
  }
  return out;
}

/** La escena puesta en ese paso: la de la última nota de escena empezada, aunque fuera en la vuelta anterior. */
export const sceneAt = (id: VisualId, sequence: Sequence, step: number): number => sceneOf(id, sequence, step).scene;

/** Un cambio de escena: la de ahora, de cuál venía y cuánto lleva (de 0 a 1, lo que dura su nota). */
export interface SceneChange {
  scene: number;
  from: number;
  blend: number;
}

/** La escena de ese paso y de dónde viene. Sin notas de escena, la primera, quieta. */
export function sceneOf(id: VisualId, { events, length, offset }: Sequence, step: number): SceneChange {
  const actions: readonly VisualAction[] = VISUALS[id].actions;
  const at = mod(step - offset, length);
  const notes: { action: number; start: number; lasts: number }[] = [];
  for (let i = 0; i < events.length; i += STRIDE) {
    const action = Math.round(events[i + 2]) - VISUAL_ROOT;
    if (actions[action]?.scene) notes.push({ action, start: events[i], lasts: events[i + 1] || 1 });
  }
  if (!notes.length) {
    const first = Math.max(0, actions.findIndex((a) => a.scene));
    return { scene: first, from: first, blend: 1 };
  }
  let j = notes.length - 1;
  while (j >= 0 && notes[j].start > at) j--;
  // Antes de la primera sigue la última de la vuelta anterior.
  const now = j >= 0 ? notes[j] : notes[notes.length - 1];
  const elapsed = j >= 0 ? at - now.start : at + length - now.start;
  const before = notes[((j >= 0 ? j : notes.length - 1) - 1 + notes.length) % notes.length];
  return { scene: now.action, from: before.action, blend: Math.min(1, elapsed / now.lasts) };
}

/** Los de un archivo: un plugin que existe y sus ajustes dentro de su recorrido. */
export function readVisual(raw: unknown): VisualState | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { id, params, media } = raw as Record<string, unknown>;
  if (!isVisual(id)) return undefined;
  const given = typeof params === 'object' && params !== null ? params as Record<string, unknown> : {};
  const file = id === 'media' ? readMedia(media) : undefined;
  return {
    id, ...(file && { media: file }),
    params: Object.fromEntries(VISUALS[id].params.map((p) => {
      const v = given[p.id];
      if (typeof v !== 'number' || !Number.isFinite(v)) return [p.id, p.reset];
      const kept = Math.min(p.max, Math.max(p.min, v));
      return [p.id, 'choices' in p || 'channel' in p ? Math.round(kept) : kept];
    })),
  };
}
