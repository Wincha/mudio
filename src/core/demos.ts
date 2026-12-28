import { parseNote } from './assistant.ts';
import { Demo, FOUR, hits, line, OFFBEATS, perBar, type Note } from './demo-builder.ts';
import { CLUB } from './demo-club.ts';
import { splitDemo } from './demo-split.ts';
import { TOUR } from './demo-tour.ts';
import { EFFECT_PRESETS } from './effect-presets.ts';
import type { PatternNote } from './notes.ts';
import { readInfo, readProject, type ProjectState } from './project-state.ts';
import { playSession, SESSION_DEFAULTS, styleChords, styleOptions } from './session.ts';

// Canciones de fábrica, para oír lo que hace el motor nada más abrirlo. Se montan con las mismas
// herramientas que el asistente de IA, así que valen igual que lo que haría un usuario.
// Derechos: solo obras de dominio público transcritas aquí (Beethoven, Grieg, Pachelbel, Bach, Satie) u originales.
// Las clásicas no van tal cual: cada una va arreglada como un estilo de electrónica.
// Las notas se escriben con C5 = 60, en pasos de semicorchea: 16 por compás.

/** Se guardan por nombre en la lista del navegador: solo se añade. */
export const DEMOS = [
  'ode', 'elise', 'mountain', 'canon', 'toccata', 'acid', 'gymnopedie', 'lofi', 'sunset', 'neon', 'metro', 'circuit', 'mist', 'parlour', 'lighthouse', 'lights', 'dancefloor', 'karaoke',
  'terrace', 'nightDrums', 'basement', 'ritual', 'highway', 'scratched', 'corrosive', 'sunday', 'hangar',
] as const;
export type DemoId = (typeof DEMOS)[number];

/** Quién la escribió y cómo va arreglada. Va en la información del proyecto. */
export const DEMO_INFO: Record<DemoId, { author: string; genre: string }> = {
  ode: { author: 'Ludwig van Beethoven', genre: 'House' },
  elise: { author: 'Ludwig van Beethoven', genre: 'Hardcore' },
  mountain: { author: 'Edvard Grieg', genre: 'Makina' },
  canon: { author: 'Johann Pachelbel', genre: 'Trance' },
  toccata: { author: 'Johann Sebastian Bach', genre: 'Hardstyle' },
  acid: { author: 'mudio', genre: 'Acid techno' },
  gymnopedie: { author: 'Erik Satie', genre: 'Chillout' },
  lofi: { author: 'mudio', genre: 'Lo-fi' },
  sunset: { author: 'mudio', genre: 'Downtempo' },
  neon: { author: 'mudio', genre: 'Synthwave' },
  metro: { author: 'mudio', genre: 'City pop' },
  circuit: { author: 'mudio', genre: 'Electro' },
  mist: { author: 'mudio', genre: 'Ambient' },
  parlour: { author: 'mudio', genre: 'Piano' },
  lighthouse: { author: 'mudio', genre: 'Folk' },
  lights: { author: 'mudio', genre: 'Techno' },
  dancefloor: { author: 'mudio', genre: 'Disco' },
  karaoke: { author: 'mudio', genre: 'Pop' },
  terrace: { author: 'mudio', genre: 'House' },
  nightDrums: { author: 'mudio', genre: 'Tribal house' },
  basement: { author: 'mudio', genre: 'Techno' },
  ritual: { author: 'mudio', genre: 'Tribal techno' },
  highway: { author: 'mudio', genre: 'Makina' },
  scratched: { author: 'mudio', genre: 'Makina' },
  corrosive: { author: 'mudio', genre: 'Makina' },
  sunday: { author: 'mudio', genre: 'Makina' },
  hangar: { author: 'mudio', genre: 'Hard trance' },
};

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
  // Los dos juntos, a -3,8 dB: con más, saturan.
  d.trackVolume(kick, 0.86);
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

