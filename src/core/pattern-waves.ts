import { mainTarget } from './automation.ts';
import type { ProjectState } from './project-state.ts';
import type { SampleData } from './types.ts';

// La onda de lo que suena cada patrón, para dibujarla en sus clips. Se calcula con el motor de exportar, a poca frecuencia y sin
// el mixer: para un dibujo basta, y cuesta la quinta parte. Varios patrones por cálculo, uno detrás de otro.

/** Muestras por segundo. */
export const WAVE_RATE = 16000;
/** Puntos por paso. */
export const WAVE_POINTS = 8;
/** Pasos entre dos patrones, para que lo que aún suene de uno no caiga en el siguiente. */
const GAP = 16;
/** Lo más que se calcula de una vez, en pasos: con más, un cambio tardaría en verse. */
const BATCH = 1024;

/** De -127 a 127, con lo más alto del patrón arriba. */
export interface PatternWave { low: Int8Array; high: Int8Array }

type PatternOf = ProjectState['patterns'][number];
/** Los canales que tocan algo en él, también los que escuchan a otro. Los plugins no: habría que abrir otro igual. */
const heardIn = ({ channels }: ProjectState, { notes }: PatternOf) => channels.filter((c) => !c.visual && !c.midi && !c.synth?.plugin
  && (notes[c.id]?.length || (c.receives !== undefined && notes[c.receives]?.length)));

/** Todo de lo que depende la onda de un patrón. Si no suena nada, nada. */
export function waveKey(state: ProjectState, pattern: PatternOf): string | undefined {
  const heard = heardIn(state, pattern);
  if (heard.length === 0) return undefined;
  const { notes, words, lanes, length } = pattern;
  return JSON.stringify([state.bpm, state.swing, state.pitch, length, words, lanes, heard.map(({ name: _, color: __, muted: ___, mixerTrack: ____, preset: _____, ...c }) => [c, notes[c.id]]),
    heard.map((c) => (c.receives === undefined ? 0 : notes[c.receives]))]);
}

/** Los patrones que caben en un cálculo, y dónde empieza cada uno. */
export function waveBatch(state: ProjectState, wanted: readonly number[], lengthOf: (id: number) => number): { state: ProjectState; places: { id: number; start: number; length: number }[] } {
  const places: { id: number; start: number; length: number }[] = [];
  let at = 0;
  for (const id of wanted) {
    const length = lengthOf(id);
    if (places.length > 0 && at + length > BATCH) break;
    places.push({ id, start: at, length });
    // A compás, que hay grooves que van por pares de pasos.
    at += Math.ceil((length + GAP) / GAP) * GAP;
  }
  const heard = new Set(places.flatMap(({ id }) => heardIn(state, state.patterns.find((p) => p.id === id)!).map((c) => c.id)));
  const { follows: _, markers: __, arrangements: ___, lyrics: ____, exact: _____, ...rest } = state;
  return {
    places,
    state: {
      ...rest, volume: 1, lanes: {}, tracks: [], mutedTracks: [], mixer: [],
      channels: state.channels.map((c) => ({ ...c, muted: !heard.has(c.id) })),
      patterns: state.patterns.map((p) => ({ ...p, curve: undefined, lanes: Object.fromEntries(Object.entries(p.lanes ?? {}).filter(([k]) => k !== mainTarget('tempo') && k !== mainTarget('volume'))) })),
      clips: places.map(({ id, start, length }) => ({ pattern: id, track: 0, start, length })),
    },
  };
}

/** La onda del trozo de lo calculado que empieza en ese segundo, con `length` pasos de `step` segundos. Si no suena, nada. */
export function waveOf({ channels, sampleRate }: SampleData, from: number, length: number, step: number): PatternWave | undefined {
  const count = Math.ceil(length * WAVE_POINTS);
  const [low, high] = [new Float32Array(count), new Float32Array(count)];
  const size = (step / WAVE_POINTS) * sampleRate;
  let top = 0;
  for (let i = 0; i < count; i++) {
    const [first, last] = [Math.round(from * sampleRate + i * size), Math.round(from * sampleRate + (i + 1) * size)];
    for (const pcm of channels) for (let j = first; j < last && j < pcm.length; j++) {
      if (pcm[j] < low[i]) low[i] = pcm[j];
      else if (pcm[j] > high[i]) high[i] = pcm[j];
    }
    top = Math.max(top, high[i], -low[i]);
  }
  if (top < 1e-4) return undefined;
  return { low: Int8Array.from(low, (v) => Math.round((v / top) * 127)), high: Int8Array.from(high, (v) => Math.round((v / top) * 127)) };
}

