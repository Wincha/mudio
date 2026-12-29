import { MAX_STEPS, STEPS, type PatternNote } from './notes.ts';

/** Lo que se toca sin grabar, para poder recuperarlo. Las horas van en milisegundos. */

/** Por dónde va el transporte al tocar: su paso, y el lugar que tiene en la vuelta. */
export interface Place { step: number; index: number }

interface Played<C> { channel: C; note: number; velocity: number; at: number; end?: number; place?: Place; hit?: boolean }

/** Una frase seguida. */
export interface PlayedTake<C> {
  count: number;
  /** Segundos desde que acabó. */
  ago: number;
  /** El compás de la vuelta en el que empezó, en pasos. */
  lap: number;
  /**
   * Las notas de cada canal, en pasos. Si sonaba el transporte, contadas desde el compás en que se empezó y ajustadas a
   * esa rejilla; parado no hay ninguna que seguir, y la primera nota va al principio. De lo que no quepa en un patrón, el final.
   */
  notes(stepMs: number, snap: number): Map<C, PatternNote[]>;
}

/** El silencio que separa una toma de otra. */
const SILENCE = 4000;
const TAKES = 5;
/** Para que un secuenciador enchufado toda la tarde no lo llene. */
const MOST = 4000;
/** Lo más corto que puede durar una nota: con cero sería un paso del rack. */
const SHORTEST = 1 / 24;

/** Quita del principio los compases que no caben en un patrón. */
function lastSteps<C>(notes: Map<C, PatternNote[]>): Map<C, PatternNote[]> {
  const over = Math.max(...[...notes.values()].flat().map((n) => n.start)) - MAX_STEPS;
  const drop = over >= 0 ? (Math.floor(over / STEPS) + 1) * STEPS : 0;
  const kept = [...notes].map(([channel, all]) => [channel, all.filter((n) => n.start >= drop)
    .map((n) => ({ ...n, start: n.start - drop, length: Math.min(n.length, MAX_STEPS - n.start + drop) }))] as const);
  return new Map(kept.filter(([, all]) => all.length > 0));
}

export class ScoreLog<C> {
  /** La última, al final. */
  private all: Played<C>[][] = [];

  on(channel: C, note: number, velocity: number, at: number, place?: Place): void {
    this.off(channel, note, at);
    let take = this.all.at(-1);
    if (!take || this.splits(take, at, place)) {
      this.all.push(take = []);
      if (this.all.length > TAKES) this.all.shift();
    }
    take.push({ channel, note, velocity: Math.min(1, velocity), at, place });
    if (take.length > MOST) take.shift();
  }

  /** Un golpe, que no se suelta: un paso del rack. */
  hit(channel: C, note: number, velocity: number, at: number, place?: Place): void {
    this.on(channel, note, velocity, at, place);
    Object.assign(this.all.at(-1)!.at(-1)!, { end: at, hit: true });
  }

  off(channel: C, note: number, at: number): void {
    // Puede venir de antes de que el transporte arrancara: de una toma anterior.
    for (const take of this.all) for (const n of take) if (n.end === undefined && n.note === note && n.channel === channel) n.end = at;
  }

  /** De la última a la primera. Con `alive`, solo las notas de esos canales. */
  takes(now: number, alive: (channel: C) => boolean = () => true): PlayedTake<C>[] {
    return this.all.map((take) => take.filter((n) => alive(n.channel))).filter((take) => take.length > 0).reverse().map((take) => {
      const [first] = take;
      const inBar = (first.place?.index ?? 0) % STEPS;
      return {
        count: take.length,
        ago: Math.max(0, now - Math.max(...take.map((n) => n.end ?? now))) / 1000,
        lap: (first.place?.index ?? 0) - inBar,
        notes(stepMs, snap) {
          const out = new Map<C, PatternNote[]>();
          for (const { channel, note, velocity, at, end = Math.max(now, at), place, hit } of take) {
            let start = (at - first.at) / stepMs;
            if (place) {
              start = place.step - first.place!.step + inBar;
              if (snap > 0) start = Math.round(start / snap) * snap;
            }
            if (!out.has(channel)) out.set(channel, []);
            out.get(channel)!.push({ start: Math.max(0, start), length: hit ? 0 : Math.max(SHORTEST, (end - at) / stepMs), note, fine: 0, velocity, pan: 0 });
          }
          return lastSteps(out);
        },
      };
    });
  }

  /** Si esa nota ya es de otra toma: tras un silencio, o si el transporte ha parado, arrancado o vuelto atrás. */
  private splits(take: readonly Played<C>[], at: number, place?: Place): boolean {
    const last = take[take.length - 1];
    if ((last.place === undefined) !== (place === undefined) || (place && last.place && place.step <= last.place.step && at - last.at > 100)) return true;
    return take.every((n) => n.end !== undefined && at - n.end > SILENCE);
  }
}
