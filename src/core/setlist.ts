import { revive } from './shell-files.ts';
import { connect, done } from './storage.ts';

/** Las canciones de un concierto, en orden. */

export interface SetSong {
  name: string;
  /** Su archivo, si el navegador lo da: suena como esté guardado ese día. Si no, una copia de cuando se puso. */
  source: FileSystemFileHandle | File;
  /** Al acabar la de antes, empieza sola. Sin ello, espera. */
  auto?: true;
}
export interface Setlist {
  name?: string;
  songs: SetSong[];
  /** Segundos desde que acaba una hasta que se pone la siguiente: lo que aún resuena se corta entonces. */
  gap: number;
}
/** El elegido, con los demás detrás: así lo que se guardó con uno solo se lee igual. */
export interface ChosenSetlist extends Setlist {
  others?: Setlist[];
  /** Su puesto entre todos. */
  at?: number;
}
export const GAP_MAX = 30;
export const newSetlist = (): Setlist => ({ songs: [], gap: 3 });
/** Otro con las mismas canciones, sin nombre. */
export const copySetlist = ({ songs, gap }: Setlist): Setlist => ({ songs: songs.map((s) => ({ ...s })), gap });

/** Todos, en su orden. */
export function allSetlists({ others = [], at = 0, ...chosen }: ChosenSetlist): Setlist[] {
  return [...others.slice(0, at), chosen, ...others.slice(at)];
}
export const chooseSetlist = (all: readonly Setlist[], at: number): ChosenSetlist => ({ ...all[at], others: all.filter((_, i) => i !== at), at });

const KEY = 'setlist';
export async function loadSetlist(): Promise<ChosenSetlist> {
  const db = await connect();
  try {
    const saved = await done(db.transaction('session').objectStore('session').get(KEY) as IDBRequest<ChosenSetlist | undefined>);
    const woken = (list: Setlist): Setlist => ({ ...list, songs: list.songs.map((s) => ({ ...s, source: s.source instanceof File ? s.source : revive(s.source)! })) });
    return saved ? { ...woken(saved), ...(saved.others && { others: saved.others.map(woken) }) } : newSetlist();
  } finally {
    db.close();
  }
}
/** De uno en uno: dos seguidos, cada uno con su conexión, podrían llegar al revés. */
let saving = Promise.resolve();
export function saveSetlist(list: ChosenSetlist): Promise<void> {
  const next = saving.then(() => write(list));
  saving = next.catch(() => {});
  return next;
}
async function write(list: ChosenSetlist): Promise<void> {
  const db = await connect();
  try {
    await done(db.transaction('session', 'readwrite').objectStore('session').put(list, KEY));
  } finally {
    db.close();
  }
}

/** La mueve un puesto. */
export function moveSong(songs: readonly SetSong[], i: number, by: -1 | 1): SetSong[] {
  const next = [...songs];
  if (next[i] && next[i + by]) [next[i], next[i + by]] = [next[i + by], next[i]];
  return next;
}

export interface StageHost {
  /** La pone, parada. Rechaza si no se puede abrir. */
  load(song: SetSong): Promise<void>;
  /** Lee ya lo que tarde en abrirse: es la siguiente. */
  prepare(song: SetSong): void;
  play(): Promise<void>;
  playing(): boolean;
  /** Si lo que suena ya ha llegado al final. */
  ended(): boolean;
  changed(): void;
  failed(error: Error): void;
}
/** Recién empezada una, otra pisada es un rebote: no se la salta. En segundos. */
const BOUNCE = 1.5;
/** Lo que se espera para preparar la siguiente. */
const CALM = 3;

/** El concierto en marcha: qué canción está puesta y qué pasa al acabar. */
export class Stage {
  list: ChosenSetlist = newSetlist();
  /** La que está puesta. `undefined`, sin empezar. */
  now: SetSong | undefined;
  loading = false;
  /** Si ya ha sonado: entonces, seguir es pasar a la siguiente. */
  private played = false;
  private started = -Infinity;
  private over: number | undefined;
  private prepared: SetSong | undefined;

  constructor(private readonly host: StageHost) {}

  get on(): boolean { return this.now !== undefined; }
  /** Su puesto, aunque la lista haya cambiado. */
  get at(): number { return this.now ? this.list.songs.indexOf(this.now) : -1; }
  /** Puesta y sin empezar. */
  get waiting(): boolean { return this.on && !this.loading && !this.played; }
  get next(): SetSong | undefined { return this.on ? this.list.songs[this.at + 1] : undefined; }

  /** Pone esa y espera, o la empieza. */
  async go(i: number, play = false): Promise<void> {
    const song = this.list.songs[i];
    if (!song || this.loading) return;
    this.loading = true;
    this.now = song;
    this.over = this.prepared = undefined;
    this.host.changed();
    try {
      await this.host.load(song);
      this.played = false;
    } catch (e) {
      // Sigue puesta la de antes: seguir es pasar a otra.
      this.played = true;
      this.host.failed(e as Error);
      play = false;
    } finally {
      this.loading = false;
    }
    if (play && this.on) await this.start();
    this.host.changed();
  }
  private async start(): Promise<void> {
    await this.host.play();
    this.played = true;
    this.started = NaN;
  }
  /** Lo que hace un pedal: empieza la que espera o, si ya ha sonado, la siguiente. */
  async advance(time: number): Promise<void> {
    if (!this.on || this.loading) return;
    if (!this.played) {
      await this.start();
      this.started = time;
      return this.host.changed();
    }
    if (time - this.started < BOUNCE) return;
    if (this.next) await this.go(this.at + 1, true);
  }
  /** Vuelve al principio de la que suena o, sin empezarla, a la de antes. */
  async back(): Promise<void> {
    if (this.on) await this.go(this.played ? this.at : this.at - 1);
  }
  stop(): void {
    this.now = undefined;
    this.over = undefined;
    this.host.changed();
  }
  /** Hay que llamarlo a menudo, con la hora en segundos. */
  tick(time: number): void {
    if (!this.on || this.loading) return;
    const playing = this.host.playing();
    // También cuenta si se ha empezado con su botón.
    if (playing && (!this.played || Number.isNaN(this.started))) {
      this.played = true;
      this.started = time;
      this.host.changed();
    }
    if (playing && this.next && this.next !== this.prepared && time - this.started > CALM) {
      this.prepared = this.next;
      this.host.prepare(this.next);
    }
    if (!playing || !this.host.ended()) {
      this.over = undefined;
      return;
    }
    this.over ??= time;
    if (time - this.over < this.list.gap) return;
    const { next } = this;
    if (next) void this.go(this.at + 1, next.auto === true);
    else this.stop();
  }
}
