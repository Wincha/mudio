import { STRIDE, type Sequence } from './step-sequencer.ts';

/** Puntuar lo que se canta contra la melodía de un canal. Puro: sin micro ni pantalla. */

/** Una nota que hay que cantar, en pasos de la vuelta. */
export interface MelodyNote { start: number; end: number; note: number }

/** Las notas de un canal, de una en una: de un acorde, la más aguda, y ninguna pisa a la siguiente. */
export function melodyOf({ events }: Pick<Sequence, 'events'>): MelodyNote[] {
  const out: MelodyNote[] = [];
  for (let i = 0; i < events.length; i += STRIDE) {
    const [start, length, note] = [events[i], events[i + 1] || 1, events[i + 2]];
    const last = out.at(-1);
    if (last && last.start === start) {
      if (note > last.note) Object.assign(last, { note, end: start + length });
      continue;
    }
    if (last) last.end = Math.min(last.end, start);
    out.push({ start, end: start + length, note });
  }
  return out;
}

/** Lo que se desvía de esa nota, en semitonos, en la octava que más cerca quede: cada uno canta en la suya. */
export const offBy = (sung: number, note: number) => {
  const d = sung - note;
  return d - 12 * Math.round(d / 12);
};

/** Hasta aquí, en semitonos, está afinado; desde aquí, es otra nota. */
const [FINE, WRONG] = [0.5, 1.5];
/** De 0 a 1. */
export const closeness = (sung: number, note: number) => Math.min(1, Math.max(0, (WRONG - Math.abs(offBy(sung, note))) / (WRONG - FINE)));

/** Lo más que se avanza de una vez, en pasos: más es un salto. */
const JUMP = 4;
/** Puntos de la estela que se guardan. */
const TRAIL = 400;

export class SingingScore {
  /** Lo cantado últimamente, en la octava de la melodía. */
  readonly trail: { step: number; note: number }[] = [];
  private last?: number;
  private asked = 0;
  private got = 0;

  /** De 0 a 100; nada si aún no ha habido que cantar. */
  get percent(): number | undefined {
    return this.asked > 0 ? Math.round((100 * this.got) / this.asked) : undefined;
  }

  /** Lo que se canta en ese paso, como nota con decimales, o nada. */
  update(step: number, sung: number | undefined, notes: readonly MelodyNote[]): void {
    const by = this.last === undefined ? 0 : step - this.last;
    if (by < 0) this.reset();
    this.last = step;
    const now = notes.find((n) => n.start <= step && step < n.end);
    // Entre nota y nota, la estela sigue cerca de la que viene.
    const near = now ?? notes.find((n) => n.start > step) ?? notes.at(-1);
    if (sung !== undefined && near) {
      this.trail.push({ step, note: near.note + offBy(sung, near.note) });
      if (this.trail.length > TRAIL) this.trail.shift();
    }
    if (!now || by <= 0 || by > JUMP) return;
    this.asked += by;
    if (sung !== undefined) this.got += by * closeness(sung, now.note);
  }

  reset(): void {
    this.trail.length = 0;
    this.last = undefined;
    this.asked = this.got = 0;
  }
}
