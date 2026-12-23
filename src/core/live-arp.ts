import { arpOrder, type Arpeggio } from './note-fx.ts';

/**
 * El arpegio de lo que se toca en vivo: mientras haya teclas pulsadas, va tocando sus notas. La primera suena al pulsar;
 * las demás, al ritmo, y si la canción está sonando, en su rejilla. Las horas, en segundos del contexto de audio.
 */
export interface LiveArpHost {
  /** Los ajustes de ahora: se oyen al cambiarlos. */
  arp(): Arpeggio;
  stepSeconds(): number;
  /** El paso de la canción que suena a esa hora. Parada, nada. */
  stepAt(time: number): number | undefined;
  play(note: number, velocity: number, when: number, seconds: number): void;
}

/** Con cuánto adelanto se mandan las notas: más que lo que tarda la página en volver a mirar. */
const AHEAD = 0.1;

export class LiveArp {
  /** Las teclas pulsadas y su fuerza. */
  private readonly held = new Map<number, number>();
  private index = 0;
  private next = 0;

  constructor(private readonly host: LiveArpHost) {}

  get busy(): boolean { return this.held.size > 0; }

  press(note: number, velocity: number, now: number): void {
    if (this.held.size === 0) [this.index, this.next] = [0, now];
    this.held.set(note, velocity);
    this.tick(now);
  }

  /** Si esa tecla era suya. */
  release(note: number): boolean { return this.held.delete(note); }
  clear(): void { this.held.clear(); }

  /** Manda lo que toca de aquí a un momento. Hay que llamarlo a menudo mientras esté ocupado. */
  tick(now: number): void {
    while (this.held.size > 0 && this.next < now + AHEAD) {
      const arp = this.host.arp();
      if (arp.mode === 'off') return this.clear();
      const step = this.host.stepSeconds();
      const order = arpOrder(arp, [...this.held.keys()]);
      const note = arp.mode === 'random' ? order[Math.floor(Math.random() * order.length)] : order[Math.floor(this.index / arp.repeat) % order.length];
      // Las de otra octava, con la fuerza de la tecla de la que salen.
      const from = [...this.held.keys()].find((n) => (note - n) % 12 === 0)!;
      this.host.play(note, this.held.get(note) ?? this.held.get(from)!, this.next, arp.time * arp.gate * step);
      this.index++;
      this.next = this.after(this.next, arp.time, step);
      // Tras quedarse la página parada, no se recupera lo perdido.
      if (this.next < now) this.next = now;
    }
  }

  private after(time: number, every: number, step: number): number {
    const at = this.host.stepAt(time);
    if (at === undefined) return time + every * step;
    // La primera cae donde se pulse: la segunda ya va en su sitio, sin que queden demasiado juntas.
    const place = (Math.floor(at / every + 0.5) + 1) * every;
    return time + (place - at) * step;
  }
}