/** El trazado de un clip que enseña ese patrón desde el paso `from`, durante `length`; con `whole`, repetido cada tantos. De 0 a 1. */
export function patternPath({ low, high }: PatternWave, from: number, length: number, points: number, whole?: number): string {
  const [top, bottom]: [string[], string[]] = [[], []];
  for (let i = 0; i < points; i++) {
    let [lo, hi] = [0, 0];
    const at = (x: number) => (from + (length * x) / points) * WAVE_POINTS;
    const span = whole === undefined ? Infinity : whole * WAVE_POINTS;
    for (let b = Math.floor(at(i)); b < Math.max(at(i) + 1, at(i + 1)); b++) {
      const place = b % span;
      lo = Math.min(lo, low[place] ?? 0);
      hi = Math.max(hi, high[place] ?? 0);
    }
    const x = (i / points).toFixed(4);
    top.push(`${x} ${(0.49 - hi / 260).toFixed(3)}`);
    bottom.push(`${x} ${(0.51 - lo / 260).toFixed(3)}`);
  }
  return `M${top.join('L')}L${bottom.reverse().join('L')}z`;
}

export interface WavesHost {
  capture(): ProjectState;
  /** Los que están en el playlist. */
  wanted(): { id: number; length: number }[];
  render(state: ProjectState, signal: AbortSignal): Promise<SampleData>;
  /** Si es mejor esperar: está sonando y el equipo anda justo. */
  busy(): boolean;
  /** Hay ondas nuevas. */
  ready(): void;
}
/** Lo que se espera sin cambios antes de ponerse, en ms. */
const REST = 900;
/** Las que se recuerdan: al deshacer, vuelven sin calcular nada. */
const KEPT = 300;

/** Las ondas de los patrones: las va calculando cuando nadie toca nada. */
export class PatternWaves {
  private readonly made = new Map<string, PatternWave | null>();
  private keys = new Map<number, string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private job: AbortController | undefined;
  private working = false;
  private enabled = false;
  constructor(private readonly host: WavesHost) {}

  get on(): boolean { return this.enabled; }
  set on(on: boolean) {
    this.enabled = on;
    if (on) this.touch(0);
    else {
      clearTimeout(this.timer);
      this.job?.abort();
    }
  }
  /** La última que se sabe de ese patrón: mientras se rehace, sigue la de antes. */
  get(id: number): PatternWave | undefined {
    const key = this.enabled ? this.keys.get(id) : undefined;
    return key === undefined ? undefined : this.made.get(key) ?? undefined;
  }
  /** Ha cambiado algo. */
  touch(rest = REST): void {
    if (!this.enabled) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.work(), rest);
  }

  private async work(): Promise<void> {
    if (this.working || !this.enabled) return;
    if (this.host.busy()) return this.touch();
    this.working = true;
    let again = false;
    try {
      const wanted = this.host.wanted();
      const state = this.host.capture();
      const missing: [number, string][] = [];
      let news = false;
      for (const { id } of wanted) {
        const pattern = state.patterns.find((p) => p.id === id);
        const key = pattern && waveKey(state, pattern);
        if (key === undefined) {
          news = this.keys.delete(id) || news;
        } else if (this.made.has(key)) {
          news ||= this.keys.get(id) !== key;
          this.keys.set(id, key);
        } else missing.push([id, key]);
      }
      // Dos patrones iguales, una vez.
      const once = missing.filter(([, key], i) => missing.findIndex(([, k]) => k === key) === i);
      if (once.length > 0) {
        const lengths = new Map(wanted.map((w) => [w.id, w.length]));
        const batch = waveBatch(state, once.map(([id]) => id), (id) => lengths.get(id)!);
        this.job = new AbortController();
        const sound = await this.host.render(batch.state, this.job.signal);
        const step = 15 / state.bpm;
        for (const { id, start, length } of batch.places) {
          const key = once.find(([x]) => x === id)![1];
          this.made.set(key, waveOf(sound, start * step, length, step) ?? null);
          for (const [other, k] of missing) if (k === key) this.keys.set(other, key);
        }
        while (this.made.size > KEPT) this.made.delete(this.made.keys().next().value!);
        news = again = true;
      }
      if (news && this.enabled) this.host.ready();
    } catch (e) {
      // Falta un sample, o se ha apagado: se quedan las notas, y se vuelve a intentar con el siguiente cambio.
      if ((e as Error).name !== 'AbortError') console.warn(e);
    } finally {
      this.working = false;
    }
    if (again) this.touch(0);
  }
}
