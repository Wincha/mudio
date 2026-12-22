import { parseNote, runTool, type AssistantContext } from './assistant.ts';
import { createEffect, type EffectId } from './effects.ts';
import { readTrack } from './mixer.ts';
import { defaultProject, readInfo, readProject, type ProjectState } from './project-state.ts';
import type { SynthId } from './synth.ts';

// Canciones de fábrica, para oír lo que hace el motor nada más abrirlo. Se montan con las mismas
// herramientas que el asistente de IA, así que valen igual que lo que haría un usuario.
// Derechos: solo obras de dominio público transcritas aquí (Beethoven, Grieg, Pachelbel, Bach) u originales.
// Las clásicas no van tal cual: cada una va arreglada como un estilo de electrónica.
// Las notas se escriben con C5 = 60, en pasos de semicorchea: 16 por compás.

/** Se guardan por nombre en la lista del navegador: solo se añade. */
export const DEMOS = ['ode', 'elise', 'mountain', 'canon', 'toccata', 'acid'] as const;
export type DemoId = (typeof DEMOS)[number];

/** Quién la escribió y cómo va arreglada. Va en la información del proyecto. */
export const DEMO_INFO: Record<DemoId, { author: string; genre: string }> = {
  ode: { author: 'Ludwig van Beethoven', genre: 'House' },
  elise: { author: 'Ludwig van Beethoven', genre: 'Hardcore' },
  mountain: { author: 'Edvard Grieg', genre: 'Makina' },
  canon: { author: 'Johann Pachelbel', genre: 'Trance' },
  toccata: { author: 'Johann Sebastian Bach', genre: 'Hardstyle' },
  acid: { author: 'mudio', genre: 'Acid techno' },
};

interface Note { start: number; length: number; note: number; velocity?: number }

/**
 * Una melodía escrita como texto: `nota:pasos`, separadas por espacios; `-` es silencio, varias notas
 * unidas con `.` suenan a la vez y `|` solo separa compases para leerla.
 */
function line(text: string, from = 0, shift = 0, velocity?: number): Note[] {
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
const hits = (steps: number[], bars: number, velocity?: number, every = 16): Note[] =>
  Array.from({ length: bars }, (_, bar) => steps.map((s) => ({ start: bar * every + s, length: 0, note: 60, velocity }))).flat();

/** Lo mismo, compás a compás, con las notas que tocan en cada uno. */
const perBar = (bars: string[], notes: (bar: string, at: number) => Note[]): Note[] => bars.flatMap((bar, i) => notes(bar, i * 16));

class Demo {
  private readonly ctx: AssistantContext;
  private patterns = 0;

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
    this.ctx.state.patterns.sort((a, b) => a.id - b.id);
    return readProject(JSON.parse(JSON.stringify(this.ctx.state)));
  }
}

const FOUR = [0, 4, 8, 12];
const OFFBEATS = [2, 6, 10, 14];

