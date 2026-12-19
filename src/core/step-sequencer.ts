/** Pasos de un compás, que son también los que se ven a la vez. */
export const STEPS = 16;
export const MAX_STEPS = 512;

/** Lo que dura el patrón: compases enteros hasta el último paso encendido de cualquier canal. */
export function patternLength(channels: Iterable<readonly boolean[]>): number {
  let last = 0;
  for (const steps of channels) last = Math.max(last, steps.lastIndexOf(true));
  return (Math.floor(last / STEPS) + 1) * STEPS;
}

/** Desde `time`, el compás está en `step` (puede ser fraccionario) y avanza a este ritmo. */
export interface Segment {
  time: number;
  step: number;
  stepSeconds: number;
}

// Un paso que llega más tarde que esto se salta: tocarlo fuera de sitio suena peor.
const LATE_SECONDS = 0.02;

/**
 * Secuenciador de pasos del hilo de audio. El patrón y el tempo llegan por mensajes; los
 * disparos no dependen de la página. Cada paso se calcula desde el inicio del tramo, sin acumular error.
 */
export class StepSequencer {
  /** Un elemento por paso: su longitud es la del patrón. */
  steps: readonly boolean[] = [];
  private segments: Segment[] = [];
  private next = 0;

  constructor(private readonly sampleRate: number) {}

  addSegment(segment: Segment): void {
    if (this.segments.length === 0) this.next = Math.ceil(segment.step);
    this.segments.push(segment);
  }

  stop(): void {
    this.segments = [];
  }

  /** Llama a `hit` con el frame y la duración de cada paso encendido que cae en el bloque. */
  process(frame: number, frames: number, hit: (frame: number, stepSeconds: number) => void): void {
    const end = frame + frames;
    while (this.segments.length > 0) {
      const upcoming = this.segments[1];
      const limit = upcoming ? Math.min(end, Math.round(upcoming.time * this.sampleRate)) : end;
      for (let at = this.frameOf(this.next); at < limit; at = this.frameOf(this.next)) {
        const late = frame - at > LATE_SECONDS * this.sampleRate;
        if (!late && this.steps[this.next % this.steps.length]) hit(Math.max(at, frame), this.segments[0].stepSeconds);
        this.next++;
      }
      if (limit === end) return;
      this.segments.shift();
    }
  }

  private frameOf(step: number): number {
    const s = this.segments[0];
    return Math.round((s.time + (step - s.step) * s.stepSeconds) * this.sampleRate);
  }
}
