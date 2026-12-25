import { chordNotes, parseChord, progression, type ChordSpan, type ProgressionId } from './chords.ts';
import { random } from './melody.ts';
import { DEFAULT_VELOCITY, STEP_NOTE, STEPS, type PatternNote } from './notes.ts';
import type { SynthId } from './synth.ts';
import type { SynthPresetName } from './synth-presets.ts';

/** Músicos de sesión: batería, bajo y acordes de un patrón, según el estilo y los acordes de la canción. Puro y con semilla. */

export const ROLES = ['kick', 'snare', 'clap', 'hat', 'open', 'perc', 'bass', 'chords'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Lo que toca cada uno en un compás, a elegir entre varias líneas de dieciséis pasos.
 * - Batería: `X` fuerte, `x` normal, `o` floja, `~` un golpe que puede redoblar, y de `2` a `9` los que van
 *   entrando con la complejidad.
 * - Bajo: `R` la fundamental, `O` su octava, `F` la quinta y `L` la que lleva al acorde siguiente. En minúscula, con
 *   la complejidad. `-` alarga la de antes.
 * - Acordes: `C` el acorde entero, `c` con la complejidad, y un número, una sola nota suya, de abajo arriba. `D` y `U`, un
 *   rasgueo de guitarra hacia abajo y hacia arriba; `d` y `u`, con la complejidad.
 */
interface Style {
  bpm: number;
  swing: number;
  progression: ProgressionId;
  /** Los acordes, en quintas y graves, como una guitarra con distorsión. */
  power?: boolean;
  lines: Readonly<Record<Role, readonly string[]>>;
  /** Con qué suenan sus canales nuevos. Lo demás de la batería, con los sonidos de fábrica. */
  sounds: Readonly<Record<'kick' | 'bass' | 'chords', SynthPresetName>>;
  /** Lo de la batería que no suena con los sonidos de fábrica. */
  drums?: Partial<Record<Role, ChannelSound>>;
  /** El volumen del canal de los acordes, si su sonido llena mucho. */
  chordsVolume?: number;
}

/** El de un bombo nuevo: los de fábrica van fuertes, para sonar solos, y aquí tocan con los demás. */
const KICK_VOLUME = 0.68;

const BACKBEAT = '....X.......X...';
const FOUR = 'X...X...X...X...';

export const SESSION_STYLES = {
  house: {
    bpm: 124, swing: 0.15, progression: 'sad',
    lines: {
      kick: [FOUR, 'X...X...X...X..8'],
      snare: ['.......5.8....6.', '...7..5......8..'],
      clap: [BACKBEAT, '....X.......X..7'],
      hat: ['3.o53.o53.o53.o5', 'o4.oo4.oo4.oo4.o'],
      open: ['..X...X...X...X.'],
      perc: ['...x..6x...x..5.', '5..x..x...x..7..'],
      bass: ['..R...R...R...Rr', '..Rr..O...R..rO.', 'R-.r..R-..O.r.F.'],
      chords: ['..C-.C-...C-.c..', 'C-.C-.C-....c...', '...C-.C-...C-.c.'],
    },
    sounds: { kick: 'kick.house', bass: 'trio.sub', chords: 'trio.house' }, chordsVolume: 0.6,
  },
  techno: {
    bpm: 132, swing: 0, progression: 'andalusian',
    lines: {
      kick: [FOUR, 'X...X...X...X.8.'],
      snare: ['...........7..6.', '......8......6..'],
      clap: [BACKBEAT, '............X...'],
      hat: ['o3oo33oo33oo33oo', '4o.o4o.o4o.o4o.o'],
      open: ['..X...X...X...X.'],
      perc: ['..5x..x..5x..x..', 'x..x..x..x..x.6.'],
      bass: ['.rRR.rRR.rRR.rRR', '..RR..RR..RR.oRR', 'R.rR..Rr.R..R.o.'],
      chords: ['...C......C.....', 'C..C..C.....c...', '......C......c..'],
    },
    sounds: { kick: 'kick.warehouse', bass: 'trio.saw303', chords: 'trio.hollow' },
  },
  trance: {
    bpm: 138, swing: 0, progression: 'trance',
    lines: {
      kick: [FOUR],
      snare: ['..............7.', '.......8......6.'],
      clap: [BACKBEAT],
      hat: ['o4.oo4.oo4.oo4.o', '5o.o5o.o5o.o5o.o'],
      open: ['..X...X...X...X.'],
      perc: ['...6..x...6..x..', '.6.x..6..x.6..x.'],
      bass: ['..RR..RR..RR..RR', '.RRR.RRR.RRR.RRR', '..Rr..Ro..Rr..Ro'],
      chords: ['0120312012031203', 'C.CcC.CcC.CcC.Cc', '0213.2130213.213'],
    },
    sounds: { kick: 'kick.k909Drive', bass: 'trio.reese', chords: 'trio.trance' }, chordsVolume: 0.65,
  },
  dnb: {
    bpm: 174, swing: 0, progression: 'sad',
    lines: {
      kick: ['X.........X.....', 'X..7......X..8..', 'X.X.......X.....'],
      snare: ['....X..5.6..X..7', '....X..4....X.6.'],
      clap: ['....8.......8...'],
      hat: ['x.x.x.x.x.x.x.x.', 'x5x.x5x5x.x5x.x5'],
      open: ['..............7.', '......6.........'],
      perc: ['..6..x..6..x..6.', '...x.6....x..6..'],
      bass: ['R-----..R-r-..l.', 'R---..R-----o-l.', 'R--R--..R---f-l.'],
      chords: ['C-------........', 'C-----....c-----', 'C--C--..........'],
    },
    sounds: { kick: 'kick.roller', bass: 'wave.reese', chords: 'wave.drift' },
  },
  trap: {
    bpm: 140, swing: 0, progression: 'andalusian',
    lines: {
      kick: ['X.....5...X..6..', 'X..5......X.X...', 'X......X..X...7.'],
      snare: ['........X.......', '........X.....8.'],
      clap: ['........X.......'],
      hat: ['x.x.x.~.x.x.~.x.', 'x.x.~.x.x5x.x.~.', 'x.x5x.x.~.x.x.~.'],
      open: ['......6.........', '..........7.....'],
      perc: ['...7......x..6..', '.....6.....x..7.'],
      bass: ['R-----..R-R-r-..', 'R------R--O-..l-', 'R-----r---R---l.'],
      chords: ['C---------------', '0-1-2-1-0-1-3-2-', 'C-----....c-----'],
    },
    sounds: { kick: 'kick.k808Punch', bass: 'trio.sub', chords: 'wave.bells' }, chordsVolume: 0.68,
  },
  lofi: {
    bpm: 82, swing: 0.7, progression: 'jazz',
    lines: {
      kick: ['X......4X.......', 'X..5...X..x.....', 'X.....x...x..6..'],
      snare: ['....X..6....X..7', '....X.......X.6.'],
      clap: ['....8.......8...'],
      hat: ['x.o.x.o5x.o.x.o.', 'x.o.x5o.x.o.x.o6'],
      open: ['..............7.', '......8.........'],
      perc: ['..5...x...5...x.', '......x..6......'],
      bass: ['R---..r-F-..l...', 'R-----..R-f-..l.', 'R-..r.R---..F-l.'],
      chords: ['C-----..........', 'C---..c-----....', '..C-----..c---..'],
    },
    sounds: { kick: 'kick.k78', bass: 'guitar.fingerBass', chords: 'trio.electric' }, chordsVolume: 0.5,
  },
  pop: {
    bpm: 108, swing: 0, progression: 'pop',
    lines: {
      kick: ['X.......X.4.....', 'X.....5.X.......', 'X..6..x...x.....'],
      snare: [BACKBEAT, '....X..7....X...'],
      clap: ['....5.......5...'],
      hat: ['x.x.x.x.x.x.x.x.', 'x.x6x.x.x.x6x.x.'],
      open: ['..............6.'],
      perc: ['..5...x...5...x.', 'o.5oo.5oo.5oo.5o'],
      bass: ['R-----r-R-----l.', 'R---..R-R---r-l.', 'R-R-R-R-R-R-F-l.'],
      chords: ['C-------C-----c-', 'C-----C-----C---', 'C---C---C---C-c-'],
    },
    sounds: { kick: 'kick.k909Short', bass: 'guitar.pickBass', chords: 'guitar.steel' },
  },
  rock: {
    bpm: 126, swing: 0, progression: 'fifties', power: true,
    lines: {
      kick: ['X.......X.4.....', 'X.....5.X.x.....', 'X.x.......x..7..'],
      snare: ['....X..7....X...', '....X.......X..8'],
      clap: ['....9.......9...'],
      hat: ['X.x.X.x.X.x.X.x.'],
      open: ['..............5.', '......7.........'],
      perc: ['..7...7...7...7.'],
      bass: ['R-R-R-R-R-R-R-R-', 'R-R-r-R-R-R-F-l-', 'R---R-R-R---R-l-'],
      chords: ['C-----C-C-------', 'C-c-C-c-C-c-C-c-', 'C---..C-C-C-..c-'],
    },
    sounds: { kick: 'kick.k707', bass: 'guitar.pickBass', chords: 'guitar.rock' },
  },
  synthwave: {
    bpm: 96, swing: 0, progression: 'sad',
    lines: {
      kick: [FOUR, 'X.....5.X.......', 'X...X...X...X.7.'],
      snare: [BACKBEAT, '....X.......X..8'],
      clap: ['....6.......6...'],
      hat: ['x.x.x.x.x.x.x.x.', 'x5x5x5x5x5x5x5x5'],
      open: ['..............6.', '..6...6...6...6.'],
      perc: ['..............8.', '..........7..8..'],
      bass: ['R.R.R.R.R.R.R.R.', 'RrRoRrRoRrRoRrRo', 'R.RrO.RrR.RrO.Rr'],
      chords: ['C---------------', '0-1-2-3-2-1-2-3-', 'C-----C-----C---'],
    },
    sounds: { kick: 'kick.k909', bass: 'trio.reese', chords: 'trio.strings' }, chordsVolume: 0.6,
  },
  reggaeton: {
    bpm: 94, swing: 0, progression: 'andalusian',
    lines: {
      kick: [FOUR, 'X...X...X...X.7.'],
      snare: ['...X..X....X..X.', '...X..X....X..X6'],
      clap: ['...5..5....5..5.'],
      hat: ['x.x.x.x.x.x.x.x.', 'x5x.x5x.x5x.x5x.'],
      open: ['..............7.'],
      perc: ['..6.x.6...6.x.6.', 'x..x..x.x..x..x.'],
      bass: ['R--R--R-R--R--r-', 'R-....R-R-....l-', 'R--r--F-R--r--F-'],
      chords: ['C--C--C-C--C--C-', '..C-..C-..C-..c-', 'C-----C-C-------'],
    },
    sounds: { kick: 'kick.k909Short', bass: 'trio.sub', chords: 'trio.pluck' }, chordsVolume: 0.6,
  },
  ballad: {
    bpm: 72, swing: 0, progression: 'canon',
    lines: {
      kick: ['X.......X.6.....', 'X......6X.......'],
      snare: ['....x.......x...', '....x.......x..8'],
      clap: ['....9.......9...'],
      hat: ['x.o.x.o.x.o.x.o.', 'x...x...x...x.6.'],
      open: ['..............8.'],
      perc: ['..6...6...6...6.', '..o...o...o...o.'],
      bass: ['R-------r-----l-', 'R-------F-----l-', 'R-----r-R-------'],
      chords: ['0-1-2-3-2-1-2-1-', '0-2-1-2-3-2-1-2-', 'C-------C-----c-'],
    },
    sounds: { kick: 'kick.k78', bass: 'guitar.fingerBass', chords: 'guitar.nylon' },
  },
  folk: {
    bpm: 96, swing: 0.15, progression: 'pop',
    lines: {
      kick: ['X.......X.......', 'X.......X.5.....'],
      snare: ['....x..6....x...', '....x.......x..7'],
      clap: ['....9.......9...'],
      hat: ['..4...4...4...4.', 'o...o...o...o.5.'],
      open: ['..............9.'],
      perc: ['x.o.x.o.x.o.x.o.', 'o4oox4ooo4oox4oo'],
      bass: ['R-------F-----l-', 'R-----r-F-------', 'R-------R---F-l-'],
      chords: ['D---D-U---U-D-U-', 'D---D-U-d-U-D-U-', 'D---d-U-D---D-u-'],
    },
    sounds: { kick: 'drum.cajon', bass: 'guitar.fingerBass', chords: 'guitar.strummer' },
    drums: { snare: 'drum.brush', perc: 'drum.tambourine' },
  },
  rumba: {
    bpm: 112, swing: 0, progression: 'andalusian',
    lines: {
      kick: ['X.....X...X.....', 'X..5..X...X..6..'],
      snare: ['....x..o....x.o.', '..o.x..o..o.x...'],
      clap: ['..x.x.x...x.x.x.', '..x4x.x4..x4x.x4'],
      hat: ['o3oo3ooo3ooo3oo3', 'oo4ooo4ooo4ooo4o'],
      open: ['..............8.'],
      perc: ['x..o..x.o.x.oox.', '..x..ox...x..oxo', 'x.oox.oox.oox.oo'],
      bass: ['R-----F-R-----l-', 'R--r--F-R--r--l-', '..R-..F-..R-..l-'],
      chords: ['D--D-UD--UD-U-U-', 'D--DU-D-U-D-U-U-', 'D-uD-UD-uDU-D-U-'],
    },
    sounds: { kick: 'drum.cajon', bass: 'guitar.fingerBass', chords: 'guitar.nylon' },
    drums: { snare: 'drum.cajonSlap', clap: 'drum.palmas', hat: 'drum.maracas', perc: 'drum.conga' },
  },
  makina: {
    bpm: 160, swing: 0, progression: 'trance',
    lines: {
      kick: [FOUR],
      snare: ['..............7.', '.......8......6.'],
      clap: [BACKBEAT],
      hat: ['.x5x.x5x.x5x.x5x', 'x4.xx4.xx4.xx4.x'],
      open: ['..X...X...X...X.'],
      perc: ['...6..x...6..x..', 'x..x..x..5x..x.6'],
      bass: ['..R-..R-..R-..R-', '.RRR.RRR.RRR.RRR', '..Rr..R-..Rr..R-'],
      chords: ['C..C..C...C..C-.', '...C..C....C..C-', 'C..C..C.C..C..c.'],
    },
    sounds: { kick: 'kick.makinaKick1', bass: 'trio.makinaBass1', chords: 'trio.makinaStab1' }, chordsVolume: 0.54,
    drums: { snare: 'drum.makinaSnare1', clap: 'drum.makinaClap1', hat: 'drum.closed909', open: 'drum.open909' },
  },
} as const satisfies Record<string, Style>;
export type StyleId = keyof typeof SESSION_STYLES;

/** Lo que hace sonar un canal nuevo: un sonido de fábrica o un preset. */
export type ChannelSound = `kit:${string}` | SynthPresetName;

const DRUM_SOUNDS: Style['drums'] & {} = { snare: 'kit:Snare', clap: 'kit:Clap', hat: 'kit:Hat', open: 'kit:Open Hat', perc: 'kit:Shaker' };
/** Con qué suena un canal nuevo para ese músico. */
export function soundOf(role: Role, id: StyleId): ChannelSound {
  const { sounds, drums }: Style = SESSION_STYLES[id];
  return drums?.[role] ?? DRUM_SOUNDS[role] ?? sounds[role as 'kick' | 'bass' | 'chords'];
}

/** El volumen de un canal nuevo para ese músico. Sin él, el de siempre. */
export function volumeOf(role: Role, id: StyleId): number | undefined {
  const style: Style = SESSION_STYLES[id];
  return role === 'kick' ? KICK_VOLUME : role === 'chords' ? style.chordsVolume : undefined;
}
export const STYLE_IDS = Object.keys(SESSION_STYLES) as StyleId[];

export interface SessionOptions {
  style: StyleId;
  /** De 0 a 1: cuánto añaden a lo mínimo del estilo. */
  complexity: number;
  /** De 0 a 1: cuánto cambia la fuerza de un golpe a otro. */
  human: number;
  /** De 0 a 1: lo que se retrasan los pasos impares, hasta el tresillo. */
  swing: number;
  /** Un redoble al final. */
  fills: boolean;
  /** Lo que dura, si el patrón no tiene una longitud fijada. */
  bars: number;
  /** Los acordes, si la canción no los tiene. */
  progression: ProgressionId;
  root: number;
  seed: number;
}

/** Lo que un estilo cambia de lo elegido, al pasar a él. */
export const styleOptions = (style: StyleId): Pick<SessionOptions, 'style' | 'swing' | 'progression'> =>
  ({ style, swing: SESSION_STYLES[style].swing, progression: SESSION_STYLES[style].progression });

export const SESSION_DEFAULTS: SessionOptions = { ...styleOptions('house'), complexity: 0.4, human: 0.3, fills: true, bars: 4, root: 9, seed: 1 };

/** Lo que dura un compás en un patrón de esos pasos: los de 3/4 son de doce. */
const barOf = (steps: number) => (steps % STEPS !== 0 && steps % 12 === 0 ? 12 : STEPS);

/** Los acordes de la progresión elegida, a uno por compás. */
export function styleChords(o: Pick<SessionOptions, 'progression' | 'root'>, steps: number): ChordSpan[] {
  const names = progression(o.progression, o.root);
  const bar = barOf(steps);
  return Array.from({ length: Math.ceil(steps / bar) }, (_, i) => {
    const name = names[i % names.length];
    return { ...parseChord(name)!, name, start: i * bar, end: Math.min(steps, (i + 1) * bar) };
  });
}

/** Los redobles: ocho pasos, de los que se tocan todos o la segunda mitad. */
const FILLS = ['X.x.xxXX', 'x.xxx.Xx', 'X..X..Xx', 'o.oxoxxX', 'x.x.X.XX'];
const LEVELS: Readonly<Record<string, number>> = { X: 0.95, x: DEFAULT_VELOCITY, '~': DEFAULT_VELOCITY, o: 0.5 };
/** Los que se callan durante el redoble. */
const RESTS: readonly Role[] = ['clap', 'hat', 'open', 'perc'];
/** Si uno falta, el otro toca también lo suyo que no puede faltar. */
const STANDS_FOR: Partial<Record<Role, Role>> = { snare: 'clap', clap: 'snare', hat: 'open' };

interface Hit { start: number; velocity: number }

/** Una línea de batería, golpe a golpe. */
function drumBar(line: string, complexity: number, dice: () => number): Hit[] {
  return [...line].flatMap((c, start): Hit[] => {
    if (c === '.') return [];
    // Siempre se tiran los dos: así un golpe de más no cambia los que vienen detrás.
    const [enters, parts] = [dice(), dice()];
    if (c === '~' && enters < complexity) {
      const n = 2 + Math.floor(parts * 3);
      return Array.from({ length: n }, (_, i) => ({ start: start + i / n, velocity: 0.45 + (0.35 * (i + 1)) / n }));
    }
    const velocity = LEVELS[c] ?? (enters < (complexity * 10 - Number(c)) / 4 + 0.5 ? 0.55 : 0);
    return velocity > 0 ? [{ start, velocity }] : [];
  });
}

/** Junta dos líneas: la propia y los golpes que no pueden faltar de la que no está. */
const cover = (own: string, missing: string) =>
  [...missing].map((c, i) => (c === 'X' || (c === 'x' && own[i] === '.') ? c : own[i])).join('');

const at = (spans: readonly ChordSpan[], step: number) => spans.findIndex((c) => step >= c.start && step < c.end);
/** Cuánto sube esa nota desde el Mi de abajo, el de la cuerda más grave. */
const overE = (root: number) => (root + 8) % 12;
const lowRoot = (root: number) => 28 + overE(root);

/** La nota de bajo de un signo, en ese acorde. */
function bassNote(sign: string, spans: readonly ChordSpan[], index: number): number {
  const { root, intervals } = spans[index];
  const low = lowRoot(root);
  const fifth = low + (intervals.find((x) => x >= 6 && x <= 8) ?? 7);
  if (sign === 'O') return low + 12;
  if (sign === 'F') return fifth;
  if (sign !== 'L') return low;
  const next = lowRoot((spans[index + 1] ?? spans[0]).root);
  // Sin a dónde ir, la quinta; si no, un semitono por el lado de donde se viene.
  return next === low ? fifth : next + (next > low ? -1 : 1);
}

/** Las notas de cada acorde. */
function voicingsOf(spans: readonly ChordSpan[], power = false): number[][] {
  if (power) return spans.map(({ root }) => [0, 7, 12].map((x) => 40 + overE(root) + x));
  const voicings: number[][] = spans.map(() => []);
  for (const n of chordNotes(spans)) voicings[at(spans, n.start)].push(n.note);
  return voicings;
}

/** Pasos que tarda la púa de una cuerda a la siguiente. */
const STRUM = 0.07;
interface Pitch { note: number; late: number; level: number }
const together = (notes: number[]): Pitch[] => notes.map((note) => ({ note, late: 0, level: 1 }));
/** Un acorde como se pone en una guitarra, con cejilla en la sexta o en la quinta cuerda. Hacia arriba, la púa solo coge las agudas. */
function strummed({ root, intervals }: ChordSpan, up: boolean): Pitch[] {
  const low = 40 + overE(root);
  const [, third = 0] = intervals;
  const fifth = intervals.find((x) => x >= 6 && x <= 8) ?? 7;
  const seventh = intervals.find((x) => x >= 9 && x <= 11) ?? 12;
  const strings = [...new Set([0, fifth, seventh, 12 + third, 12 + fifth, ...(low < 45 ? [24] : [])])].sort((a, b) => a - b).map((x) => low + x);
  const played = up ? strings.slice(-4).reverse() : strings;
  return played.map((note, i) => ({ note, late: i * STRUM, level: up ? 0.75 : 1 }));
}

/** El bajo y los acordes: signos que se tocan y se alargan. Donde cambia el acorde, lo que se alargaba se vuelve a tocar. */
function pitched(lineOf: (bar: number) => string, bar: number, spans: readonly ChordSpan[], steps: number, velocity: number,
  pitches: (sign: string, chord: number) => Pitch[]): PatternNote[] {
  const notes: PatternNote[] = [];
  let sounding: PatternNote[] = [];
  let sign = '';
  let chord = -1;
  for (let step = 0; step < steps; step++) {
    const c = lineOf(Math.floor(step / bar))[step % bar];
    const now = at(spans, step);
    if (c !== '-') sign = c === '.' ? '' : c;
    if (sign === '' || now < 0) {
      sign = '';
      continue;
    }
    if (c === '-' && now === chord) {
      for (const n of sounding) n.length++;
      continue;
    }
    chord = now;
    sounding = pitches(sign, now).map(({ note, late, level }) =>
      ({ start: step + late, length: 1 - late, note, fine: 0, velocity: (velocity + (step % bar === 0 ? 0.08 : 0)) * level, pan: 0 }));
    notes.push(...sounding);
  }
  return notes;
}

/** Decide las que entran con la complejidad. La que no entra se lleva lo que alargaba. */
function settle(line: string, complexity: number, dice: () => number): string {
  let out = false;
  return [...line].map((c) => {
    if (c === '-') return out ? '.' : c;
    out = /[rofcldu]/.test(c) && dice() >= complexity;
    return out ? '.' : c.toUpperCase();
  }).join('');
}

/**
 * Lo que toca cada uno de esos músicos en un patrón de esos pasos. La frase va de cuatro en cuatro compases: tres iguales
 * y el último distinto. Cada uno tira sus propios dados, así que quitar a uno no cambia lo de los demás.
 */
export function playSession(o: SessionOptions, roles: readonly Role[], spans: readonly ChordSpan[], steps: number): Partial<Record<Role, PatternNote[]>> {
  const style: Style = SESSION_STYLES[o.style];
  const bar = barOf(steps);
  const bars = Math.ceil(steps / bar);
  /** Si ese compás cierra la frase: 1 o 0. */
  const closes = (b: number) => Number(bars > 1 && (b % 4 === 3 || b === bars - 1));
  const diceOf = (role: Role, salt: number) => random(o.seed * 7919 + ROLES.indexOf(role) * 131 + salt);
  /** Las dos líneas de un músico: la de la frase y la que la cierra, que es otra si la hay. */
  const linesOf = (role: Role): [string, string] => {
    const all = style.lines[role];
    const dice = diceOf(role, 0);
    const first = Math.floor(dice() * all.length);
    return [all[first], all[all.length > 1 ? (first + 1 + Math.floor(dice() * (all.length - 1))) % all.length : first]];
  };

  const filler = (['snare', 'clap', 'kick'] as const).find((r) => roles.includes(r));
  const fill = diceOf('snare', 1009);
  const fillLine = FILLS[Math.floor(fill() * FILLS.length)];
  const fillFrom = o.fills && filler && bars > 1 ? steps - (fill() < o.complexity * 0.7 ? 8 : 4) : Infinity;

  function drums(role: Role): PatternNote[] {
    const missing = STANDS_FOR[role];
    const others = missing && !roles.includes(missing) ? linesOf(missing) : undefined;
    const lines = linesOf(role).map((line, i) => drumBar(others ? cover(line, others[i]) : line, o.complexity, diceOf(role, 503 + i)));
    const until = role === filler || RESTS.includes(role) ? Math.min(steps, fillFrom) : steps;
    const hits = Array.from({ length: bars }, (_, b) => lines[closes(b)].filter((h) => h.start < bar).map((h) => ({ ...h, start: h.start + b * bar })))
      .flat().filter((h) => h.start < until);
    if (role === filler) {
      // Subiendo, hacia el principio de la vuelta siguiente.
      [...fillLine].forEach((c, i) => {
        const start = steps - 8 + i;
        if (c !== '.' && start >= fillFrom) hits.push({ start, velocity: LEVELS[c] * (0.7 + (0.3 * (i + 1)) / 8) });
      });
    }
    return hits.map((h) => ({ start: h.start, length: 0, note: STEP_NOTE, fine: 0, velocity: h.velocity, pan: 0 }));
  }
  function tune(role: 'bass' | 'chords'): PatternNote[] {
    const lines = linesOf(role).map((line, i) => settle(line, o.complexity, diceOf(role, 503 + i)));
    const lineOf = (b: number) => lines[closes(b)];
    if (role === 'bass') return pitched(lineOf, bar, spans, steps, DEFAULT_VELOCITY, (sign, i) => together([bassNote(sign, spans, i)]));
    const voicings = voicingsOf(spans, style.power);
    return pitched(lineOf, bar, spans, steps, 0.68, (sign, i) => {
      const voices = voicings[i];
      if (sign === 'C') return together(voices);
      if (sign === 'D' || sign === 'U') return strummed(spans[i], sign === 'U');
      // Pasada la última nota del acorde, otra vez la primera, una octava arriba.
      const n = Number(sign);
      return together([voices[n % voices.length] + 12 * Math.floor(n / voices.length)]);
    });
  }

  return Object.fromEntries(roles.map((role) => {
    const human = diceOf(role, 2003);
    const notes = role === 'bass' || role === 'chords' ? tune(role) : drums(role);
    return [role, notes.map((n): PatternNote => {
      const velocity = Math.min(1, Math.max(0.05, n.velocity * (1 + (human() - 0.5) * 0.5 * o.human)));
      const step = Math.floor(n.start);
      const late = step % 2 === 1 ? o.swing / 3 : 0;
      // Lo que se retrasa acaba donde acababa, y un redoble cabe en lo que queda del paso.
      const start = step + late + (n.start - step) * (1 - late);
      // Lo que se retrasa, sin contar lo que ya lleva dentro del paso.
      return { ...n, start, length: n.length > 0 ? n.length - (start - n.start) : 0, velocity };
    })];
  }));
}

const NAMES: readonly [Role, RegExp][] = [
  ['open', /open|abiert|obert|ouvert|apert|\boh\b/i],
  ['kick', /kick|bombo|\bbd\b|grosse caisse|cassa/i],
  ['snare', /snare|caja|caixa|\bsd\b|\brim/i],
  ['clap', /clap|palma/i],
  ['hat', /hat|charles|\bhh\b|plato|cymbal/i],
  ['perc', /perc|shaker|conga|bongo|tamb|cowbell|\btom/i],
  ['bass', /bass|bajo|baix|\bsub\b|808|\b303\b/i],
  ['chords', /chord|acord|\bpad\b|piano|keys|rhodes|organ|órgano|strings|cuerdas|guitar/i],
];

/** Lo que tocaría un canal, por su nombre o por su instrumento. Nada si no se sabe. */
export function guessRole(name: string, synth?: SynthId): Role | undefined {
  if (synth === 'kick') return 'kick';
  return NAMES.find(([, words]) => words.test(name))?.[0] ?? (synth === 'guitar' ? 'chords' : undefined);
}

/** El estilo que más se parece a una canción: el de su género, si se llama como alguno, o el del tempo más cercano. */
export function guessStyle(bpm: number, genre = ''): StyleId {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, '');
  const named = genre && STYLE_IDS.toSorted((a, b) => b.length - a.length).find((id) => plain(genre).includes(id));
  return named || STYLE_IDS.reduce((best, id) => (Math.abs(SESSION_STYLES[id].bpm - bpm) < Math.abs(SESSION_STYLES[best].bpm - bpm) ? id : best));
}