/** Oda a la alegría, de la Novena de Beethoven (1824), como house. */
function ode(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 124);
  const kick = d.channel('Kick', 'kick', 'house');
  const clap = d.channel('Clap', 'sample', 'Clap', { volume: 0.7 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.55 });
  const bass = d.channel('Bass', 'trio', 'sub', { volume: 0.7 });
  const keys = d.channel('Keys', 'trio', 'house', { volume: 0.55 });
  const lead = d.channel('Lead', 'wave', 'anthem', { volume: 0.6 });
  d.effect(keys, 'reverb', { size: 0.25, seconds: 0.5 }, 0.2);
  d.effect(lead, 'delay', { time: 3, feedback: 0.3 }, 0.2);
  d.effect(lead, 'reverb', { size: 0.75, seconds: 2.6 }, 0.2);

  const a = 'E5:4 E5:4 F5:4 G5:4 | G5:4 F5:4 E5:4 D5:4 | C5:4 C5:4 D5:4 E5:4 | E5:6 D5:2 D5:8';
  const a2 = 'E5:4 E5:4 F5:4 G5:4 | G5:4 F5:4 E5:4 D5:4 | C5:4 C5:4 D5:4 E5:4 | D5:6 C5:2 C5:8';
  const b = 'D5:4 D5:4 E5:4 C5:4 | D5:4 E5:2 F5:2 E5:4 C5:4 | D5:4 E5:2 F5:2 E5:4 D5:4 | C5:4 D5:4 G4:8';
  const chords: Record<string, [string, string]> = {
    C: ['E4.G4.C5', 'C3'], G: ['D4.G4.B4', 'G2'], D: ['D4.F#4.A4', 'D3'],
  };
  // Acordes de cada medio compás: a contratiempo, el teclado y el bajo.
  const harmony = (halves: string[]) => {
    for (const [i, chord] of halves.entries()) {
      const [voicing, root] = chords[chord];
      d.notes(keys, [2, 6].flatMap((s) => line(`${voicing}:1`, i * 8 + s)));
      d.notes(bass, [2, 6].flatMap((s) => line(`${root}:2`, i * 8 + s)));
    }
  };
  const drums = (bars: number, clapToo = true) => {
    d.notes(kick, hits(FOUR, bars));
    if (clapToo) d.notes(clap, hits([4, 12], bars));
    d.notes(hat, hits(OFFBEATS, bars, 0.6));
  };
  const theme = ['C', 'C', 'G', 'G', 'C', 'C', 'G', 'G'];
  const end = ['C', 'C', 'G', 'G', 'C', 'C', 'G', 'C'];

  const intro = d.pattern('Intro');
  drums(4, false);
  harmony(theme);
  const first = d.pattern('A');
  drums(8);
  harmony([...theme, ...end]);
  d.notes(lead, line(`${a} ${a2}`, 0, 12));
  const second = d.pattern('B');
  drums(8);
  harmony(['G', 'G', 'C', 'C', 'G', 'G', 'D', 'D', ...end]);
  d.notes(lead, line(`${b} ${a2}`, 0, 12));
  d.arrange({ pattern: intro, steps: 64 }, { pattern: first, steps: 128 }, { pattern: second, steps: 128 }, { pattern: first, steps: 128 });
  return d.done();
}

/**
 * Para Elisa, de Beethoven (1810), como hardcore. Pasa de 3/8 a 4/4 como en las remezclas de baile: lo que en el original
 * son semicorcheas va en corcheas, y la nota larga de cada compás dura lo que falta hasta el siguiente.
 */
function elise(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 180);
  const kick = d.channel('Kick', 'kick', 'hardcore', { volume: 0.55 });
  const clap = d.channel('Clap', 'sample', 'Clap', { volume: 0.55 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.45 });
  const pad = d.channel('Pad', 'wave', 'anthem', { volume: 0.78 });
  const lead = d.channel('Lead', 'wave', 'hyper', { volume: 0.8 });
  d.effect(lead, 'reverb', { size: 0.6, seconds: 1.8 }, 0.2);
  d.effect(pad, 'reverb', { size: 0.75, seconds: 2.6 }, 0.3);

  const theme = 'E6:2 D#6:2 E6:2 D#6:2 E6:2 B5:2 D6:2 C6:2 | A5:10 C5:2 E5:2 A5:2 | B5:10 E5:2 G#5:2 B5:2 | C6:10 E5:2 -:4'
    + ' | E6:2 D#6:2 E6:2 D#6:2 E6:2 B5:2 D6:2 C6:2 | A5:10 C5:2 E5:2 A5:2 | B5:10 E5:2 C6:2 B5:2 | A5:16';
  // Mi mayor y la menor, como la mano izquierda del original.
  const [e, am] = ['G#4.B4.E5', 'A4.C5.E5'];
  const chords = () => d.notes(pad, perBar([e, am, e, am, e, am, e, am], (chord, at) => line(`${chord}:16`, at, 0, 0.6)));
  const drums = () => {
    d.notes(kick, hits(FOUR, 8));
    d.notes(clap, hits([4, 12], 8));
    d.notes(hat, hits(OFFBEATS, 8));
  };

  const intro = d.pattern('Intro');
  chords();
  d.notes(lead, line(theme));
  d.notes(hat, hits(OFFBEATS, 8, 0.5));
  const drop = d.pattern('Drop');
  d.notes(lead, line(theme));
  chords();
  drums();
  // Remates del bombo al final de cada frase.
  d.notes(kick, hits([62, 126, 127], 1));
  const pause = d.pattern('Break');
  // Una octava más abajo y sin bombo, para que vuelva a entrar con fuerza.
  d.notes(lead, line(theme, 0, -12));
  chords();
  d.notes(clap, hits([12], 8, 0.5));
  d.arrange({ pattern: intro, steps: 128 }, { pattern: drop, steps: 128 }, { pattern: pause, steps: 128 }, { pattern: drop, steps: 128 });
  return d.done();
}

