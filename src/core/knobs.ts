import { atFraction, fractionOf, KnobRecorder, parseTarget, valueAt, type KnobTake, type Lanes } from './automation.ts';
import type { Channel } from './channel.ts';
import { paramsOf, positionsOf, type Unit } from './effects.ts';
import type { Launcher } from './launcher.ts';
import { MAX_VOLUME, type Mixer } from './mixer.ts';
import { SHAPE_PARAMS } from './sampler-shape.ts';
import { TIME_KNOBS, type Song } from './song.ts';
import { NOTE_FX_KNOBS } from './note-fx.ts';
import { knobFraction, knobPosition, type NoteKnob } from './note-knobs.ts';
import { plugins, type PluginState } from './plugins.ts';
import { SYNTHS } from './synth.ts';
import { bpmOf, fractionOfBpm, TEMPO_MAX, TEMPO_MIN } from './tempo.ts';

/** Un mando, por dentro: su valor va de 0 a 1, de un extremo a otro de su recorrido. */
export interface Handle {
  get(): number;
  set(value: number): void;
  /** Cómo dejarlo exactamente como está ahora. */
  keep(): () => void;
  /** Cómo se lee, si no es de 0 a 100 %. */
  scale?: Scale;
}
/** Lo que vale un mando en su unidad, y en cuántas posiciones se para. */
export interface Scale { unit: Unit; steps: number; at(fraction: number): number }

const handle = <T>(read: () => T, write: (value: T) => void, to: (value: T) => number, from: (fraction: number) => T, scale?: Scale): Handle => ({
  ...(scale && { scale }),
  get: () => to(read()),
  set: (v) => write(from(v)),
  keep() {
    const now = read();
    return () => write(now);
  },
});
const same = (v: number) => v;
/** Lo que se lee de un parámetro con unidad. Los que son una lista no la tienen. */
const scaleOf = (p: Parameters<typeof atFraction>[0] & { unit?: Unit }): Scale | undefined =>
  (p.unit && p.unit !== 'percent' && p.unit !== 'track' ? { unit: p.unit, steps: positionsOf(p), at: (v) => atFraction(p, v) } : undefined);
/** De -1 a 1. */
const [fromSides, toSides] = [(v: number) => (v + 1) / 2, (v: number) => v * 2 - 1];
const isOn = (v: number) => v >= 0.5;
const sides: Scale = { unit: 'pan', steps: 200, at: toSides };

/** Uno de lo que hace un canal con sus notas. */
function noteHandle<T>(knobs: readonly NoteKnob<T>[], param: string, read: () => T, write: (value: T) => void): Handle | undefined {
  const k = knobs.find((x) => x.id === param);
  return k && handle(read, write, (v) => knobFraction(k, v), (v) => k.set(read(), knobPosition(k, v)));
}

/** Uno de un plugin, por su número. */
function pluginHandle({ key }: PluginState, id: string): Handle | undefined {
  const knob = plugins.knob(key, Number(id));
  return knob && handle(() => knob.value, (v) => plugins.set(key, knob.id, v), same, same);
}

