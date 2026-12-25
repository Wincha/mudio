import type { AudioSystem, OpenInput } from '../engines/audio-system.ts';

/**
 * La entrada de audio (el micro o la entrada de la tarjeta), abierta solo mientras alguna pista del mixer la escucha.
 * Va al mezclador, que la reparte por esas pistas.
 */
export class AudioInput {
  /** El equipo abierto o que se está abriendo ('' el del sistema); sin nada, cerrada. */
  private device: string | undefined;
  private turn = 0;
  private open: OpenInput | undefined;

  constructor(private readonly system: Pick<AudioSystem, 'openInput'>, private readonly failed: (e: unknown) => void) {}

  /** Lo que tarda en llegar lo que entra, en segundos, si se sabe. */
  get latency(): number { return this.open?.latency ?? 0; }

  /** Abre la entrada de ese equipo, o la cierra con `undefined`. Si ya está así, no hace nada. */
  set(device: string | undefined): void {
    if (device === this.device) return;
    this.device = device;
    this.open?.close();
    this.open = undefined;
    const mine = ++this.turn;
    if (device === undefined) return;
    this.system.openInput(device).then((open) => {
      if (mine === this.turn) this.open = open;
      else open.close();
    }, (e) => { if (mine === this.turn) this.failed(e); });
  }
}
