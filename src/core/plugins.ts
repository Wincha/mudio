import type { RenderPlugin } from '../engines/native-render.ts';
import { text } from './read.ts';
import { shell, webview, type Shell } from './shell.ts';

/** Lo que se sabe de un plugin instalado. */
export interface PluginInfo {
  /** Lo que lo identifica, igual en cualquier equipo. */
  id: string;
  name: string;
  vendor: string;
  version: string;
  /** Suena con notas. Si no, es un efecto. */
  instrument: boolean;
  /** Lo que dice ser: «Synth», «Reverb»… */
  kinds: readonly string[];
  path: string;
}
/** Uno puesto en la canción, en un canal o en una ranura. Es un proceso aparte. */
export interface PluginState {
  /** No hay otro igual en la canción. */
  readonly key: string;
  readonly id: string;
  /** Para decir cuál falta donde no esté. */
  readonly name: string;
  readonly vendor: string;
  /** Lo suyo, en hexadecimal. Vacío, como de fábrica. */
  readonly state: string;
}
export interface PluginKnob {
  id: number;
  name: string;
  units: string;
  /** 0, continuo; si no, los saltos que tiene. */
  steps: number;
  /** De 0 a 1. */
  default: number;
  value: number;
  /** Si se puede grabar. */
  moves: boolean;
}

/** Cada clase, y cómo la llaman los plugins. Vale la primera que tenga. */
const INSTRUMENTS = { synth: ['synth'], sampler: ['sampler'], drums: ['drum'], piano: ['piano'], otherInstruments: [] } as const;
const EFFECTS = {
  eq: ['eq'], dynamics: ['dynamics'], filter: ['filter'], distortion: ['distortion'], reverb: ['reverb'], delay: ['delay'], modulation: ['modulation'],
  pitch: ['pitch shift'], vocals: ['vocals'], guitar: ['guitar', 'bass'], strip: ['channel strip'], mastering: ['mastering'],
  spatial: ['spatial', 'surround', 'up-downmix', 'ambisonics'], restoration: ['restoration'], generator: ['generator'], analyzer: ['analyzer'], tools: ['tools', 'network'], other: [],
} as const;
export type PluginCategory = keyof typeof INSTRUMENTS | keyof typeof EFFECTS;
export interface PluginGroup { category: PluginCategory; plugins: PluginInfo[] }

/** Los que suenan o los que son efectos, por lo que hacen, y cada clase por orden alfabético. */
export function groupPlugins(all: readonly PluginInfo[], instrument: boolean): PluginGroup[] {
  const classes = Object.entries(instrument ? INSTRUMENTS : EFFECTS) as [PluginCategory, readonly string[]][];
  const of = ({ kinds }: PluginInfo) => (classes.find(([, names]) => kinds.some((k) => names.includes(k.toLowerCase()))) ?? classes.at(-1)!)[0];
  const byClass = Map.groupBy(all.filter((p) => p.instrument === instrument), of);
  return classes.flatMap(([category]) => {
    const plugins = byClass.get(category);
    return plugins ? [{ category, plugins: plugins.sort((a, b) => a.name.localeCompare(b.name)) }] : [];
  });
}

export const newPlugin = ({ id, name, vendor }: Pick<PluginInfo, 'id' | 'name' | 'vendor'>): PluginState => ({ key: crypto.randomUUID(), id, name, vendor, state: '' });
/** El mismo, para otro sitio: suena igual y es otro. */
export const copyPlugin = (plugin: PluginState): PluginState => ({ ...plugin, key: crypto.randomUUID() });

export function readPlugin(raw: unknown): PluginState | undefined {
  const { key, id, name, vendor, state } = (raw ?? {}) as Record<string, unknown>;
  if (typeof key !== 'string' || !key || typeof id !== 'string' || !id) return undefined;
  return {
    key: key.slice(0, 100), id: id.slice(0, 100), name: text(name ?? '') || id, vendor: text(vendor ?? ''),
    state: typeof state === 'string' && state.length % 2 === 0 && /^[\da-f]*$/.test(state) ? state : '',
  };
}

