import { parseNote, runTool, type AssistantContext } from './assistant.ts';
import { channelTarget, effectTarget } from './automation.ts';
import { chainEffects, type ChainId } from './chains.ts';
import { createEffect, type EffectId } from './effects.ts';
import { MASTER, readTrack } from './mixer.ts';
import { defaultProject, readProject, type ClipState, type OpenWindow, type ProjectState } from './project-state.ts';
import { RECORDINGS } from './recordings.ts';
import { createSynth, type SynthId } from './synth.ts';
import { createVisual, VISUAL_ROOT, VISUALS, type VisualId } from './visual.ts';

// Con lo que se escriben las canciones de fábrica: las mismas herramientas que el asistente de IA, y las melodías como texto.

export interface Note { start: number; length: number; note: number; velocity?: number; text?: string }

/**
 * Una melodía escrita como texto: `nota:pasos`, separadas por espacios; `-` es silencio, varias notas
 * unidas con `.` suenan a la vez y `|` solo separa compases para leerla.
 */
export function line(text: string, from = 0, shift = 0, velocity?: number): Note[] {
  const notes: Note[] = [];
  let at = from;
  for (const token of text.split(/[\s|]+/).filter(Boolean)) {
    const [what, steps] = token.split(':');
    const length = Number(steps);
    if (what !== '-') for (const name of what.split('.')) notes.push({ start: at, length, note: parseNote(name) + shift, velocity });
    at += length;
  }
  return notes;
}

/** Golpes de batería, que suenan enteros: en esos pasos de cada compás, durante `bars` compases. */
export const hits = (steps: number[], bars: number, velocity?: number, every = 16): Note[] =>
  Array.from({ length: bars }, (_, bar) => steps.map((s) => ({ start: bar * every + s, length: 0, note: 60, velocity }))).flat();

/** Lo mismo, compás a compás, con las notas que tocan en cada uno. */
export const perBar = (bars: string[], notes: (bar: string, at: number) => Note[]): Note[] => bars.flatMap((bar, i) => notes(bar, i * 16));

export class Demo {
  private readonly ctx: AssistantContext;
  private patterns = 0;
  /** Los clips de audio, que van en las pistas de debajo de los patrones. */
  private readonly placed: ClipState[] = [];

  constructor(kit: readonly string[], bpm: number) {
    const state = defaultProject();
    // Cada canción pone sus canales.
    state.channels = [];
    state.bpm = bpm;
    this.ctx = { state, pattern: 1, mode: 'song', playing: false, kit, instrumentName: (id) => id };
  }

  private run(name: string, args: object): Record<string, unknown> {
    const out = runTool(name, args, this.ctx);
    if (out.state) this.ctx.state = out.state;
    if (out.pattern) this.ctx.pattern = out.pattern;
    return out.result as Record<string, unknown>;
  }

  /** Un canal al final del rack, con su propia pista del mixer. Da su número, desde 1. */
  channel(name: string, instrument: 'sample' | SynthId, from: string, more: object = {}): number {
    const { channel } = this.run('add_channel', { instrument, name, [instrument === 'sample' ? 'sample' : 'preset']: from });
    if (Object.keys(more).length > 0) this.run('update_channel', { channel, ...more });
    return channel as number;
  }

  /** Retoca el sonido del instrumento del canal, encima de su preset. */
  sound(channel: number, params: Record<string, number>): void {
    const own = this.ctx.state.channels[channel - 1];
    if (own.synth) own.synth = { ...own.synth, params: { ...own.synth.params, ...params } };
  }

  /** La nota a la que suena tal cual: más alta, más grave. */
  root(channel: number, root: number): void {
    this.ctx.state.channels[channel - 1].params.root = root;
  }

  /** El volumen de la pista del mixer del canal. */
  trackVolume(channel: number, volume: number): void {
    const { state } = this.ctx;
    const track = state.channels[channel - 1].mixerTrack;
    let own = state.mixer.find((t) => t.track === track);
    if (!own) state.mixer.push(own = readTrack({ track }));
    own.volume = volume;
  }

  /** Tempo, swing o volumen de la canción. */
  song(changes: { swing?: number; volume?: number }): void {
    this.run('set_song', changes);
  }

