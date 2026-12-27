import type { AudioSystem, OpenInput } from '../engines/audio-system.ts';

/** Lo que se espera para volver a buscar una entrada que se ha ido, en ms. */
const RETRY = 2000;

/**
 * La entrada de audio (el micro o la entrada de la tarjeta), abierta solo mientras alguna pista del mixer la escucha.
 * Va al mezclador, que la reparte por esas pistas.
 */
export class AudioInput {
  /** El equipo abierto o que se está abriendo ('' el del sistema); sin nada, cerrada. */
  private device: string | undefined;
  private turn = 0;
  private open: OpenInput | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly system: Pick<AudioSystem, 'openInput'>, private readonly failed: (e: unknown) => void) {}

  /** Lo que tarda en llegar lo que entra, en segundos, si se sabe. */
  get latency(): number { return this.open?.latency ?? 0; }

  /** Abre la entrada de ese equipo, o la cierra con `undefined`. Si ya está así, no hace nada. */
  set(device: string | undefined): void {
    if (device === this.device) return;
    this.device = device;
    this.connect();
  }

  private connect(back = false): void {
    clearTimeout(this.retry);
    this.open?.close();
    this.open = undefined;
    const mine = ++this.turn;
    if (this.device === undefined) return;
    // Desenchufada, se espera a que vuelva o a que se elija otra.
    const again = () => {
      if (mine === this.turn) this.retry = setTimeout(() => this.connect(true), RETRY);
    };
    this.system.openInput(this.device, again).then((open) => {
      if (mine === this.turn) this.open = open;
      else open.close();
    }, (e) => {
      if (back) again();
      else if (mine === this.turn) this.failed(e);
    });
  }
}
