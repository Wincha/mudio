import type { Segment } from './step-sequencer.ts';

// Margen para que el aviso llegue a todos los canales antes de que les toque actuar.
const LEAD = 0.03;
const STEPS_PER_BEAT = 4;

/** Reproducción y tempo, comunes a todos los canales. */
export class Transport {
  segment: Segment | null = null;
  /** Recibe cada tramo nuevo, o `null` al parar. */
  onSegment: (segment: Segment | null) => void = () => {};

  constructor(private readonly clock: { readonly currentTime: number }, private tempo = 130) {}

  get playing(): boolean {
    return this.segment !== null;
  }

  get bpm(): number {
    return this.tempo;
  }

  set bpm(bpm: number) {
    this.tempo = bpm;
    if (!this.segment) return;
    // Arrastrando el tempo llegan varios cambios seguidos: nunca antes que el anterior.
    const time = Math.max(this.clock.currentTime + LEAD, this.segment.time);
    this.start(time, this.positionAt(time));
  }

  /** Arranca en ese paso. Con `delay`, tras esos segundos. */
  play(step = 0, delay = 0): void {
    if (this.playing) this.stop();
    this.start(this.clock.currentTime + LEAD + delay, step);
  }

  stop(): void {
    this.segment = null;
    this.onSegment(null);
  }

  /** Posición en pasos desde que se pulsó play. */
  positionAt(time: number): number {
    const s = this.segment;
    return s ? s.step + (time - s.time) / s.stepSeconds : 0;
  }

  private start(time: number, step: number): void {
    this.segment = { time, step, stepSeconds: 60 / this.tempo / STEPS_PER_BEAT };
    this.onSegment(this.segment);
  }
}
