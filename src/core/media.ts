import { CLIP_STRIDE, type ClipSequence } from './audio-clip.ts';
import { STRIDE, type Sequence } from './step-sequencer.ts';
import { STEP_NOTE } from './notes.ts';

/** Fotos y vídeos: qué se ve en cada momento y cómo se coloca. Puro: los archivos los abre `ui/media.ts`. */

/** El archivo de un canal de foto o vídeo. */
export interface MediaRef {
  /** Su clave en la biblioteca. */
  id: string;
  kind: 'image' | 'video';
  /** Lo que dura. Una foto, lo que ocupa recién puesta. */
  seconds: number;
  width: number;
  height: number;
}

/** Lo que ocupa una foto recién puesta, en segundos. */
export const STILL_SECONDS = 4;
const EXTENSIONS = { image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'], video: ['.mp4', '.webm', '.mov', '.m4v'] } as const;
export const MEDIA_EXTENSIONS = [...EXTENSIONS.image, ...EXTENSIONS.video];
/** Si ese archivo es una foto o un vídeo, por su nombre. */
export const mediaKind = (name: string): MediaRef['kind'] | undefined =>
  (['image', 'video'] as const).find((kind) => EXTENSIONS[kind].some((x) => name.toLowerCase().endsWith(x)));

export function readMedia(raw: unknown): MediaRef | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { id, kind, seconds, width, height } = raw as Record<string, unknown>;
  const size = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= 1e5;
  if (typeof id !== 'string' || !id || (kind !== 'image' && kind !== 'video') || !size(seconds) || !size(width) || !size(height)) return undefined;
  return { id, kind, seconds, width, height };
}

/** El momento del archivo que se ve, y los segundos que el clip lleva puesto y los que le quedan. */
export interface MediaMoment { time: number; done: number; left: number }

export interface MediaLayer {
  clips: Pick<ClipSequence, 'events' | 'length' | 'offset'>;
  /** Sus notas: mientras dura una, también se ve. */
  notes: Sequence;
  /** Segundos que dura el archivo. */
  total: number;
  /** Segundos desde el principio de la vuelta hasta ese paso de ella. */
  seconds(step: number): number;
  /** El paso del transporte. */
  step: number;
}

const lap = (step: number, { offset, length }: { offset: number; length: number }) => step - offset - Math.floor((step - offset) / length) * length;

/** Lo que se ve en ese paso: el clip que empezó más tarde de los que lo tapan o, sin ninguno, la nota. */
export function mediaAt({ clips, notes, total, seconds, step }: MediaLayer): MediaMoment | undefined {
  const at = lap(step, clips);
  const now = seconds(at);
  for (let i = clips.events.length - CLIP_STRIDE; i >= 0; i -= CLIP_STRIDE) {
    const [start, skip, lasts] = clips.events.subarray(i, i + CLIP_STRIDE);
    if (start > at) continue;
    // Aquí se calló: lo de antes ya no está.
    if (skip < 0) break;
    const done = now - seconds(start);
    const left = (lasts === Infinity ? total - skip : lasts) - done;
    if (left > 1e-6) return { time: skip + done, done, left };
  }
  const inNotes = lap(step, notes);
  for (let i = notes.events.length - STRIDE; i >= 0; i -= STRIDE) {
    const [start, length, note] = notes.events.subarray(i, i + STRIDE);
    if (Math.round(note) !== STEP_NOTE || start > inNotes || inNotes >= start + (length || 1)) continue;
    const done = seconds(inNotes) - seconds(start);
    return { time: done, done, left: seconds(start + (length || 1)) - seconds(inNotes) };
  }
  return undefined;
}

/** Lo opaco que está por sus fundidos, de 0 a 1. En uno corto se reparten lo que dura. */
export function fadeOf({ done, left }: MediaMoment, fade: number): number {
  const each = Math.min(fade, (done + left) / 2);
  return each > 0 ? Math.min(1, done / each, left / each) : 1;
}

export const FITS = ['contain', 'cover'] as const;
export const MOTIONS = ['still', 'in', 'out', 'left', 'right', 'up', 'down'] as const;
export const LOOKS = ['normal', 'mono', 'sepia', 'negative'] as const;

/** Dónde queda una imagen en otra: entera, o llenándola. */
export function placeMedia(width: number, height: number, w: number, h: number, fit: (typeof FITS)[number]) {
  const scale = Math[fit === 'cover' ? 'max' : 'min'](w / width, h / height);
  const size = { width: width * scale, height: height * scale };
  return { x: (w - size.width) / 2, y: (h - size.height) / 2, ...size };
}

/** Lo que se acerca o se desplaza de punta a punta del clip. */
const TRAVEL = 0.15;
/** El movimiento a esa altura del clip (de 0 a 1): cuánto se amplía y cuánto se desplaza, en partes de su tamaño. */
export function motionOf(motion: (typeof MOTIONS)[number], at: number): { scale: number; x: number; y: number } {
  if (motion === 'still') return { scale: 1, x: 0, y: 0 };
  if (motion === 'in' || motion === 'out') return { scale: 1 + TRAVEL * (motion === 'in' ? at : 1 - at), x: 0, y: 0 };
  const by = (motion === 'left' || motion === 'up' ? 0.5 - at : at - 0.5) * TRAVEL;
  const side = motion === 'left' || motion === 'right';
  return { scale: 1 + TRAVEL, x: side ? by : 0, y: side ? 0 : by };
}