  /** Un patrón nuevo, que queda elegido. Da su número. */
  pattern(name: string, steps?: number): number {
    if (this.patterns++ === 0) this.ctx.state.patterns[0].name = name;
    else this.run('add_pattern', { name });
    const pattern = this.ctx.state.patterns.at(-1)!;
    if (steps) pattern.length = steps;
    return pattern.id;
  }

  notes(channel: number, notes: Note[]): void {
    if (notes.length > 0) this.run('write_notes', { channel, pattern: this.ctx.pattern, notes, replace: false });
  }

  /** La pista del mixer del canal. */
  trackOf(channel: number): number {
    return this.ctx.state.channels[channel - 1].mixerTrack;
  }

  /** Un efecto en la pista del canal, en la primera ranura libre. */
  effect(channel: number, id: EffectId, params: Record<string, number> = {}, mix?: number): void {
    const { state } = this.ctx;
    const track = state.channels[channel - 1].mixerTrack;
    let own = state.mixer.find((t) => t.track === track);
    if (!own) state.mixer.push(own = readTrack({ track }));
    const effect = createEffect(id);
    own.effects.push({ ...effect, slot: own.effects.length, mix: mix ?? effect.mix, params: { ...effect.params, ...params } });
  }

  /** Los efectos de una cadena de fábrica, en el Master, con la ganancia que se diga en el limitador. */
  master(chain: ChainId, gain?: number): void {
    const effects = chainEffects(chain);
    if (gain !== undefined) effects.find((e) => e.id === 'limiter')!.params.gain = gain;
    this.ctx.state.mixer.push({ ...readTrack({ track: MASTER }), effects });
  }

  /** Una pista del mixer sin canal, detrás de las demás, con una cadena de fábrica: para lo que entre por ella. */
  track(name: string, chain: ChainId): void {
    const { state } = this.ctx;
    const track = Math.max(...state.channels.map((c) => c.mixerTrack)) + 1;
    state.mixer.push({ ...readTrack({ track }), name, effects: chainEffects(chain) });
  }

  /** Un canal sin sonido todavía, con su pista: para lo que se suelte en él. */
  empty(name: string): number {
    return this.run('add_channel', { instrument: 'sample', name }).channel as number;
  }

  /** Los efectos de una cadena de fábrica, en la pista del canal. */
  chain(channel: number, chain: ChainId): void {
    this.trackVolume(channel, 1);
    this.ctx.state.mixer.find((t) => t.track === this.trackOf(channel))!.effects = chainEffects(chain);
  }

  /** Una pista del mixer, detrás de las demás, por la que salen juntas las de esos canales. Da su número. */
  bus(name: string, channels: number[]): number {
    const { state } = this.ctx;
    const track = Math.max(...state.channels.map((c) => c.mixerTrack)) + 1;
    state.mixer.push({ ...readTrack({ track }), name });
    for (const channel of channels) {
      this.trackVolume(channel, 1);
      state.mixer.find((t) => t.track === this.trackOf(channel))!.sends = [{ track, level: 1 }];
    }
    return track;
  }

  /** Un instrumento que toca un sonido: el granular, o el de muchos samples. */
  playing(name: string, synth: 'grain' | 'multi', sample: string, params: Record<string, number>, volume: number): number {
    const { channel } = this.run('add_channel', { instrument: 'sample', name });
    const own = this.ctx.state.channels[(channel as number) - 1];
    Object.assign(own, { sample: `kit:${sample}`, synth: createSynth(synth, params), volume });
    return channel as number;
  }

  /** Un canal de vídeo. No suena, así que no lleva pista. */
  video(name: string, id: VisualId, params: Record<string, number> = {}): number {
    const { channel } = this.run('add_channel', { instrument: 'sample', name });
    const visual = createVisual(id);
    Object.assign(this.ctx.state.channels[(channel as number) - 1], { visual: { ...visual, params: { ...visual.params, ...params } } });
    return channel as number;
  }

