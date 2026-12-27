/** Lo que hace falta de un `AudioContext`. `setSinkId`, donde se puede elegir tarjeta. */
export interface Sink {
  readonly currentTime: number;
  readonly state: string;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  setSinkId?(id: string | { type: 'none' }): Promise<void>;
}

export interface KeeperHost {
  /** No hay forma de que suene. Se sigue intentando. */
  lost(): void;
  /** Vuelve a sonar después de haberlo dado por perdido. */
  back(): void;
  /** Suena por la del sistema: la elegida no está. */
  fell(): void;
}

/** Cada cuánto se mira y lo que se espera entre un intento y otro, en ms. */
const [LOOK, PAUSE] = [1000, 3000];
/** Parado esto, ya no es que el equipo vaya cargado. En ms. */
const STILL = 1500;
/** Lo que se da a cada intento para empezar a sonar, y cada cuánto se mira. En ms. */
const [STARTING, STEP] = [1000, 50];
/** Tras un cambio de equipos, las veces que se mira: Windows avisa antes de que se puedan usar. */
const SEEKS = 6;

/**
 * Hace que el sonido vuelva solo. Si la tarjeta se va (unos cascos Bluetooth que se desconectan, un equipo que se duerme), el
 * navegador para el audio y no lo intenta más, aunque vuelva; a veces, además, dice que sigue en marcha. Lo que no engaña es su
 * reloj: si se para, aquí se vuelve a abrir la salida.
 */
export class SoundKeeper {
  private host: KeeperHost | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private clock = -1;
  private moved = 0;
  /** Ha sonado alguna vez: hasta el primer gesto, el navegador no deja. */
  private ran = false;
  private lost = false;
  private next = 0;
  private seeks = 0;
  /** Se ha perdido alguna vez: puede que lo de ahora sea fingido, sin tarjeta detrás. */
  private doubt = false;
  /** Este navegador dice qué salidas hay. */
  private lists = false;
  private work: Promise<boolean> | undefined;

  /** `chosen`, la tarjeta que se quiere ('' la del sistema), y `at`, por la que suena; sin nada, por ninguna. */
  constructor(
    private readonly ctx: Sink, private chosen: string, private at: string | undefined, private readonly outputs: () => Promise<number>,
  ) {}

  start(host: KeeperHost): void {
    this.host = host;
    // Chromium apunta qué tarjetas hay la primera vez que se le pide una: si es cuando no están, después no quiere ni la del sistema.
    if (this.chosen === '') this.ctx.setSinkId?.('').catch(console.warn);
    this.outputs().then((n) => { this.lists = n > 0; }, console.warn);
    this.timer ??= setInterval(() => void this.look(), LOOK);
  }
  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Han cambiado los equipos: puede haber vuelto. */
  changed(): void {
    this.seeks = SEEKS;
    this.next = 0;
  }

  async choose(id: string): Promise<void> {
    await this.ctx.setSinkId!(id);
    this.chosen = this.at = id;
  }

  /** Mira si suena, y si no, lo intenta. `now`, sin esperar al siguiente intento. */
  async look(now = false): Promise<void> {
    if (!this.host || this.work) return;
    const [time, clock] = [performance.now(), this.ctx.currentTime];
    if (this.ctx.state === 'running' && clock !== this.clock) {
      [this.clock, this.moved, this.ran] = [clock, time, true];
      if (this.at !== undefined) return this.seek();
    }
    if (!this.ran || (this.at !== undefined && this.ctx.state === 'running' && time - this.moved < STILL)) return;
    if (time < this.next && !now) return;
    const before = this.at;
    const sounds = await this.once(() => this.revive());
    this.next = performance.now() + PAUSE;
    if (sounds) {
      if (this.chosen && before === this.chosen && this.at === '') this.host.fell();
      else if (this.lost) this.host.back();
      this.lost = false;
    } else if (!this.lost) {
      this.lost = true;
      this.host.lost();
    }
  }

  /** La cierra y la vuelve a abrir. Contesta si suena. */
  async reopen(): Promise<boolean> {
    await this.work;
    return this.once(() => this.renew());
  }

  private once(work: () => Promise<boolean>): Promise<boolean> {
    const mine = work().finally(() => { this.work = undefined; });
    return this.work = mine;
  }

  /**
   * Tras un cambio de equipos. Si no suena por la elegida y ya está, se vuelve a ella. Y si antes se perdió, se abre otra vez, al
   * principio y al final: lo que hay puede ser una salida fingida.
   */
  private async seek(): Promise<void> {
    if (this.seeks === 0) return;
    this.seeks--;
    if (this.at !== this.chosen && await this.once(() => this.place(this.chosen))) return;
    if (this.doubt && (this.seeks === SEEKS - 1 || this.seeks === 0)) await this.once(() => this.renew());
  }

  private async revive(): Promise<boolean> {
    this.doubt = true;
    if (await this.absent()) return false;
    if (this.ctx.state !== 'running') {
      this.resume();
      if (await this.runs()) return true;
    }
    return this.renew();
  }

  private async renew(): Promise<boolean> {
    if (this.ctx.setSinkId) {
      if (await this.absent()) return false;
      // La misma otra vez no haría nada: hay que pasar por ninguna.
      await this.detach();
      if (!await this.place(this.chosen) && this.chosen) await this.place('');
      this.resume();
      if (await this.runs()) return true;
    }
    await this.ctx.suspend().catch(console.warn);
    this.resume();
    return this.runs();
  }

  /** No hay ninguna tarjeta. Callado, el tiempo sigue pasando, y al volver se oye por donde vaya. */
  private async absent(): Promise<boolean> {
    if (!this.lists || !this.ctx.setSinkId || await this.outputs().catch(() => 1) > 0) return false;
    if (this.at !== undefined) await this.detach();
    this.resume();
    return true;
  }

  private async detach(): Promise<void> {
    await this.ctx.setSinkId!({ type: 'none' }).then(() => { this.at = undefined; }, console.warn);
  }

  private async place(id: string): Promise<boolean> {
    try {
      await this.ctx.setSinkId!(id);
      this.at = id;
      return true;
    } catch {
      return false;
    }
  }

  /** Sin esperar: mientras no haya tarjeta, puede no acabar nunca. */
  private resume(): void {
    this.ctx.resume().catch(console.warn);
  }

  private async runs(): Promise<boolean> {
    const from = this.ctx.currentTime;
    for (let waited = 0; waited < STARTING; waited += STEP) {
      await new Promise((done) => { setTimeout(done, STEP); });
      if (this.at !== undefined && this.ctx.state === 'running' && this.ctx.currentTime > from) {
        [this.clock, this.moved, this.ran] = [this.ctx.currentTime, performance.now(), true];
        return true;
      }
    }
    return false;
  }
}