/** Gymnopédie nº 1 de Erik Satie (1888), como chillout: en 3/4, con la guitarra española llevando la melodía. */
function gymnopedie(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 72);
  const kick = d.channel('Kick', 'kick', 'deep', { volume: 0.45 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.25 });
  const bass = d.channel('Bass', 'trio', 'sub', { volume: 0.55 });
  const keys = d.channel('Keys', 'wave', 'tines', { volume: 0.5 });
  const pad = d.channel('Pad', 'wave', 'drift', { volume: 0.35 });
  const guitar = d.channel('Guitar', 'guitar', 'nylon', { volume: 0.8 });
  d.effect(guitar, 'delay', { time: 4, feedback: 0.3 }, 0.18);
  d.effect(guitar, 'reverb', { size: 0.8, seconds: 3.2 }, 0.35);
  d.effect(keys, 'reverb', { size: 0.8, seconds: 3.2 }, 0.3);
  d.effect(pad, 'chorus', {}, 0.4);

  // Compases de 3 negras (12 pasos), Sol con séptima mayor y Re con séptima mayor, uno y uno.
  const BAR = 12;
  const harmony = { G: ['G3', 'B4.D5.F#5', 'G4.B4.D5.F#5'], D: ['D3', 'A4.C#5.F#5', 'F#4.A4.C#5.E5'] };
  const accompany = (bars: number) => {
    for (let i = 0; i < bars; i++) {
      const [root, chord, wide] = harmony[i % 2 ? 'D' : 'G'];
      d.notes(bass, line(`${root}:${BAR}`, i * BAR));
      d.notes(keys, line(`${chord}:8`, i * BAR + 4, 0, 0.55));
      d.notes(pad, line(`${wide}:${BAR}`, i * BAR, 0, 0.5));
    }
  };
  const drums = (bars: number) => {
    d.notes(kick, hits([0], bars, 0.6, BAR));
    d.notes(hat, hits([8], bars, 0.5, BAR));
  };
  const phrase = '-:4 F#6:4 A6:4 | G6:4 F#6:4 C#6:4 | B5:4 C#6:4 D6:4 | A5:12';

  const intro = d.pattern('Intro', 4 * BAR);
  accompany(4);
  const a = d.pattern('A', 8 * BAR);
  accompany(8);
  drums(8);
  d.notes(guitar, line(`${phrase} | F#5:36 | -:12`));
  const b = d.pattern('B', 8 * BAR);
  accompany(8);
  drums(8);
  d.notes(guitar, line(`${phrase} | C#6:12 | F#6:12 | E6:24`));
  d.arrange(
    { pattern: intro, steps: 4 * BAR }, { pattern: a, steps: 8 * BAR }, { pattern: b, steps: 8 * BAR }, { pattern: a, steps: 8 * BAR },
    { pattern: intro, steps: 4 * BAR },
  );
  return d.done();
}

