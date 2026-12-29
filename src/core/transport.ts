import type { Segment } from './step-sequencer.ts';
import { stepSecondsOf, tempoAt, tempoSegments, type TempoLane, type TempoMap } from './tempo.ts';

// Margen para que el aviso llegue a todos los canales antes de que les toque actuar.
const LEAD = 0.03;

const sameLane = (a: TempoLane | undefined, b: TempoLane | undefined) => a === b || (!!a && !!b && a.length === b.length
  && a.offset === b.offset && a.points.length === b.points.length && a.points.every((p, i) => p[0] === b.points[i][0] && p[1] === b.points[i][1]));

/**
 * Reproducción y tempo, comunes a todos los canales. Si el tempo cambia por el camino (`map`), los tramos se mandan
 * por adelantado con `extend`, que hay que llamar a menudo.
 */
export class Transport {
  /** Recibe cada tramo nuevo, o `null` al parar. */
  onSegment: (segment: Segment | null) => void = () => {};
  /** Los tramos mandados, del que suena ahora en adelante. */
  private sent: Segment[] = [];
  /** Hasta aquí, en pasos, ya se ha mirado si cambia el tempo. */
  private scanned = 0;
  private lane: TempoLane | undefined;
  private speed = 1;
  /** Mandando: quien recibe un tramo puede volver a pedir más. */
  private extending = false;

  constructor(private readonly clock: { readonly currentTime: number }, private tempo = 130) {}

  get playing(): boolean {
    return this.sent.length > 0;
  }

  /** El último tramo mandado. */
  get segment(): Segment | null {
    return this.sent[this.sent.length - 1] ?? null;
  }

  /** Los tramos que quedan por sonar, con el de ahora: lo que necesita quien se une a mitad. */
  get segments(): readonly Segment[] {
    this.forget();
    return this.sent;
  }

  /** El tempo de la canción: el que vale donde no hay cambios. */
  get bpm(): number {
    return this.tempo;
  }

  set bpm(bpm: number) {
    if (bpm === this.tempo) return;
    this.tempo = bpm;
    this.replan();
  }

  /** A qué velocidad se toca, para practicar. No cambia el tempo de la canción. */
  get rate(): number { return this.speed; }
  set rate(rate: number) {
    if (rate === this.speed) return;
    this.speed = rate;
    this.replan();
  }
  /** El tempo de la canción a la velocidad a la que se toca. */
  get pace(): number { return this.tempo * this.speed; }

  /** Los cambios de tempo de lo que suena. */
  get map(): TempoLane | undefined {
    return this.lane;
  }

  set map(lane: TempoLane | undefined) {
    const next = lane?.points.length ? lane : undefined;
    if (sameLane(next, this.lane)) return;
    this.lane = next;
    this.replan();
  }

  /** El tempo en ese paso del transporte, a la velocidad a la que se toca. */
  bpmAt(step: number): number {
    return this.lane ? tempoAt(this.full(), step) : this.pace;
  }

  /** Arranca en ese paso. Con `delay`, tras esos segundos. */
  play(step = 0, delay = 0): void {
    if (this.playing) this.stop();
    this.start(this.clock.currentTime + LEAD + delay, step);
  }

  stop(): void {
    this.sent = [];
    this.onSegment(null);
  }

  /** Manda los cambios de tempo de aquí a esos segundos. */
  extend(ahead: number): void {
    const last = this.segment;
    if (!last || !this.lane || this.extending) return;
    const { segments, scanned } = tempoSegments(this.full(), last, this.scanned, { time: this.clock.currentTime + ahead });
    this.scanned = scanned;
    this.extending = true;
    try {
      for (const s of segments) this.send(s);
    } finally {
      this.extending = false;
    }
  }

  /** Posición en pasos desde que se pulsó play. */
  positionAt(time: number): number {
    const s = this.find((x) => x.time <= time);
    return s ? s.step + (time - s.time) / s.stepSeconds : 0;
  }

  /** La hora a la que suena ese paso del transporte, con lo que se ha mandado. */
  timeAt(step: number): number {
    const s = this.find((x) => x.step <= step);
    return s ? s.time + (step - s.step) * s.stepSeconds : 0;
  }

  private full(): TempoMap {
    return { points: [], length: 1, offset: 0, ...this.lane, bpm: this.tempo, rate: this.speed };
  }

  /** El último que cumple, o el primero. */
  private find(ok: (s: Segment) => boolean): Segment | undefined {
    for (let i = this.sent.length - 1; i > 0; i--) if (ok(this.sent[i])) return this.sent[i];
    return this.sent[0];
  }

  /** Lo que ya ha pasado, menos el tramo de ahora. Con margen: lo que se oye va algo por detrás del reloj. */
  private forget(): void {
    const now = this.clock.currentTime - 1;
    let i = 0;
    while (i + 1 < this.sent.length && this.sent[i + 1].time <= now) i++;
    if (i > 0) this.sent.splice(0, i);
  }

  /** El tempo ha cambiado: vale desde ya, pero nunca antes del último tramo mandado. */
  private replan(): void {
    const last = this.segment;
    if (!last) return;
    // Arrastrando el tempo llegan varios cambios seguidos.
    const time = Math.max(this.clock.currentTime + LEAD, last.time);
    this.start(time, this.positionAt(time));
  }

  private start(time: number, step: number): void {
    this.scanned = Math.floor(step) + 1;
    this.send({ time, step, stepSeconds: stepSecondsOf(this.bpmAt(step)) });
  }

  private send(segment: Segment): void {
    this.forget();
    this.sent.push(segment);
    this.onSegment(segment);
  }
}
