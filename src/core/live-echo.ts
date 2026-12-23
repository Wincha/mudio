import type { Echo } from './note-fx.ts';

/**
 * El eco de lo que se toca en vivo: cada nota se repite como en los patrones, a su tiempo, más floja y en otro tono. Las
 * horas, en segundos del contexto de audio.
 */
export interface LiveEchoHost {
  /** Los ajustes de ahora: se oyen al cambiarlos. */
  echo(): Echo;
  stepSeconds(): number;
  play(note: number, velocity: number, when: number, seconds: number): void;
}

interface Played { note: number; velocity: number; at: number; seconds?: number; done: number }
/** Con cuánto adelanto se mandan. */
const AHEAD = 0.1;

export class LiveEcho {
  private notes: Played[] = [];

  constructor(private readonly host: LiveEchoHost) {}

  get busy(): boolean { return this.notes.length > 0; }

  /** Se ha tocado eso. Sin `seconds`, sigue pulsada. */
  press(note: number, velocity: number, at: number, seconds?: number): void { this.notes.push({ note, velocity, at, seconds, done: 0 }); }

  release(note: number, now: number): void {
    for (const n of this.notes) if (n.note === note) n.seconds ??= Math.max(0.02, now - n.at);
  }
  clear(): void { this.notes = []; }

  /** Manda los que tocan de aquí a un momento. Hay que llamarlo a menudo mientras esté ocupado. */
  tick(now: number): void {
    const echo = this.host.echo();
    const gap = echo.time * this.host.stepSeconds();
    this.notes = this.notes.filter((n) => {
      while (n.done < echo.count) {
        const when = n.at + (n.done + 1) * gap;
        if (when >= now + AHEAD) return true;
        n.done++;
        const note = Math.round(n.note + n.done * echo.pitch);
        // Si la tecla sigue pulsada no se sabe lo que va a durar: hasta el siguiente. Lo que se perdió con la página parada, no.
        if (when >= now - AHEAD && note >= 0 && note <= 127) this.host.play(note, n.velocity * echo.feed ** n.done, when, n.seconds ?? gap);
      }
      return false;
    });
  }
}