/** En la gruta del rey de la montaña, de Peer Gynt de Grieg (1875), como makina, en la menor. */
function mountain(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 170);
  const kick = d.channel('Kick', 'kick', 'makina');
  d.sound(kick, { drop: 0.07193, curve: 0.22, clickFreq: 1018, clickTime: 0.006995, noiseFreq: 2244 });
  // Otro bombo encima, por la misma pista: más largo y con más pegada.
  const punch = d.channel('Kick 2', 'kick', 'makina', { mixer_track: d.trackOf(kick) });
  d.sound(punch, {
    freq: 48, sweep: 29, drop: 0.11, curve: 0.25, shape: 1, hold: 0.05, decay: 0.36, clickFreq: 2800, noise: 0.15, noiseFreq: 3500, noiseTime: 0.015,
    boost1: 4, boostFreq1: 120, drive1: 18, driveShape1: 0, sub: 0, tone: 7000, toneTail: 1500, toneTime: 0.15,
  });
  d.root(punch, 59);
  const clap = d.channel('Clap', 'sample', 'Clap', { volume: 0.65 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.5 });
  const bass = d.channel('Bass', 'wave', 'robot', { volume: 0.62 });
  const hoover = d.channel('Hoover', 'wave', 'hyper', { volume: 0.63, arpeggio: { mode: 'up' } });
  const stab = d.channel('Stab', 'wave', 'anthem', { volume: 0.62, echo: { count: 1, feed: 0.32, ping_pong: true } });
  d.sound(stab, { ampRelease: 0.06104, env2Release: 0.0679, env3Release: 0.07326 });
  d.root(stab, 77);
  d.effect(kick, 'compressor', { threshold: -36, ratio: 20, attack: 0.001, release: 0.25, knee: 0, makeup: 0, sidechain: 1 });
  d.effect(clap, 'reverb', { size: 0.3, seconds: 0.9, lowCut: 300 }, 0.15);
  d.effect(bass, 'distortion', { drive: 30, shape: 3, tone: 6913, output: -10 });
  d.effect(bass, 'autoFilter', { type: 0, cutoff: 200, resonance: 0.2, depth: 5, cycle: 1, shape: 3, phase: 0, spread: 0 });
  d.trackVolume(bass, 0.8);
  d.effect(hoover, 'reverb', { size: 0.75, seconds: 2.6 }, 0.2);

  const phrase = 'A5:2 B5:2 C6:2 D6:2 E6:2 C6:2 E6:4 | D#6:2 B5:2 D#6:4 D6:2 A#5:2 D6:4'
    + ' | A5:2 B5:2 C6:2 D6:2 E6:2 C6:2 E6:2 A6:2 | G6:2 E6:2 C6:2 E6:2 G6:8';
  // Igual, una quinta más arriba: como en el original.
  const theme = () => d.notes(hoover, [...line(phrase, 0, -12), ...line(phrase, 64, -5)]);
  const pedal = () => d.notes(bass, perBar(['A3', 'A3', 'A3', 'A3', 'E3', 'E3', 'E3', 'E3'], (root, at) => OFFBEATS.flatMap((s) => line(`${root}:2`, at + s))));

  const intro = d.pattern('Intro');
  theme();
  d.notes(hat, hits(OFFBEATS, 8, 0.5));
  const drop = d.pattern('Drop');
  theme();
  pedal();
  d.notes(kick, hits(FOUR, 8));
  d.notes(punch, hits(FOUR, 8));
  // Do a contratiempo, con su eco.
  d.notes(stab, perBar(Array(8).fill('C4'), (note, at) => OFFBEATS.flatMap((s) => line(`${note}:2`, at + s))));
  d.notes(clap, hits([4, 12], 8));
  d.notes(hat, hits(OFFBEATS, 8));
  d.arrange({ pattern: intro, steps: 128 }, { pattern: drop, steps: 128 }, { pattern: drop, steps: 128 });
  return d.done();
}

