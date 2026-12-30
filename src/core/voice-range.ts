import type { ProjectState } from './project-state.ts';
import { isDrums, movable, VOICES } from './transpose.ts';

/** Lo que alcanza una voz y a qué tono le va bien una canción. Puro. */

/** La nota más grave y la más aguda que se cantan con comodidad. */
export interface VoiceRange { low: number; high: number }
export const [VOICE_MIN, VOICE_MAX] = [36, 88];
/** La de quien aún no lo ha dicho: entre una mujer y un hombre. */
export const TYPICAL: VoiceRange = { low: 53, high: 69 };

export function readVoice(raw: unknown): VoiceRange | undefined {
  const { low, high } = (raw ?? {}) as Partial<VoiceRange>;
  const fine = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= VOICE_MIN && (x as number) <= VOICE_MAX;
  return fine(low) && fine(high) && low < high ? { low, high } : undefined;
}

export interface Sung { note: number; length: number }

/** Lo que canta un canal en la canción: de cada acorde, la nota de arriba. Con el playlist vacío, en todos los patrones. */
export function songMelody({ patterns, clips }: Pick<ProjectState, 'patterns' | 'clips'>, channel: number): Sung[] {
  const placed = new Set(clips.map((c) => c.pattern));
  const heard = patterns.filter((p) => (p.notes[channel]?.length ?? 0) > 0);
  const used = heard.some((p) => placed.has(p.id)) ? heard.filter((p) => placed.has(p.id)) : heard;
  return used.flatMap((p) => {
    const top = new Map<number, Sung>();
    for (const [start, length, note] of p.notes[channel]) if (note > (top.get(start)?.note ?? -1)) top.set(start, { note, length: length || 1 });
    return [...top.values()];
  });
}

const LEADS = /lead|melod|solo\b|solista/i;
/** Los canales que tienen algo que cantar. */
export const singable = (state: ProjectState) => movable(state).filter((c) => !isDrums(c) && c.params.slices.length === 0 && state.patterns.some((p) => (p.notes[c.id]?.length ?? 0) > 0));

/** El que lleva la melodía: el del karaoke, el que se llama así o, si no, el más agudo. */
export function guessMelody(state: ProjectState): number | undefined {
  const all = singable(state);
  const karaoke = state.channels.find((c) => c.visual?.id === 'karaoke' && c.visual.params.melody)?.visual!.params.melody;
  const height = (id: number) => {
    const notes = songMelody(state, id);
    return notes.reduce((n, x) => n + x.note, 0) / notes.length;
  };
  return (all.find((c) => c.id === karaoke) ?? all.find((c) => c.synth?.id === 'voice' || VOICES.test(c.name)) ?? all.find((c) => LEADS.test(c.name))
    ?? all.map((c) => ({ id: c.id, height: height(c.id) })).sort((a, b) => b.height - a.height)[0])?.id;
}

export interface Fit {
  /** Los semitonos que hay que moverla. */
  by: number;
  /** Las octavas que hay de lo escrito a lo que se canta: una voz grave canta más abajo lo de una aguda. */
  octave: number;
  /** La parte del tiempo que queda fuera, de 0 a 1. */
  outside: number;
}

/** El tono al que mejor le va: se sale lo menos posible, con el menor cambio. */
export function fitVoice(notes: readonly Sung[], { low, high }: VoiceRange): Fit | undefined {
  if (notes.length === 0) return undefined;
  const total = notes.reduce((n, x) => n + x.length, 0);
  let best: { fit: Fit; cost: number } | undefined;
  // Del cambio más pequeño al más grande: a igualdad, se queda el primero. Con media octava basta: más allá se llega antes por la otra.
  for (const by of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6]) {
    for (const octave of [0, -1, 1, -2, 2]) {
      let [cost, out] = [0, 0];
      for (const { note, length } of notes) {
        const sung = note + by + 12 * octave;
        const off = Math.max(low - sung, sung - high, 0);
        cost += off * length;
        if (off > 0) out += length;
      }
      if (!best || cost < best.cost) best = { fit: { by, octave, outside: out / total }, cost };
    }
  }
  return best!.fit;
}

/** Lo que hay que mantener una nota para que cuente, en segundos, y lo que puede moverse, en semitonos. */
const [HELD, WOBBLE] = [0.4, 0.8];

/** Lo más grave y lo más agudo que se ha cantado de verdad. */
export class RangeFinder {
  range?: VoiceRange;
  private note = NaN;
  private since = 0;

  /** Lo que se oye en cada momento, en Hz, o nada. */
  hear(hz: number | undefined, time: number): void {
    const now = hz === undefined ? NaN : 69 + 12 * Math.log2(hz / 440);
    if (!(Math.abs(now - this.note) <= WOBBLE)) {
      this.note = now;
      this.since = time;
      return;
    }
    if (time - this.since < HELD) return;
    const note = Math.round(this.note);
    if (note < VOICE_MIN || note > VOICE_MAX) return;
    this.range = { low: Math.min(this.range?.low ?? note, note), high: Math.max(this.range?.high ?? note, note) };
  }
}