/** `web`, aquí no se puede; `missing`, no está instalado; `failed`, no se ha podido abrir; `gone`, se ha cerrado solo. */
export type PluginStatus = 'web' | 'missing' | 'opening' | 'ready' | 'failed' | 'gone';

interface Seat {
  number: number;
  status: PluginStatus;
  /** El último que se le puso o que se sabe que tiene. */
  state: string;
  knobs: Map<number, PluginKnob>;
  window: boolean;
  why: string;
  /** El que tiene recién abierto, si la canción no guarda ninguno: así no cuenta como un cambio. */
  factory?: string;
  /** Los mandos que se están moviendo en su ventana. */
  held: Set<number>;
  timer?: ReturnType<typeof setTimeout>;
}

/** Lo que cuenta un plugin: `Tell`, en `desktop/src/vst/guest.rs`. */
interface Told { Ready: { knobs: PluginKnob[]; window: boolean }; Failed: string; Knobs: PluginKnob[]; Held: number; Moved: [number, number]; Left: number }
type Said = Partial<Told> | 'Closed' | 'Latency' | null;
interface Found { path: string; known: { plugins: Omit<PluginInfo, 'path'>[]; failed: string | null } | null }

/** Sin tocar nada durante este tiempo, se le pregunta por su estado. */
const REST = 700;

/** Los plugins del equipo y los que están puestos en la canción. Los lleva la aplicación de escritorio, cada uno en su proceso. */
export class Plugins {
  list: readonly PluginInfo[] = [];
  /** Los archivos que no se han podido abrir. */
  failed: readonly { path: string; why: string }[] = [];
  /** Los que hay sin mirar. */
  unknown = 0;
  /** La frecuencia a la que suena todo. */
  rate = 48000;
  /** Ya puede sonar, o ha cambiado su retraso: hay que volver a decir al motor su número. */
  onReady: (key: string) => void = () => {};
  /** Se ha movido un mando en su ventana o, sin valor, se ha soltado. */
  onKnob: (key: string, knob: number, value: number | undefined) => void = () => {};
  /** Tiene otro estado, que hay que guardar con la canción. */
  onState: (key: string, state: string) => void = () => {};
  private readonly seats = new Map<string, Seat>();
  private readonly numbers = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private count = 0;

  constructor(private readonly shell: Pick<Shell, 'invoke'> | undefined) {}

  get available(): boolean { return this.shell !== undefined; }

  /** Avisa de lo que cambie: la lista, o cómo está alguno. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  /** Avisa de cada mando que se mueva en la ventana de alguno. */
  onMoved(listener: (key: string, knob: number) => void): () => void {
    this.movers.add(listener);
    return () => this.movers.delete(listener);
  }
  private readonly movers = new Set<(key: string, knob: number) => void>();
  private changed(): void { this.listeners.forEach((l) => l()); }

  // --- los que hay en el equipo ---

  private async files(folders: readonly string[]): Promise<Found[]> {
    if (!this.shell) return [];
    const usual = await this.shell.invoke<string[]>('plugin_folders');
    return this.shell.invoke<Found[]>('plugin_files', { folders: [...new Set([...usual, ...folders])] });
  }
  private take(files: readonly Found[]): void {
    this.list = files.flatMap(({ path, known }) => (known?.plugins ?? []).map((p) => ({ ...p, path })));
    this.failed = files.flatMap(({ path, known }) => (known?.failed ? [{ path, why: known.failed }] : []));
    this.unknown = files.filter((f) => !f.known).length;
    this.retry();
    this.changed();
  }
  /** Los que ya se conocen de otras veces, sin abrir ninguno. */
  async load(folders: readonly string[]): Promise<void> {
    this.take(await this.files(folders));
  }
  /** Abre los que no se conocen, o todos, para ver qué son. */
  async scan(folders: readonly string[], progress?: (done: number) => void, signal?: AbortSignal, all = false): Promise<void> {
    const files = await this.files(folders);
    const left = files.filter((f) => all || !f.known);
    try {
      for (const [i, file] of left.entries()) {
        signal?.throwIfAborted();
        progress?.(i / left.length);
        file.known = (await this.shell!.invoke<Found>('plugin_scan', { path: file.path })).known;
      }
      progress?.(1);
    } finally {
      // Lo que ya se ha mirado se queda, aunque se cancele.
      this.take(files);
    }
  }