/** Original de mudio: lo-fi con swing, piano eléctrico y una guitarra eléctrica limpia. */
function lofi(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 82);
  d.song({ swing: 0.5 });
  const kick = d.channel('Kick', 'kick', 'k808', { volume: 0.75 });
  const snare = d.channel('Snare', 'sample', 'Snare', { volume: 0.45 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.3 });
  const bass = d.channel('Bass', 'trio', 'sub', { volume: 0.5 });
  // Un 808 con golpe: el bajo va una octava por encima, para no taparlo.
  d.sound(kick, { sweep: 24, drop: 0.035, decay: 0.32, click: 0.35, clickFreq: 2200, boost1: 4, boostFreq1: 110, drive1: 6, driveShape1: 2 });
  const keys = d.channel('Keys', 'trio', 'electric', { volume: 0.5 });
  const guitar = d.channel('Guitar', 'guitar', 'clean', { volume: 0.7 });
  d.effect(keys, 'chorus', {}, 0.4);
  d.effect(keys, 'reverb', { size: 0.6, seconds: 1.8 }, 0.25);
  d.effect(guitar, 'chorus', {}, 0.35);
  d.effect(guitar, 'delay', { time: 3, feedback: 0.3 }, 0.2);
  d.effect(guitar, 'reverb', { size: 0.6, seconds: 1.8 }, 0.25);

  // Re menor 9, Sol 13, Do con 9 y La menor 9.
  const chords = ['F4.A4.C5.E5', 'F4.B4.E5.A5', 'E4.G4.B4.D5', 'G4.B4.C5.E5'];
  const roots = ['D3', 'G2', 'C3', 'A2'];
  const lick = '-:2 A5:2 C6:2 D6:2 E6:4 D6:2 C6:2 | B5:3 A5:1 G5:4 -:4 E5:2 G5:2 | -:2 G5:2 B5:2 D6:2 C6:4 B5:2 G5:2 | A5:6 -:2 E5:2 G5:2 A5:4';
  const harmony = () => d.notes(keys, perBar(chords, (c, at) => [...line(`${c}:6`, at, 0, 0.55), ...line(`${c}:4`, at + 10, 0, 0.45)]));
  const beat = () => {
    d.notes(bass, perBar(roots, (r, at) => line(`${r}:6 -:4 ${r}:3 -:3`, at, 12)));
    d.notes(kick, hits([0, 7, 10], 4));
    d.notes(snare, hits([4, 12], 4));
    d.notes(hat, [...hits([0, 4, 8, 12], 4, 0.5), ...hits(OFFBEATS, 4, 0.3)]);
  };

  const intro = d.pattern('Intro');
  harmony();
  d.notes(guitar, line(lick, 0, 0, 0.6));
  const main = d.pattern('Beat');
  harmony();
  beat();
  d.notes(guitar, line(lick));
  // La guitarra, ahora de acompañamiento: las notas del acorde, subiendo y bajando en corcheas.
  const arps = d.pattern('Beat 2');
  harmony();
  beat();
  d.notes(guitar, perBar(chords, (c, at) => {
    const notes = c.split('.');
    return [0, 1, 2, 3, 2, 1, 2, 3].flatMap((n, i) => line(`${notes[n]}:2`, at + i * 2, 12, i % 2 ? 0.5 : 0.65));
  }));
  d.arrange({ pattern: intro, steps: 64 }, { pattern: main, steps: 64 }, { pattern: arps, steps: 64 }, { pattern: main, steps: 64 }, { pattern: intro, steps: 64 });
  return d.done();
}

/** Un rasgueo: hacia abajo, de la cuerda grave a la aguda; hacia arriba, las de arriba y más flojo. */
function strum(chord: string, at: number, length: number, up = false): Note[] {
  const strings = up ? chord.split('.').slice(-4).reverse() : chord.split('.');
  return strings.map((name, i) => ({ start: at + i * 0.12, length: length - i * 0.12, note: parseNote(name), velocity: up ? 0.5 : 0.75 }));
}