/** El Canon de Pachelbel (hacia 1680), como trance: un acorde por compás, arpegiado. */
function canon(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 128);
  const kick = d.channel('Kick', 'kick', 'k909');
  const clap = d.channel('Clap', 'sample', 'Clap', { volume: 0.6 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.45 });
  const bass = d.channel('Bass', 'trio', 'sub', { volume: 0.65 });
  const arp = d.channel('Arp', 'trio', 'trance', { volume: 0.5, arpeggio: { mode: 'up', time: 1, gate: 0.5, range: 2 } });
  const pad = d.channel('Pad', 'wave', 'glass', { volume: 0.45 });
  const lead = d.channel('Lead', 'wave', 'euphoria', { volume: 0.55 });
  d.effect(arp, 'delay', { time: 3, feedback: 0.4, repeats: 1 }, 0.25);
  d.effect(pad, 'reverb', { size: 0.75, seconds: 2.6 }, 0.3);
  d.effect(lead, 'reverb', { size: 0.75, seconds: 2.6 }, 0.25);

  // Re, La, Si menor, Fa# menor, Sol, Re, Sol, La.
  const chords = ['D5.F#5.A5', 'C#5.E5.A5', 'D5.F#5.B5', 'C#5.F#5.A5', 'D5.G5.B5', 'D5.F#5.A5', 'D5.G5.B5', 'C#5.E5.A5'];
  const roots = ['D3', 'A2', 'B2', 'F#2', 'G2', 'D3', 'G2', 'A2'];
  const harmony = () => {
    d.notes(arp, perBar(chords, (chord, at) => line(`${chord}:16`, at)));
    d.notes(pad, perBar(chords, (chord, at) => line(`${chord}:16`, at, -12, 0.6)));
  };
  const rhythm = () => {
    d.notes(bass, perBar(roots, (root, at) => OFFBEATS.flatMap((s) => line(`${root}:2`, at + s))));
    d.notes(kick, hits(FOUR, 8));
    d.notes(clap, hits([4, 12], 8));
    d.notes(hat, hits(OFFBEATS, 8));
  };

  const intro = d.pattern('Intro');
  harmony();
  const first = d.pattern('Canon');
  harmony();
  rhythm();
  // La línea que baja, una nota por acorde.
  d.notes(lead, line('F#6:16 E6:16 D6:16 C#6:16 B5:16 A5:16 B5:16 C#6:16'));
  const second = d.pattern('Canon 2');
  harmony();
  rhythm();
  // La misma a dos voces, en terceras, con el ritmo de 3, 3 y 2 corcheas.
  const thirds = ['D6.F#6', 'C#6.E6', 'B5.D6', 'A5.C#6', 'G5.B5', 'F#5.A5', 'G5.B5', 'A5.C#6'];
  d.notes(lead, perBar(thirds, (pair, at) => line(`${pair}:6 ${pair}:6 ${pair}:4`, at)));
  d.arrange({ pattern: intro, steps: 128 }, { pattern: first, steps: 128 }, { pattern: second, steps: 128 }, { pattern: intro, steps: 128 });
  return d.done();
}