  // --- los que están puestos ---

  /** El número con el que lo conoce el motor. */
  numberOf(key: string): number {
    let number = this.numbers.get(key);
    if (number === undefined) this.numbers.set(key, number = ++this.count);
    return number;
  }
  status(key: string): PluginStatus { return this.shell ? this.seats.get(key)?.status ?? 'opening' : 'web'; }
  why(key: string): string { return this.seats.get(key)?.why ?? ''; }
  knobs(key: string): PluginKnob[] { return [...this.seats.get(key)?.knobs.values() ?? []]; }
  knob(key: string, id: number): PluginKnob | undefined { return this.seats.get(key)?.knobs.get(id); }
  valueOf(key: string, id: number): number | undefined { return this.knob(key, id)?.value; }
  /** Si tiene ventana propia. */
  hasWindow(key: string): boolean { return this.seats.get(key)?.window ?? false; }

  /** Pone en marcha los que falten, para los que sobren y devuelve su estado a los que lo tengan distinto. */
  sync(wanted: readonly PluginState[]): void {
    if (!this.shell) return;
    const keys = new Set(wanted.map((p) => p.key));
    for (const [key, seat] of this.seats) {
      if (keys.has(key)) continue;
      clearTimeout(seat.timer);
      this.seats.delete(key);
      this.numbers.delete(key);
      if (seat.status !== 'missing') void this.shell.invoke('plugin_close', { number: seat.number }).catch(console.error);
    }
    for (const p of wanted) {
      const seat = this.seats.get(p.key);
      if (!seat) {
        this.open(p);
      } else if (seat.state !== p.state) {
        seat.state = p.state;
        // Uno que no está en marcha lo cogerá al abrirse.
        if (seat.status === 'ready') this.ask(p.key, { Restore: p.state || seat.factory });
      }
    }
    this.wanted = wanted;
  }
  private wanted: readonly PluginState[] = [];

  /** De esos, los que pueden sonar en lo que se calcule, con lo que hace falta para abrir otro igual; y los demás. */
  split(used: readonly PluginState[]): { ready: RenderPlugin[]; silent: PluginState[] } {
    const { true: ready = [], false: silent = [] } = Object.groupBy(used, (p) => String(this.status(p.key) === 'ready') as 'true' | 'false');
    return {
      silent,
      ready: ready.map(({ key, id, name, state }) => ({ number: this.numberOf(key), path: this.list.find((x) => x.id === id)!.path, class: id, state, name })),
    };
  }

  /** Vuelve a intentarlo con los que no están en marcha. Con `key`, solo ese. */
  retry(key?: string): void {
    for (const p of this.wanted) {
      const status = this.seats.get(p.key)?.status;
      if (status === 'missing' || (p.key === key && (status === 'failed' || status === 'gone'))) this.open({ ...p, state: this.seats.get(p.key)!.state });
    }
  }

  private open(p: PluginState): void {
    const found = this.list.find((x) => x.id === p.id);
    const seat: Seat = { number: this.numberOf(p.key), status: found ? 'opening' : 'missing', state: p.state, knobs: new Map(), window: false, why: '', held: new Set() };
    this.seats.set(p.key, seat);
    this.changed();
    if (!found) return;
    const args = { number: seat.number, path: found.path, class: p.id, state: p.state, title: p.name, rate: this.rate };
    this.shell!.invoke('plugin_open', args).catch((e: unknown) => this.fail(seat, 'failed', e instanceof Error ? e.message : String(e)));
  }
  private fail(seat: Seat, status: PluginStatus, why = ''): void {
    clearTimeout(seat.timer);
    Object.assign(seat, { status, why });
    this.changed();
  }