/** El mando de ese identificador, si existe ahora mismo. Ver `automation.ts`. Sin la canción, su swing no está, ni el tempo sin `tempo`. */
export function handleOf(id: string, mixer: Mixer, channelOf: (id: number) => Channel | undefined, song?: Song, tempo?: { bpm: number }): Handle | undefined {
  const target = parseTarget(id);
  if (!target) return undefined;
  const { param } = target;
  if ('main' in target) {
    if (param === 'volume') return handle(() => mixer.volume, (v) => { mixer.volume = v; }, same, same);
    if (param === 'tempo') return tempo && handle(() => tempo.bpm, (v) => { tempo.bpm = v; }, fractionOfBpm, (v) => Math.round(bpmOf(v)),
      { unit: 'bpm', steps: TEMPO_MAX - TEMPO_MIN, at: (v) => Math.round(bpmOf(v)) });
    return song && handle(() => song.swing, (v) => { song.swing = v; }, same, same);
  }
  if ('channel' in target) {
    const c = channelOf(target.channel);
    if (!c) return undefined;
    if (param.startsWith('time.')) return noteHandle(TIME_KNOBS, param, () => c.time, (v) => { c.time = v; });
    const fx = noteHandle(NOTE_FX_KNOBS, param, () => c.noteFx, (v) => { c.noteFx = v; });
    if (fx) return fx;
    if (param === 'volume') return handle(() => c.volume, (v) => { c.volume = v; }, same, same);
    if (param === 'pan' || param === 'pitch') {
      return handle(() => c[param], (v) => { c[param] = v; }, fromSides, toSides,
        param === 'pan' ? sides : { unit: 'semitones', steps: 200, at: (v) => Math.round(toSides(v) * c.pitchRange * 100) / 100 });
    }
    if (param === 'muted') return handle(() => c.muted, (v) => { c.muted = v; }, Number, isOn);
    const s = c.synth ? undefined : SHAPE_PARAMS.find((x) => `sampler.${x.id}` === param);
    if (s) return handle(() => c.params.shape[s.id], (v) => c.setParams({ shape: { [s.id]: v } }), (v) => fractionOf(s, v), (v) => atFraction(s, v), scaleOf(s));
    if (c.synth?.plugin) return param.startsWith('synth.') ? pluginHandle(c.synth.plugin, param.slice(6)) : undefined;
    const p = c.synth && param.startsWith('synth.') && SYNTHS[c.synth.id].params.find((x) => `synth.${x.id}` === param);
    if (!p) return undefined;
    return handle(() => c.synth?.params[p.id] ?? p.reset, (v) => c.setSynth({ [p.id]: v }), (v) => fractionOf(p, v), (v) => atFraction(p, v), scaleOf(p));
  }
  const { track, slot } = target;
  const t = mixer.tracks[track];
  if (slot === undefined) {
    if (param === 'volume') return handle(() => t.volume, (volume) => mixer.change(track, { volume }), (v) => v / MAX_VOLUME, (v) => v * MAX_VOLUME);
    if (param === 'muted') return handle(() => t.muted, (muted) => mixer.change(track, { muted }), Number, isOn);
    if (param !== 'pan' && param !== 'separation') return undefined;
    return handle(() => t[param], (v) => mixer.change(track, { [param]: v }), fromSides, toSides, param === 'pan' ? sides : undefined);
  }
  const effect = t.effects[slot];
  if (!effect) return undefined;
  if (param === 'on') return handle(() => effect.on, (on) => mixer.changeEffect(track, slot, { on }), Number, isOn);
  if (param === 'mix') return handle(() => effect.mix, (mix) => mixer.changeEffect(track, slot, { mix }), same, same);
  if (effect.plugin) return pluginHandle(effect.plugin, param);
  const p = paramsOf(effect.id).find((x) => x.id === param);
  return p && handle(() => effect.params[p.id] ?? p.reset, (v) => mixer.changeEffect(track, slot, { params: { [p.id]: v } }),
    (v) => fractionOf(p, v), (v) => atFraction(p, v), scaleOf(p));
}

export interface KnobsHost {
  song: Song;
  /** Paso del transporte que se oye ahora. */
  now(): number;
  handle(id: string): Handle | undefined;
}

/** Los mandos que se tocan y los que se mueven solos. */
export class Knobs {
  /** El último que se ha tocado. */
  last?: string;
  /** Los que tienen que volver a pintarse. */
  onShown: (ids: string[]) => void = () => {};
  /** Alguno se ha tocado. */
  onMove: (id: string) => void = () => {};
  private lanes: Lanes = new Map();
  private values = new Map<string, number>();
  /** Donde están los que siguen a un modulador. */
  private readonly followed = new Map<string, number>();
  /** Los que están en la mano: lo que se oía antes de cogerlos, y cómo dejarlos como estaban. */
  private readonly held = new Map<string, { heard: number; restore?: () => void }>();
  private recorder?: KnobRecorder;
  /** Lo que se mueve mientras se lanza en directo, sin estar grabando: se apunta con lo tocado. */
  private live?: { launcher: Launcher; recorder: KnobRecorder };
  private from = 0;

  constructor(private readonly host: KnobsHost) {
    const { song } = host;
    const before = song.onAutomation;
    song.onAutomation = (lanes, length, offset) => {
      before(lanes, length, offset);
      const ids = [...new Set([...this.lanes.keys(), ...lanes.keys()])].filter((id) => this.lanes.has(id) !== lanes.has(id));
      this.lanes = lanes;
      if (ids.length > 0) this.onShown(ids);
    };
  }

