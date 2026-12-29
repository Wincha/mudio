import { DEFAULT_VELOCITY, type PatternNote } from './notes.ts';

export interface TakeOptions<C> {
  /** Paso del transporte en el que se empieza. */
  from: number;
  /** Rejilla a la que se ajusta el principio de las notas, en pasos. Con 0, tal como se tocan. */
  snap: number;
  /** Lugar en la vuelta de un paso del transporte. */
  index(step: number): number;
  /** Pasos que dura la vuelta. */
  length(): number;
  /** Apunta la nota en ese canal. Su inicio, dentro de la vuelta. */
  add(channel: C, note: PatternNote): void;
}

/** Lo más corto que puede durar una nota: con cero sería un paso del rack. */
const SHORTEST = 1 / 24;
/** Lo que se puede adelantar la primera nota, en pasos. */
const EARLY = 1;

/** Apunta las notas que se tocan mientras suena. Los tiempos van en pasos del transporte. */
export class NoteRecorder<C> {
  private readonly held = new Map<C, Map<number, { at: number; velocity: number }>>();
  private waiting: { channel: C; at: number; note: PatternNote }[] = [];

  constructor(private readonly o: TakeOptions<C>) {}

  /** Sin fuerza, la de fábrica. */
  on(channel: C, note: number, velocity = DEFAULT_VELOCITY, step: number): void {
    this.off(channel, note, step);
    // En la cuenta atrás se puede tantear; solo cuenta lo que ya iba para el principio.
    if (step < this.o.from - EARLY) return;
    let notes = this.held.get(channel);
    if (!notes) this.held.set(channel, notes = new Map());
    notes.set(note, { at: Math.max(step, this.o.from), velocity: Math.min(1, velocity) });
  }

  off(channel: C, note: number, step: number): void {
    const notes = this.held.get(channel);
    const pressed = notes?.get(note);
    if (!pressed) return;
    notes!.delete(note);
    this.put(channel, note, pressed.at, pressed.velocity, Math.max(step - pressed.at, SHORTEST));
  }

  /** Un golpe, que no se suelta: un paso del rack. */
  hit(channel: C, note: number, velocity: number, step: number): void {
    if (step < this.o.from - EARLY) return;
    this.put(channel, note, Math.max(step, this.o.from), Math.min(1, velocity), 0);
  }

  private put(channel: C, note: number, at: number, velocity: number, held: number): void {
    const { snap } = this.o;
    const index = this.o.index(at);
    const length = this.o.length();
    let start = snap > 0 ? Math.round(index / snap) * snap : index;
    // El sitio en el que sonará, que con el ajuste puede estar todavía por llegar.
    const place = at + start - index;
    if (start >= length) start -= length;
    const lasts = held > 0 ? Math.max(SHORTEST, Math.min(held, length - start)) : 0;
    this.waiting.push({ channel, at: place, note: { start, length: lasts, note, fine: 0, velocity, pan: 0 } });
  }

  /** Apunta lo que ya ha quedado atrás. Antes, volvería a sonar en esta misma vuelta. */
  tick(step: number): void {
    const ready = this.waiting.filter((w) => w.at < step);
    if (ready.length === 0) return;
    this.waiting = this.waiting.filter((w) => w.at >= step);
    for (const { channel, note } of ready) this.o.add(channel, note);
  }

  /** Cierra lo que siga pulsado y lo apunta todo. */
  finish(step: number): void {
    for (const [channel, notes] of this.held) for (const note of [...notes.keys()]) this.off(channel, note, step);
    this.tick(Infinity);
  }
}
