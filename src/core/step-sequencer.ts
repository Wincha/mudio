/** Una nota ya colocada en la vuelta. Tiempos en pasos. */
export interface NoteEvent {
  start: number;
  /** Cero: un paso del rack. */
  length: number;
  /** Nota MIDI, con decimales. */
  note: number;
  gain: number;
  pan: number;
  /** De 0 a 1, lo probable que es que suene en cada vuelta. Sin ella, siempre. */
  chance?: number;
  /** Lo que canta. En los eventos va su lugar en `Sequence.words`. */
  text?: string;
  /** Desliza hasta ella lo que suena, en vez de sonar. En los eventos, un 1. */
  slide?: boolean;
}

/** Números por nota en `Sequence.events`, en el orden de `NoteEvent`. */
export const STRIDE = 8;

/** Lo que toca un canal, en bucle. */
export interface Sequence {
  /** Notas seguidas, ordenadas por inicio. En un solo bloque, para enviarlas y leerlas sin crear objetos. */
  events: Float64Array;
  /** Pasos que dura la vuelta. */
  length: number;
  /** Paso del transporte en el que empieza una vuelta. */
  offset: number;
  /** Para las notas con probabilidad: con la misma, suenan las mismas en cada vuelta. */
  seed?: number;
  /** Las sílabas de sus notas. La primera, vacía: la de las que no tienen. Sin ninguna, falta. */
  words?: readonly string[];
}

/** `words`: las sílabas que salgan se apuntan ahí, cada una una vez. */
export function pack(events: NoteEvent[], words: string[] = ['']): Float64Array {
  const places = new Map(words.map((w, i) => [w, i]));
  const place = (text: string) => {
    let at = places.get(text);
    if (at === undefined) places.set(text, at = words.push(text) - 1);
    return at;
  };
  // Se llama con decenas de miles de notas en cada cambio: sin listas de paso, y sin ordenar lo que ya va en orden.
  const sorted = events.every((e, i) => i === 0 || events[i - 1].start <= e.start) ? events : [...events].sort((a, b) => a.start - b.start);
  const out = new Float64Array(sorted.length * STRIDE);
  let at = 0;
  for (const e of sorted) {
    out[at++] = e.start;
    out[at++] = e.length;
    out[at++] = e.note;
    out[at++] = e.gain;
    out[at++] = e.pan;
    out[at++] = e.chance ?? 1;
    out[at++] = e.text ? place(e.text) : 0;
    out[at++] = e.slide ? 1 : 0;
  }
  return out;
}

/** De 0 a 1, siempre lo mismo para la misma semilla, vuelta y nota. */
export function roll(seed: number, round: number, start: number, note: number): number {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(round | 0, 0x85ebca6b)
    ^ Math.imul(Math.round(start * 960), 0xc2b2ae35) ^ Math.imul(Math.round(note * 100), 0x27d4eb2f);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Recorre las notas que empiezan en [from, to), en pasos del transporte. Con tramos seguidos, cada
 * nota sale una sola vez, y la que tiene probabilidad, solo en las vueltas que le toca. `visit` recibe su paso
 * y su lugar en `events`. `stride`, los números de cada evento, si no son notas: esos no tienen probabilidad.
 */
export function eventsIn(
  { events, length, offset, seed = 0 }: Sequence, from: number, to: number, visit: (step: number, index: number) => void,
  stride?: number,
): void {
  const notes = stride === undefined;
  stride ??= STRIDE;
  const count = events.length / stride;
  if (count === 0) return;
  for (let base = offset + Math.floor((from - offset) / length) * length; base < to; base += length) {
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (base + events[middle * stride] >= from) high = middle;
      else low = middle + 1;
    }
    for (; low < count; low++) {
      const at = low * stride;
      const step = base + events[at];
      if (step >= to) return;
      if (notes && events[at + 5] < 1
        && roll(seed, Math.round((base - offset) / length), events[at], events[at + 2]) >= events[at + 5]) continue;
      visit(step, at);
    }
  }
}

/** Desde `time`, el compás está en `step` (puede ser fraccionario) y avanza a este ritmo. */
export interface Segment {
  time: number;
  step: number;
  stepSeconds: number;
}