  /** Quien apunta lo que se mueve ahora, si alguien lo hace. */
  private get writer(): KnobRecorder | undefined {
    const { live } = this.host.song;
    if (this.recorder || !live) return this.recorder;
    if (this.live?.launcher !== live) {
      this.live = { launcher: live, recorder: new KnobRecorder({ lanes: live.moves, index: (step) => step, length: () => Infinity }) };
    }
    return this.live.recorder;
  }

  get recording(): boolean { return this.recorder !== undefined; }

  /** Si se mueve solo en lo que suena. */
  moves(id: string): boolean { return this.lanes.has(id) || this.held.has(id); }

  /** Lo que enseña: su movimiento mientras suena, y si no, su valor. */
  valueOf(id: string): number | undefined { return this.values.get(id) ?? this.fixedOf(id); }
  /** Cómo se lee, si no es de 0 a 100 %. */
  scaleOf(id: string): Scale | undefined { return this.host.handle(id)?.scale; }
  /** El que tiene puesto, sin contar lo que se mueva solo. */
  fixedOf(id: string): number | undefined { return this.host.handle(id)?.get(); }
  /** Solo el movimiento, si ahora lo lleva él o un modulador al que sigue. */
  movingTo(id: string): number | undefined { return (this.held.has(id) ? undefined : this.followed.get(id)) ?? this.values.get(id); }

  /** Dónde lo tiene ahora el modulador al que sigue. Sin nada, vuelve a su sitio. */
  follow(id: string, value?: number): void {
    // Lo que no se nota en un mando no se vuelve a pintar.
    const at = value === undefined ? undefined : Math.round(value * 200) / 200;
    if (at === this.followed.get(id)) return;
    if (at === undefined) this.followed.delete(id);
    else this.followed.set(id, at);
    this.onShown([id]);
  }

  /** Lo mueve el usuario. `set` lo pone; sin él, se busca. Hay que acabar con `release`. */
  move(id: string, value: number, set = () => this.host.handle(id)?.set(value)): void {
    const { song, now } = this.host;
    let hand = this.held.get(id);
    if (!hand) {
      const own = this.host.handle(id);
      hand = { heard: this.values.get(id) ?? own?.get() ?? value, restore: own?.keep() };
      this.held.set(id, hand);
      this.last = id;
      if (this.recorder || this.lanes.has(id)) song.suspend(id, true);
      this.values.delete(id);
      this.onMove(id);
    }
    set();
    this.writer?.write(id, value, Math.max(this.from, now()), hand.heard);
  }

  release(id: string): void {
    const hand = this.held.get(id);
    if (!hand) return;
    this.held.delete(id);
    this.writer?.release(id, Math.max(this.from, this.host.now()));
    this.host.song.suspend(id, false);
    // Lo que se ha movido ya está en los eventos: el valor fijo no cambia.
    if (this.recorder) hand.restore?.();
    this.onShown([id]);
  }

  /** Empieza a apuntar lo que se mueva, desde ese paso del transporte: en lo que se esté editando o en `take`. */
  record(from: number, take?: KnobTake): void {
    const { song } = this.host;
    // Uno que se mueve ya de antes cuenta desde aquí, y se queda como esté ahora.
    for (const id of [...this.held.keys()]) this.release(id);
    this.from = from;
    this.recorder = new KnobRecorder(take ?? { get lanes() { return song.editedLanes; }, index: (step) => song.indexAt(step), length: () => song.length });
  }

  /** Una vez por fotograma mientras se graba. */
  tick(): void { this.recorder?.tick(Math.max(this.from, this.host.now())); }

  finish(): void {
    if (!this.recorder) return;
    for (const id of [...this.held.keys()]) this.release(id);
    this.recorder = undefined;
    this.from = 0;
    this.host.song.edited();
  }

  /** Pone los mandos donde les toca en ese paso de la vuelta, o en su sitio si no suena nada. */
  show(at: number | undefined): void {
    const next = new Map<string, number>();
    if (at !== undefined) {
      // Con un bucle, lo que suena va contado desde su principio.
      const index = at - this.host.song.loopStart;
      for (const [id, points] of this.lanes) {
        const value = valueAt(points, index);
        if (value !== undefined) next.set(id, value);
      }
    }
    const changed = [...new Set([...this.values.keys(), ...next.keys()])].filter((id) => this.values.get(id) !== next.get(id));
    this.values = next;
    if (changed.length > 0) this.onShown(changed);
  }
}