/** Original de mudio: downtempo con guitarra acústica rasgueada, bajo, fondo y un punteo de sintetizador. */
function sunset(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 100);
  const kick = d.channel('Kick', 'kick', 'deep', { volume: 0.6 });
  const clap = d.channel('Clap', 'sample', 'Clap', { volume: 0.45 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.35 });
  const bass = d.channel('Bass', 'trio', 'sub', { volume: 0.6 });
  const guitar = d.channel('Guitar', 'guitar', 'strummer', { volume: 0.75 });
  const pad = d.channel('Pad', 'wave', 'glass', { volume: 0.35 });
  const pluck = d.channel('Pluck', 'trio', 'pluck', { volume: 0.5 });
  d.effect(guitar, 'reverb', { size: 0.4, seconds: 1.2 }, 0.2);
  d.effect(pluck, 'delay', { time: 3, feedback: 0.35, repeats: 1 }, 0.3);
  d.effect(pluck, 'reverb', { size: 0.7, seconds: 2.4 }, 0.25);
  d.effect(pad, 'reverb', { size: 0.8, seconds: 3 }, 0.35);

  // Sol, Re, Mi menor y Do, como se cogen en la guitarra.
  const shapes = ['G3.B3.D4.G4.B4.G5', 'D4.A4.D5.F#5', 'E3.B3.E4.G4.B4.E5', 'C4.E4.G4.C5.E5'];
  const roots = ['G3', 'D3', 'E3', 'C3'];
  const pads = ['G4.B4.D5', 'F#4.A4.D5', 'E4.G4.B4', 'E4.G4.C5'];
  // Abajo, abajo-arriba, arriba-abajo-arriba.
  const rhythm = () => d.notes(guitar, perBar(shapes, (c, at) => [
    ...strum(c, at, 4), ...strum(c, at + 4, 2), ...strum(c, at + 6, 4, true), ...strum(c, at + 10, 2, true), ...strum(c, at + 12, 2),
    ...strum(c, at + 14, 2, true),
  ]));
  const fill = () => d.notes(pad, perBar(pads, (c, at) => line(`${c}:16`, at, 0, 0.5)));
  const beat = () => {
    d.notes(bass, perBar(roots, (r, at) => line(`${r}:6 -:2 ${r}:4 ${r}:4`, at)));
    d.notes(kick, hits([0, 10], 4));
    d.notes(clap, hits([4, 12], 4));
    d.notes(hat, [...hits(OFFBEATS, 4, 0.6), ...hits([1, 5, 9, 13], 4, 0.3)]);
  };

  const intro = d.pattern('Intro');
  rhythm();
  fill();
  const verse = d.pattern('Verse');
  rhythm();
  fill();
  beat();
  const hook = d.pattern('Hook');
  rhythm();
  fill();
  beat();
  d.notes(pluck, line('D6:2 B5:2 D6:2 E6:4 D6:2 B5:2 A5:2 | A5:2 F#5:2 A5:2 B5:4 A5:2 F#5:2 D5:2 | E5:2 G5:2 B5:2 E6:4 D6:2 B5:2 G5:2'
    + ' | G5:2 E5:2 G5:2 C6:4 B5:2 A5:2 G5:2'));
  d.arrange(
    { pattern: intro, steps: 64 }, { pattern: verse, steps: 64 }, { pattern: hook, steps: 64 }, { pattern: verse, steps: 64 },
    { pattern: hook, steps: 64 }, { pattern: intro, steps: 64 },
  );
  return d.done();
}

/** Original de mudio: synthwave con guitarra eléctrica, quintas saturadas y un solo. */
function neon(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 108);
  const kick = d.channel('Kick', 'kick', 'k909', { volume: 0.6 });
  const snare = d.channel('Snare', 'sample', 'Snare', { volume: 0.55 });
  const hat = d.channel('Hat', 'sample', 'Hat', { volume: 0.3 });
  const bass = d.channel('Bass', 'trio', 'sub', { volume: 0.6 });
  const pad = d.channel('Pad', 'wave', 'drift', { volume: 0.4 });
  const synth = d.channel('Synth', 'trio', 'supersaw', { volume: 0.45 });
  const rhythm = d.channel('Rhythm', 'guitar', 'crunch', { volume: 0.6 });
  const solo = d.channel('Solo', 'guitar', 'lead', { volume: 0.65 });
  // La caja, con una reverberación grande que se corta: la de los ochenta.
  d.effect(snare, 'reverb', { size: 0.9, seconds: 2.5, gate: 3 }, 0.4);
  d.effect(rhythm, 'distortion', { drive: 12, shape: 2, tone: 5000, output: -6 });
  d.effect(solo, 'distortion', { drive: 10, shape: 2, tone: 6000, output: -6 });
  d.effect(solo, 'delay', { time: 3, feedback: 0.35, repeats: 1 }, 0.25);
  d.effect(solo, 'reverb', { size: 0.75, seconds: 2.6 }, 0.25);
  d.effect(synth, 'delay', { time: 3, feedback: 0.3, repeats: 1 }, 0.2);
  d.effect(synth, 'reverb', { size: 0.75, seconds: 2.6 }, 0.3);
  d.effect(pad, 'chorus', {}, 0.4);
  d.effect(pad, 'reverb', { size: 0.8, seconds: 3 }, 0.3);

  // La menor, Fa, Do y Sol.
  const power = ['A3.E4.A4', 'F3.C4.F4', 'C4.G4.C5', 'G3.D4.G4'];
  const roots = ['A2', 'F2', 'C3', 'G2'];
  const chords = ['A4.C5.E5', 'A4.C5.F5', 'G4.C5.E5', 'G4.B4.D5'];
  const twice = <T,>(all: T[], times: number) => Array.from({ length: times }, () => all).flat();
  const band = (times: number) => {
    // Quintas a corcheas, apagadas con la mano: la primera de cada tiempo, más fuerte.
    d.notes(rhythm, perBar(twice(power, times), (c, at) => [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => line(`${c}:1.5`, at + i * 2, 0, i % 2 ? 0.6 : 0.85))));
    d.notes(bass, perBar(twice(roots, times), (r, at) => [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => line(`${r}:2`, at + i * 2, i % 2 ? 12 : 0))));
    d.notes(pad, perBar(twice(chords, times), (c, at) => line(`${c}:16`, at, 0, 0.5)));
    d.notes(kick, hits([0, 8, 10], 4 * times));
    d.notes(snare, hits([4, 12], 4 * times));
    d.notes(hat, hits([0, 2, 4, 6, 8, 10, 12, 14], 4 * times, 0.45));
  };

  const intro = d.pattern('Intro');
  d.notes(pad, perBar(chords, (c, at) => line(`${c}:16`, at, 0, 0.5)));
  d.notes(bass, perBar(roots, (r, at) => line(`${r}:16`, at)));
  d.notes(synth, line('A5:6 C6:6 E6:4 | F5:6 A5:6 C6:4 | G5:6 C6:6 E6:4 | G5:6 B5:6 D6:4', 0, 0, 0.7));
  const verse = d.pattern('Verse');
  band(1);
  const lead = d.pattern('Solo');
  band(2);
  d.notes(solo, line('E6:3 G6:3 A6:4 G6:2 E6:2 D6:2 | C6:4 D6:2 E6:6 -:2 C6:2 | D6:3 E6:3 G6:6 E6:2 D6:2 | B5:4 D6:2 G5:6 -:4'
    + ' | A6:2 C7:2 A6:2 G6:2 E6:4 G6:4 | F6:6 E6:2 C6:4 A5:4 | E6:2 G6:2 E6:2 D6:2 C6:4 D6:4 | B5:2 D6:2 G6:4 B6:8'));
  d.arrange(
    { pattern: intro, steps: 64 }, { pattern: verse, steps: 64 }, { pattern: lead, steps: 128 }, { pattern: verse, steps: 64 },
    { pattern: intro, steps: 64 },
  );
  return d.done();
}