  private ask(key: string, what: Record<string, unknown>): void {
    const seat = this.seats.get(key);
    if (seat?.status === 'ready') void this.shell!.invoke('plugin_ask', { number: seat.number, what }).catch(console.error);
  }
  /** Enseña su ventana, o la quita. */
  show(key: string, on = true): void { this.ask(key, { Show: on }); }
  /** Mueve un mando suyo, de 0 a 1. */
  set(key: string, id: number, value: number): void {
    const knob = this.knob(key, id);
    if (knob) knob.value = value;
    this.ask(key, { Set: [id, value] });
    this.touched(key);
  }
  /** Lo que pone en un mando con ese valor. */
  async text(key: string, id: number, value: number): Promise<string> {
    const seat = this.seats.get(key);
    return seat?.status === 'ready' ? this.shell!.invoke<string>('plugin_answer', { number: seat.number, knob: [id, value] }) : '';
  }

  /** Lo que se haya tocado y aún no se sepa. Antes de guardar la canción. */
  async capture(): Promise<void> {
    await Promise.all([...this.seats.keys()].map((key) => this.read(key)));
  }
  private touched(key: string): void {
    const seat = this.seats.get(key);
    if (!seat) return;
    clearTimeout(seat.timer);
    seat.timer = setTimeout(() => void this.read(key), REST);
  }
  private stateOf({ number }: Seat): Promise<string | undefined> {
    return this.shell!.invoke<string>('plugin_answer', { number, knob: null }).catch((e: unknown) => void console.warn(e));
  }
  private async read(key: string): Promise<void> {
    const seat = this.seats.get(key);
    if (seat?.status !== 'ready') return;
    clearTimeout(seat.timer);
    const before = seat.state;
    const state = await this.stateOf(seat);
    // Mientras contestaba se ha podido deshacer, o quitarlo.
    if (!state || state === (seat.state || seat.factory) || seat.state !== before || this.seats.get(key) !== seat) return;
    seat.state = state;
    this.onState(key, state);
  }

  /** Lo que dice el de ese número, o nada si se ha cerrado sin pedirlo. */
  hear(number: number, said: Said): void {
    const [key, seat] = [...this.seats].find(([, s]) => s.number === number) ?? [];
    if (key === undefined || !seat) return;
    // El que no se ha abierto ya ha dicho por qué.
    if (said === null) return seat.status === 'failed' ? undefined : this.fail(seat, 'gone');
    if (said === 'Latency') return this.onReady(key);
    // Al cerrar su ventana puede haber cambiado algo que no avisa.
    if (said === 'Closed') return void this.read(key);
    const { Failed, Ready, Knobs, Held, Moved, Left } = said;
    if (Failed !== undefined) return this.fail(seat, 'failed', Failed);
    if (Ready) {
      Object.assign(seat, { status: 'ready', window: Ready.window });
      this.keep(seat, Ready.knobs);
      this.onReady(key);
      if (!seat.state) void this.stateOf(seat).then((state) => { seat.factory = state; });
    } else if (Knobs) {
      this.keep(seat, Knobs);
      this.touched(key);
    } else if (Held !== undefined) {
      seat.held.add(Held);
    } else if (Moved) {
      const [id, value] = Moved;
      const knob = seat.knobs.get(id);
      if (knob) knob.value = value;
      this.onKnob(key, id, value);
      this.movers.forEach((l) => l(key, id));
      // Los hay que no dicen cuándo lo cogen ni cuándo lo sueltan.
      if (!seat.held.has(id)) this.onKnob(key, id, undefined);
      this.touched(key);
    } else if (Left !== undefined) {
      seat.held.delete(Left);
      this.onKnob(key, Left, undefined);
    }
  }
  private keep(seat: Seat, knobs: readonly PluginKnob[]): void {
    seat.knobs = new Map(knobs.map((k) => [k.id, k]));
    this.changed();
  }
}

/** Solo en la aplicación de Windows. */
export const plugins = new Plugins(webview ? shell : undefined);
if (plugins.available) addEventListener('plugin', (e) => {
  const { number, said } = (e as CustomEvent<{ number: number; said: Said }>).detail;
  plugins.hear(number, said);
});