/** La Tocata en re menor de Bach (hacia 1704), como hardstyle: el mordente y la escala que baja, y después un final propio. */
function toccata(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 150);
  const kick = d.channel('Kick', 'kick', 'hardstyle', { volume: 0.6 });
  const clap = d.channel('Clap', 'sample', 'Clap', { volume: 0.6 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.45 });
  const organ = d.channel('Organ', 'trio', 'organ', { volume: 0.75 });
  const pad = d.channel('Pad', 'wave', 'choir', { volume: 0.6 });
  const lead = d.channel('Lead', 'wave', 'hyper', { volume: 0.7 });
  d.effect(organ, 'reverb', { size: 0.85, seconds: 4 }, 0.35);
  d.effect(lead, 'delay', { time: 3, feedback: 0.3, repeats: 1 }, 0.2);
  d.effect(lead, 'reverb', { size: 0.75, seconds: 2.6 }, 0.25);
  d.effect(pad, 'reverb', { size: 0.75, seconds: 2.6 }, 0.3);

  const motif = 'A5:1 G5:1 A5:6 -:8 | G5:1 F5:1 E5:1 D5:1 C#5:4 D5:8';
  const answer = 'D5:2 F5:2 A5:2 D6:2 C#6:2 A5:2 E5:2 C#5:2 | D5:2 F5:2 A5:2 D6:2 E6:4 D6:4'
    + ' | A#5:2 A5:2 G5:2 F5:2 E5:2 D5:2 C#5:2 E5:2 | D5:16';
  // El motivo, otra vez una octava más abajo, y la respuesta.
  const melody = () => [...line(motif), ...line(motif, 32, -12), ...line(answer, 64)];
  const [dm, a, gm] = ['D5.F5.A5', 'C#5.E5.A5', 'D5.G5.A#5'];
  const chords = () => d.notes(pad, perBar([dm, a, dm, a, dm, dm, gm, dm], (chord, at) => line(`${chord}:16`, at, -12, 0.6)));

  const intro = d.pattern('Intro');
  d.notes(organ, melody());
  chords();
  d.notes(hat, hits(OFFBEATS, 4, 0.5).map((n) => ({ ...n, start: n.start + 64 })));
  const drop = d.pattern('Drop');
  d.notes(lead, melody());
  chords();
  d.notes(kick, hits(FOUR, 8));
  d.notes(clap, hits([4, 12], 8));
  d.notes(hat, hits(OFFBEATS, 8));
  const pause = d.pattern('Break');
  d.notes(lead, melody().map((n) => ({ ...n, velocity: 0.6 })));
  d.notes(organ, melody().map((n) => ({ ...n, note: n.note - 12, velocity: 0.6 })));
  chords();
  d.arrange({ pattern: intro, steps: 128 }, { pattern: drop, steps: 128 }, { pattern: pause, steps: 128 }, { pattern: drop, steps: 128 });
  return d.done();
}

/** Original de mudio: acid techno con la línea de un 303. */
function acid(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 132);
  const kick = d.channel('Kick', 'kick', 'direct');
  const clap = d.channel('Clap', 'sample', 'Clap', { volume: 0.6 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.5 });
  const acid303 = d.channel('303', 'trio', 'saw303', { volume: 0.6 });
  const pad = d.channel('Pad', 'trio', 'clouds', { volume: 0.4 });
  d.effect(acid303, 'distortion', { drive: 12, output: -8 });
  d.effect(acid303, 'delay', { time: 3, feedback: 0.35 }, 0.15);
  d.effect(pad, 'reverb', { size: 0.75, seconds: 2.6 }, 0.35);

  const bar1 = 'A3:1 A3:1 A4:2 C4:1 A3:1 D#4:1 E4:2 A3:1 G4:1 A3:1 C5:1 A3:1 E4:1 G3:1';
  const bar2 = 'A3:1 A4:1 A3:1 C4:2 A3:1 E4:1 A4:1 G4:2 A3:1 C5:1 A4:1 G4:1 E4:1 D4:1';
  const line303 = () => d.notes(acid303, [0, 32].flatMap((at) => [...line(bar1, at), ...line(bar2, at + 16)]));

  const intro = d.pattern('Intro');
  line303();
  d.notes(kick, hits(FOUR, 4));
  const full = d.pattern('Full');
  line303();
  d.notes(kick, hits(FOUR, 4));
  d.notes(clap, hits([4, 12], 4));
  // Semicorcheas, más fuertes a contratiempo.
  d.notes(hat, [...hits([0, 4, 8, 12].map((s) => s + 1).concat([3, 7, 11, 15]), 4, 0.45), ...hits(OFFBEATS, 4, 0.8)]);
  d.notes(pad, line('A4.C5.E5:32 F4.A4.C5:32'));
  d.arrange(
    { pattern: intro, steps: 64 }, { pattern: intro, steps: 64 }, { pattern: full, steps: 64 },
    { pattern: full, steps: 64 }, { pattern: full, steps: 64 }, { pattern: intro, steps: 64 },
  );
  return d.done();
}

const BUILDERS: Record<DemoId, (kit: readonly string[]) => ProjectState> = { ode, elise, mountain, canon, toccata, acid };

/** El proyecto de una canción de fábrica. `kit`, los samples que trae el programa; `title`, su nombre en el idioma de la página. */
export const buildDemo = (id: DemoId, kit: readonly string[], title?: string): ProjectState =>
  ({ ...BUILDERS[id](kit), info: readInfo({ title, ...DEMO_INFO[id] }) });