const BUILDERS: Record<DemoId, (kit: readonly string[]) => ProjectState> = {
  ode, elise, mountain, canon, toccata, acid, gymnopedie, lofi, sunset, neon, ...TOUR, ...CLUB,
};

/** Las que no van en 4/4: los pasos de sus compases. */
const BARS: Partial<Record<DemoId, number>> = { gymnopedie: 12 };

/** Una canción tal como está escrita: un patrón por parte, con todos sus instrumentos. */
export const writtenDemo = (id: DemoId, kit: readonly string[]): ProjectState => BUILDERS[id](kit);
/**
 * El proyecto de una canción de fábrica, con cada instrumento en sus patrones. `kit`, los samples que trae el programa;
 * `title` y `fill`, su nombre y cómo se llama un redoble, en el idioma de la página.
 */
export const buildDemo = (id: DemoId, kit: readonly string[], title?: string, fill = 'fill'): ProjectState =>
  readProject({ ...splitDemo(writtenDemo(id, kit), fill, BARS[id]), info: readInfo({ title, ...DEMO_INFO[id] }) });

/** Plantillas: los canales de un estilo, con su mezcla y un ritmo para empezar. Los demás, por escribir. */
export const TEMPLATES = ['house', 'techno', 'makina', 'reggaeton', 'trap', 'lofi', 'acoustic', 'rock', 'chiptune', 'podcast'] as const;
export type TemplateId = (typeof TEMPLATES)[number];
const TEMPLATE_BUILDERS: Record<TemplateId, (kit: readonly string[]) => ProjectState> = {
  house(kit) {
    const d = new Demo(kit, 124);
    d.notes(d.channel('Kick', 'kick', 'house'), hits(FOUR, 1));
    d.notes(d.channel('Clap', 'sample', 'Clap', { volume: 0.7 }), hits([4, 12], 1));
    d.notes(d.channel('Hat', 'sample', 'Open Hat', { volume: 0.5 }), hits(OFFBEATS, 1, 0.6));
    d.channel('Bass', 'trio', 'sub', { volume: 0.7 });
    d.effect(d.channel('Keys', 'trio', 'house', { volume: 0.55 }), 'reverb', { size: 0.25, seconds: 0.5 }, 0.2);
    const lead = d.channel('Lead', 'wave', 'anthem', { volume: 0.6 });
    d.effect(lead, 'delay', { time: 3, feedback: 0.3 }, 0.2);
    d.effect(lead, 'reverb', { size: 0.75, seconds: 2.6 }, 0.2);
    return d.done();
  },
  techno(kit) {
    const d = new Demo(kit, 132);
    d.notes(d.channel('Kick', 'kick', 'warehouse', { volume: 0.75 }), hits(FOUR, 1));
    d.notes(d.channel('Clap', 'drum', 'clap909', { volume: 0.55 }), hits([4, 12], 1, 0.6));
    d.notes(d.channel('Hat', 'drum', 'closed909', { volume: 0.5 }), hits([1, 3, 5, 7, 9, 11, 13, 15], 1, 0.5));
    d.notes(d.channel('Open hat', 'drum', 'open909', { volume: 0.5 }), hits(OFFBEATS, 1, 0.6));
    d.notes(d.channel('Perc', 'drum', 'congaSlap', { volume: 0.45 }), hits([3, 6, 11, 14], 1, 0.6));
    d.notes(d.channel('Bass', 'trio', 'saw303', { volume: 0.78 }), line('-:2 A2:1 A2:1 -:2 A2:1 A2:1 -:2 A2:1 A2:1 -:2 A2:1 C3:1'));
    const stab = d.channel('Stab', 'trio', 'hollow', { volume: 0.5 });
    d.effect(stab, 'delay', { time: 3, feedback: 0.45 }, 0.3);
    d.effect(stab, 'reverb', { size: 0.8, seconds: 3 }, 0.3);
    return d.done();
  },
  makina(kit) {
    const d = new Demo(kit, 160);
    d.notes(d.channel('Kick', 'kick', 'makinaKick1', { volume: 0.74 }), hits(FOUR, 1));
    const clap = d.channel('Clap', 'drum', 'makinaClap1', { volume: 0.66 });
    d.effect(clap, 'reverb', { size: 0.4, seconds: 0.9, lowCut: 400 }, 0.16);
    d.notes(clap, hits([4, 12], 1, 0.75));
    d.notes(d.channel('Open hat', 'drum', 'open909', { volume: 0.55 }), hits(OFFBEATS, 1, 0.75));
    d.notes(d.channel('Bass', 'trio', 'makinaBass1', { volume: 0.72 }), OFFBEATS.flatMap((s) => line('A2:2', s, 0, 0.8)));
    d.notes(d.channel('Stab', 'trio', 'makinaStab1', { volume: 0.54 }), line('A4:1 -:2 A4:1 -:2 A4:1 -:3 A4:1 -:2 C5:1 G4:2', 0, 0, 0.65));
    const lead = d.channel('Lead', 'trio', 'makinaLead1', { volume: 0.5 });
    d.effect(lead, 'delay', { time: 3, feedback: 0.35 }, 0.2);
    d.effect(lead, 'reverb', { size: 0.7, seconds: 2, lowCut: 250 }, 0.2);
    d.channel('Hoover', 'trio', 'makinaHoover1', { volume: 0.5 });
    return d.done();
  },
  reggaeton(kit) {
    const d = new Demo(kit, 94);
    d.notes(d.channel('Kick', 'kick', 'k909Short', { volume: 0.72 }), hits(FOUR, 1));
    d.notes(d.channel('Snare', 'sample', 'Snare', { volume: 0.55 }), hits([3, 6, 11, 14], 1));
    d.notes(d.channel('Hat', 'sample', 'Hat', { volume: 0.4 }), hits([0, 2, 4, 6, 8, 10, 12, 14], 1, 0.5));
    d.notes(d.channel('Bongo', 'drum', 'bongo', { volume: 0.4 }), hits([2, 7, 10, 15], 1, 0.6));
    d.notes(d.channel('Bass', 'trio', 'sub', { volume: 0.7 }), line('A2:3 A2:3 A2:2 A2:3 A2:3 G2:2'));
    const pluck = d.channel('Pluck', 'trio', 'pluck', { volume: 0.5 });
    d.effect(pluck, 'delay', { time: 3, feedback: 0.35 }, 0.25);
    d.effect(pluck, 'reverb', { size: 0.6, seconds: 1.8 }, 0.2);
    d.effect(d.channel('Pad', 'wave', 'drift', { volume: 0.4 }), 'reverb', { size: 0.8, seconds: 3 }, 0.3);
    d.effect(d.channel('Voice', 'voice', 'pop', { volume: 0.7 }), 'reverb', { size: 0.5, seconds: 1.6 }, 0.2);
    return d.done();
  },
  trap(kit) {
    const d = new Demo(kit, 140);
    d.notes(d.channel('Kick', 'kick', 'k808', { volume: 0.8 }), hits([0, 6, 10], 1));
    d.notes(d.channel('Snare', 'sample', 'Snare', { volume: 0.65 }), hits([8], 1));
    d.notes(d.channel('Hat', 'sample', 'Hat', { volume: 0.45 }), hits([0, 2, 4, 6, 8, 10, 12, 13, 14, 15], 1, 0.6));
    d.channel('Bass', 'trio', 'sub', { volume: 0.7 });
    d.effect(d.channel('Bells', 'trio', 'soft', { volume: 0.55 }), 'delay', { time: 3, feedback: 0.35 }, 0.25);
    d.effect(d.channel('Pad', 'wave', 'anthem', { volume: 0.4 }), 'reverb', { size: 0.9, seconds: 4 }, 0.4);
    return d.done();
  },
  lofi(kit) {
    const d = new Demo(kit, 82);
    d.song({ swing: 0.5 });
    d.notes(d.channel('Kick', 'kick', 'k808', { volume: 0.75 }), hits([0, 7, 10], 1));
    d.notes(d.channel('Snare', 'sample', 'Snare', { volume: 0.45 }), hits([4, 12], 1));
    d.notes(d.channel('Hat', 'sample', 'Hat', { volume: 0.3 }), hits([0, 2, 4, 6, 8, 10, 12, 14], 1, 0.5));
    d.channel('Bass', 'trio', 'sub', { volume: 0.5 });
    const keys = d.channel('Keys', 'trio', 'electric', { volume: 0.5 });
    d.effect(keys, 'chorus', {}, 0.4);
    d.effect(keys, 'reverb', { size: 0.6, seconds: 1.8 }, 0.25);
    d.effect(d.channel('Guitar', 'guitar', 'clean', { volume: 0.7 }), 'delay', { time: 3, feedback: 0.3 }, 0.2);
    return d.done();
  },
  acoustic(kit) {
    const d = new Demo(kit, 96);
    // Cuatro acordes rasgueados, para cantar encima: los mismos músicos que en «Músicos de sesión».
    const options = { ...SESSION_DEFAULTS, ...styleOptions('folk'), root: 0, complexity: 0.3, fills: false };
    const chords = styleChords(options, 64);
    const band = playSession(options, ['kick', 'snare', 'perc', 'bass', 'chords'], chords, 64);
    const plain = (notes: readonly PatternNote[] = []) => notes.map(({ start, length, note, velocity }) => ({ start, length, note, velocity }));
    d.notes(d.channel('Kick', 'drum', 'cajon', { volume: 0.65 }), plain(band.kick));
    d.notes(d.channel('Snare', 'drum', 'brush', { volume: 0.5 }), plain(band.snare));
    d.notes(d.channel('Tambourine', 'drum', 'tambourine', { volume: 0.3 }), plain(band.perc));
    d.notes(d.channel('Bass', 'guitar', 'fingerBass', { volume: 0.85 }), plain(band.bass));
    const guitar = d.channel('Guitar', 'guitar', 'strummer', { volume: 0.62 });
    d.effect(guitar, 'reverb', { size: 0.4, seconds: 1.2 }, 0.2);
    d.notes(guitar, plain(band.chords));
    // Puesto en la canción, con sus acordes a la vista: los siguen el generador de melodías y los músicos.
    d.arrange({ pattern: 1, steps: 64 });
    d.chords(chords.map((c) => [c.start, c.name]));
    d.effect(d.channel('Voice', 'voice', 'pop', { volume: 0.7 }), 'reverb', { size: 0.5, seconds: 1.6 }, 0.2);
    return d.done();
  },
  rock(kit) {
    const d = new Demo(kit, 126);
    const options = { ...SESSION_DEFAULTS, ...styleOptions('rock'), root: 4, complexity: 0.3, fills: false };
    const chords = styleChords(options, 64);
    const band = playSession(options, ['kick', 'snare', 'hat', 'bass', 'chords'], chords, 64);
    const plain = (notes: readonly PatternNote[] = []) => notes.map(({ start, length, note, velocity }) => ({ start, length, note, velocity }));
    d.notes(d.channel('Kick', 'kick', 'k707', { volume: 0.75 }), plain(band.kick));
    d.notes(d.channel('Snare', 'drum', 'fatSnare', { volume: 0.62 }), plain(band.snare));
    d.notes(d.channel('Hat', 'sample', 'Hat', { volume: 0.4 }), plain(band.hat));
    d.notes(d.channel('Bass', 'guitar', 'pickBass', { volume: 0.7 }), plain(band.bass));
    d.notes(d.channel('Rhythm guitar', 'guitar', 'rock', { volume: 0.5 }), plain(band.chords));
    d.channel('Lead guitar', 'guitar', 'lead', { volume: 0.6 });
    d.arrange({ pattern: 1, steps: 64 });
    d.chords(chords.map((c) => [c.start, c.name]));
    // Para la guitarra de quien toca: solo falta elegir su entrada en esta pista.
    d.track('Guitar in', 'pluggedGuitar');
    return d.done();
  },
  chiptune(kit) {
    const d = new Demo(kit, 150);
    d.notes(d.channel('Kick', 'drum', 'chipKick', { volume: 0.7 }), hits([0, 6, 8], 1));
    const snare = d.channel('Snare', 'drum', 'chipSnare', { volume: 0.55 });
    d.notes(snare, hits([4, 12], 1));
    const hat = d.channel('Hat', 'drum', 'chipHat', { volume: 0.4 });
    d.notes(hat, hits([0, 2, 4, 6, 8, 10, 12, 14], 1, 0.6));
    // El ruido de aquellos chips salía a saltos.
    for (const noise of [snare, hat]) d.effect(noise, 'crusher', { bits: 4, sampling: 14000 });
    d.notes(d.channel('Bass', 'trio', 'chipBass', { volume: 0.7 }), line('A3:2 A4:2 A3:2 A4:2 F3:2 F4:2 G3:2 G4:2'));
    // Un acorde en un solo canal, nota a nota y muy deprisa: como cuando solo había tres.
    d.notes(d.channel('Arp', 'trio', 'chipSquare', { volume: 0.4, arpeggio: { mode: 'up', time: 0.5, gate: 1 } }), line('A5.C6.E6:8 F5.A5.C6:4 G5.B5.D6:4'));
    d.effect(d.channel('Lead', 'trio', 'chipThin', { volume: 0.55 }), 'delay', { time: 3, feedback: 0.3 }, 0.2);
    return d.done();
  },
  podcast(kit) {
    const d = new Demo(kit, 120);
    // Sin ritmo: las voces ya tratadas, y la música que baja cuando habla cualquiera de las dos.
    const voices = [d.empty('Voice'), d.empty('Guest')];
    const music = d.empty('Music');
    for (const voice of voices) d.chain(voice, 'speech');
    d.effect(music, 'compressor', { ...EFFECT_PRESETS.compressor.pump.underVoice, sidechain: d.bus('Voices', voices) });
    d.open({ id: 'playlist', left: 420, top: 8, width: 0 });
    return d.done();
  },
};
export const buildTemplate = (id: TemplateId, kit: readonly string[]): ProjectState => TEMPLATE_BUILDERS[id](kit);