  /** Lo que hace un canal de vídeo: `acción:pasos`, como las melodías; varias a la vez, con un punto. */
  acts(channel: number, text: string): void {
    const { visual } = this.ctx.state.channels[channel - 1];
    const actions: readonly { id: string }[] = VISUALS[visual!.id].actions;
    let at = 0;
    this.notes(channel, text.split(/[\s|]+/).filter(Boolean).flatMap((token) => {
      const [what, steps] = token.split(':');
      const start = at;
      at += Number(steps);
      if (what === '-') return [];
      return what.split('.').map((id) => {
        const place = actions.findIndex((a) => a.id === id);
        if (place < 0) throw new Error(`${visual!.id} no tiene la acción ${id}`);
        return { start, length: Number(steps), note: VISUAL_ROOT + place };
      });
    }));
  }

  /** El karaoke, con la melodía de ese canal para puntuar. */
  guide(karaoke: number, voice: number): void {
    const { channels } = this.ctx.state;
    channels[karaoke - 1].visual!.params.melody = channels[voice - 1].id;
  }

  /** Lo que canta una voz: la melodía, y sus sílabas en orden. Con guion delante, la que sigue una palabra; `~`, la que alarga. */
  sing(channel: number, melody: string, syllables: string, shift = 0): void {
    const words = syllables.split(/[\s|]+/).filter(Boolean);
    const notes = line(melody, 0, shift);
    if (words.length !== notes.length) throw new Error(`${notes.length} notas y ${words.length} sílabas`);
    this.notes(channel, notes.map((n, i) => ({ ...n, text: words[i] })));
  }

  /** Un canal con una voz grabada, y su clip en una pista del playlist para ella. */
  recorded(name: string, sound: keyof typeof RECORDINGS, start: number, length: number, more: object = {}): number {
    const channel = this.channel(name, 'sample', this.ctx.kit[0], more);
    const own = this.ctx.state.channels[channel - 1];
    own.sample = `kit:${sound}`;
    this.placed.push({ track: 0, start, length, audio: own.id, seconds: RECORDINGS[sound].seconds });
    return channel;
  }

  /** Lo calla, sin quitarlo. */
  mute(channel: number): void {
    this.ctx.state.channels[channel - 1].muted = true;
  }

  /** La letra que se ve: cada línea, en su paso de la canción. */
  lyrics(lines: [step: number, text: string][]): void {
    this.ctx.state.lyrics = lines.map(([step, text]) => ({ step, text }));
  }

  /** Un mando sigue al modulador que lleva la pista de `from` en esa ranura. */
  follow(from: number, slot: number, target: string, low: number, high: number): void {
    (this.ctx.state.follows ??= []).push({ source: effectTarget(this.trackOf(from), slot, 'mix'), target, from: low, to: high });
  }
  /** El identificador de un mando del canal, para `follow`. */
  target(channel: number, param: string): string {
    return channelTarget(this.ctx.state.channels[channel - 1].id, param);
  }

  /** Los acordes de la canción, cada uno desde su paso. */
  chords(names: [step: number, name: string][]): void {
    this.ctx.state.markers = names.map(([step, name]) => ({ step, kind: 'chord', name }));
  }

  /** Las ventanas que se abren con la canción, la de delante la última. */
  open(...windows: OpenWindow[]): void {
    this.ctx.state.open = windows;
  }

  /** Los patrones, uno detrás de otro, cada uno en su pista del playlist. */
  arrange(...order: { pattern: number; steps: number }[]): void {
    const tracks = [...new Set(order.map((o) => o.pattern))];
    let start = 0;
    this.run('set_playlist', {
      clips: order.map(({ pattern, steps }) => {
        const clip = { pattern, track: tracks.indexOf(pattern) + 1, start };
        start += steps;
        return clip;
      }),
    });
  }

  done(): ProjectState {
    const below = Math.max(0, ...this.ctx.state.clips.map((c) => c.track + 1));
    this.ctx.state.clips.push(...this.placed.map((c, i) => ({ ...c, track: below + i })));
    this.ctx.state.patterns.sort((a, b) => a.id - b.id);
    this.ctx.state.mode = 'song';
    return readProject(JSON.parse(JSON.stringify(this.ctx.state)));
  }
}

export const FOUR = [0, 4, 8, 12];
export const OFFBEATS = [2, 6, 10, 14];
