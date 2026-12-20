/** Una nota ya colocada en la vuelta. Tiempos en pasos. */
export interface NoteEvent {
  start: number;
  /** Cero: un paso del rack. */
  length: number;
  /** Nota MIDI, con decimales. */
  note: number;
  gain: number;
  pan: number;
}

/** Números por nota en `Sequence.events`, en el orden de `NoteEvent`. */
export const STRIDE = 5;

/** Lo que toca un canal, en bucle. */
export interface Sequence {
  /** Notas seguidas, ordenadas por inicio. En un solo bloque, para enviarlas y leerlas sin crear objetos. */
  events: Float64Array;
  /** Pasos que dura la vuelta. */
  length: number;
  /** Paso del transporte en el que empieza una vuelta. */
  offset: number;
}

export function pack(events: NoteEvent[]): Float64Array {
  return Float64Array.from([...events].sort((a, b) => a.start - b.start)
    .flatMap((e) => [e.start, e.length, e.note, e.gain, e.pan]));
}

/**
 * Recorre las notas que empiezan en [from, to), en pasos del transporte. Con tramos seguidos, cada
 * nota sale una sola vez. `visit` recibe su paso y su lugar en `events`.
 */
export function eventsIn(
  { events, length, offset }: Sequence, from: number, to: number, visit: (step: number, index: number) => void,
): void {
  const count = events.length / STRIDE;
  if (count === 0) return;
  for (let base = offset + Math.floor((from - offset) / length) * length; base < to; base += length) {
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (base + events[middle * STRIDE] >= from) high = middle;
      else low = middle + 1;
    }
    for (; low < count; low++) {
      const step = base + events[low * STRIDE];
      if (step >= to) return;
      visit(step, low * STRIDE);
    }
  }
}

/** Desde `time`, el compás está en `step` (puede ser fraccionario) y avanza a este ritmo. */
export interface Segment {
  time: number;
  step: number;
  stepSeconds: number;
}

// Un paso que llega más tarde que esto se salta: tocarlo fuera de sitio suena peor.
const LATE_SECONDS = 0.02;

/** `events` e `index`: la nota, como en `Sequence`. */
export type Hit = (frame: number, stepSeconds: number, events: Float64Array, index: number) => void;

/**
 * Secuenciador del hilo de audio. Las notas y el tempo llegan por mensajes; los disparos no
 * dependen de la página. Cada nota se calcula desde el inicio del tramo, sin acumular error.
 */
export class StepSequencer {
  sequence: Sequence = { events: new Float64Array(), length: 16, offset: 0 };
  private segments: Segment[] = [];
  /** Hasta aquí, en pasos, ya se ha tocado todo. */
  private done = 0;
  private frame = 0;
  private hit: Hit = () => {};
  private readonly fire = (step: number, index: number) => {
    const s = this.segments[0];
    const at = Math.round((s.time + (step - s.step) * s.stepSeconds) * this.sampleRate);
    this.hit(Math.max(at, this.frame), s.stepSeconds, this.sequence.events, index);
  };

  /** `late`: segundos a partir de los que algo que llega tarde se salta. */
  constructor(private readonly sampleRate: number, private readonly late = LATE_SECONDS) {}

  get playing(): boolean { return this.segments.length > 0; }
  /** Paso del transporte hasta el que se ha tocado. */
  get position(): number { return this.done; }

  addSegment(segment: Segment): void {
    if (this.segments.length === 0) this.done = segment.step;
    this.segments.push(segment);
  }

  stop(): void {
    this.segments = [];
  }

  /** Llama a `hit` con cada nota que empieza en el bloque. */
  process(frame: number, frames: number, hit: Hit): void {
    this.frame = frame;
    this.hit = hit;
    const end = frame + frames;
    while (this.segments.length > 0) {
      const upcoming = this.segments[1];
      const limit = upcoming ? Math.min(end, Math.round(upcoming.time * this.sampleRate)) : end;
      const to = this.stepAt(limit);
      const from = Math.max(this.done, this.stepAt(frame - this.late * this.sampleRate));
      if (to > from) {
        eventsIn(this.sequence, from, to, this.fire);
        this.done = to;
      }
      if (limit === end) return;
      this.segments.shift();
    }
  }

  /** Primer paso cuyo frame, ya redondeado, no es anterior a este. */
  private stepAt(frame: number): number {
    const s = this.segments[0];
    return s.step + ((frame - 0.5) / this.sampleRate - s.time) / s.stepSeconds;
  }
}
