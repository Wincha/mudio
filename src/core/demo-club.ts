import { Demo, FOUR, hits, line, OFFBEATS, perBar, type Note } from './demo-builder.ts';
import type { ProjectState } from './project-state.ts';

// Canciones de fábrica de pista: house, tribal, techno, hard trance y makina de varias maneras. Originales de mudio. Cada
// una se escribe por capas (`layer`) y se monta diciendo qué capas suenan en cada parte (`part`).

const EIGHTHS = [0, 2, 4, 6, 8, 10, 12, 14];
const SIXTEENTHS = Array.from({ length: 16 }, (_, i) => i);

/** Lo que dice cada compás, dando la vuelta hasta llenarlos. */
const loop = <T>(what: readonly T[], bars: number): T[] => Array.from({ length: bars }, (_, i) => what[i % what.length]);
/** Una melodía de `long` compases, repetida hasta llenar los que haya. */
const again = (text: string, long: number, bars: number, shift = 0, velocity?: number): Note[] =>
  Array.from({ length: Math.ceil(bars / long) }, (_, i) => line(text, i * long * 16, shift, velocity)).flat().filter((n) => n.start < bars * 16);
/** Un dibujo de golpes de varios compases, cada uno con su nota y su fuerza: `paso:nota:fuerza`, de 1 a 9. */
const beats = (bars: readonly string[], count: number): Note[] => loop(bars, count).flatMap((bar, i) =>
  bar.split(' ').filter(Boolean).map((b) => {
    const [step, note = '0', force = '7'] = b.split(':');
    return { start: i * 16 + Number(step), length: 0, note: 60 + Number(note), velocity: Number(force) / 10 };
  }));
/** Un redoble que crece y se dobla al final. */
const roll = (bars: number, from = 0): Note[] => {
  const steps = bars * 16;
  const at: number[] = [];
  for (let s = 0; s < steps; s += s < steps / 2 ? 2 : s < steps - 8 ? 1 : 0.5) at.push(s);
  return at.map((s) => ({ start: from + s, length: 0, note: 60 + Math.floor((s / steps) * 5), velocity: 0.25 + 0.6 * (s / steps) }));
};

/** Una canción por capas. */
class Club extends Demo {
  private readonly layers = new Map<string, (bars: number) => void>();
  private readonly order: { pattern: number; steps: number }[] = [];
  private readonly made = new Map<string, { pattern: number; steps: number }>();

  /** Lo que toca un canal en una parte de esos compases. */
  layer(name: string, channel: number, notes: (bars: number) => Note[]): void {
    this.layers.set(name, (bars) => this.notes(channel, notes(bars)));
  }
  /** Una parte de la canción con esas capas. Con un nombre que ya salió, es la misma otra vez. */
  part(name: string, bars = 0, layers = ''): void {
    let part = this.made.get(name);
    if (!part) {
      const steps = bars * 16;
      part = { pattern: this.pattern(name, steps), steps };
      this.made.set(name, part);
      for (const layer of layers.split(' ').filter(Boolean)) {
        const play = this.layers.get(layer);
        if (!play) throw new Error(`No hay ninguna capa ${layer}`);
        play(bars);
      }
    }
    this.order.push(part);
  }
  finish(): ProjectState {
    this.arrange(...this.order);
    return this.done();
  }
  /** Se aparta cuando suena el bombo. */
  duck(channel: number, kick: number, ratio = 6): void {
    this.effect(channel, 'compressor', { threshold: -34, ratio, attack: 0.002, release: 0.14, knee: 4, makeup: 2, sidechain: this.trackOf(kick) });
  }
}

/** House de terraza: acordes de novena a contratiempo, bajo que contesta y un vibráfono. */
function terrace(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 124);
  d.song({ swing: 0.18 });
  const kick = d.channel('Kick', 'kick', 'house', { volume: 0.72 });
  const clap = d.channel('Clap', 'drum', 'clap909', { volume: 0.6 });
  const hat = d.channel('Hat', 'drum', 'closed909', { volume: 0.66 });
  const open = d.channel('Open hat', 'drum', 'open909', { volume: 0.56 });
  const conga = d.channel('Conga', 'drum', 'conga', { volume: 0.6 });
  const bass = d.channel('Bass', 'trio', 'garage', { volume: 0.72 });
  const keys = d.channel('Keys', 'trio', 'house', { volume: 0.5 });
  const pad = d.channel('Pad', 'wave', 'aurora', { volume: 0.42 });
  const vibes = d.channel('Vibes', 'fm', 'vibraphone', { volume: 0.6 });
  d.duck(bass, kick, 4);
  d.duck(pad, kick);
  d.effect(clap, 'reverb', { size: 0.4, seconds: 0.9, lowCut: 400 }, 0.18);
  d.effect(keys, 'delay', { time: 3, feedback: 0.35 }, 0.18);
  d.effect(keys, 'reverb', { size: 0.5, seconds: 1.4, lowCut: 250 }, 0.2);
  d.effect(vibes, 'delay', { time: 6, feedback: 0.4 }, 0.25);
  d.effect(vibes, 'reverb', { size: 0.7, seconds: 2.4 }, 0.25);
  d.master('club');

  const chords = ['G4.B4.C5.E5', 'F#4.A4.C5.E5', 'E4.G4.A4.C5', 'D4.G4.B4.D5'];
  const roots = ['A2', 'D2', 'F2', 'E2'];
  d.layer('kick', kick, (bars) => hits(FOUR, bars));
  d.layer('clap', clap, (bars) => hits([4, 12], bars, 0.75));
  d.layer('hat', hat, (bars) => beats(['0::3 1::2 3::5 4::3 5::2 7::5 8::3 9::2 11::5 12::3 13::2 15::6'], bars));
  d.layer('open', open, (bars) => hits(OFFBEATS, bars, 0.65));
  d.layer('conga', conga, (bars) => beats(['3:0:5 6:-5:6 7:0:3 10:0:6 14:-5:5', '2:0:4 3:0:5 6:-5:6 9:3:4 10:0:6 13:0:3 14:-5:6 15:0:4'], bars));
  d.layer('bass', bass, (bars) => perBar(loop(roots, bars), (r, at) => [
    ...line(`${r}:2 -:1 ${r}:1 -:2 ${r}:1`, at), ...line(`${r}:1 -:2 ${r}:2`, at + 7, 12, 0.6), ...line(`${r}:1 ${r}:1`, at + 13, 7, 0.55),
  ]));
  d.layer('keys', keys, (bars) => perBar(loop(chords, bars), (c, at) => line(`-:3 ${c}:1 -:2 ${c}:2 -:3 ${c}:1 -:2 ${c}:2`, at, 0, 0.62)));
  d.layer('pad', pad, (bars) => perBar(loop(chords, bars), (c, at) => line(`${c}:16`, at, 0, 0.55)));
  d.layer('vibes', vibes, (bars) => again(
    'E5:3 G5:3 B5:2 A5:4 G5:4 | F#5:3 A5:3 E5:2 -:2 D5:2 E5:4 | C5:3 E5:3 G5:2 A5:4 G5:2 E5:2 | D5:6 B4:2 D5:4 -:4'
    + ' | E5:3 G5:3 B5:2 C6:4 B5:4 | A5:3 F#5:3 E5:2 -:2 F#5:2 A5:4 | G5:3 E5:3 C5:2 E5:4 G5:4 | B5:6 A5:2 G5:4 E5:4', 8, bars, 0, 0.6));

  d.part('Intro', 8, 'kick hat conga');
  d.part('Bass', 8, 'kick hat conga clap bass');
  d.part('Groove', 8, 'kick hat open conga clap bass keys');
  d.part('Break', 8, 'pad vibes keys conga');
  d.part('Drop', 16, 'kick hat open conga clap bass keys pad vibes');
  d.part('Groove');
  d.part('Outro', 8, 'kick hat open conga');
  return d.finish();
}

/** Tribal house: congas, toms y claves que se contestan sobre un bajo quieto, con una marimba. */
function nightDrums(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 126);
  d.song({ swing: 0.12 });
  const kick = d.channel('Kick', 'kick', 'tech', { volume: 0.72 });
  const conga = d.channel('Conga', 'drum', 'conga', { volume: 0.66 });
  const tom = d.channel('Tom', 'drum', 'tom808', { volume: 0.6 });
  const low = d.channel('Low tom', 'drum', 'floorTom', { volume: 0.55 });
  const clave = d.channel('Clave', 'drum', 'clave', { volume: 0.5 });
  const wood = d.channel('Wood', 'drum', 'woodblock', { volume: 0.58 });
  const shaker = d.channel('Shaker', 'drum', 'shaker', { volume: 0.55 });
  const open = d.channel('Open hat', 'drum', 'open909', { volume: 0.52 });
  const clap = d.channel('Clap', 'drum', 'crowd', { volume: 0.5 });
  const bass = d.channel('Bass', 'trio', 'sub', { volume: 0.75 });
  const marimba = d.channel('Marimba', 'fm', 'marimba', { volume: 0.68 });
  const stab = d.channel('Stab', 'trio', 'stab', { volume: 0.5 });
  d.duck(bass, kick, 5);
  for (const c of [conga, wood, clave]) d.effect(c, 'reverb', { size: 0.35, seconds: 0.8, lowCut: 300 }, 0.18);
  d.effect(marimba, 'delay', { time: 3, feedback: 0.4 }, 0.25);
  d.effect(stab, 'delay', { time: 6, feedback: 0.55 }, 0.35);
  d.effect(stab, 'reverb', { size: 0.8, seconds: 2.8, lowCut: 300 }, 0.3);
  d.master('club');

  d.layer('kick', kick, (bars) => hits(FOUR, bars));
  d.layer('conga', conga, (bars) => beats([
    '0:0:4 2:-5:7 3:0:5 5:3:4 6:-5:8 8:0:4 10:0:7 11:0:5 13:3:5 14:-5:8', '0:0:4 2:-5:7 3:0:5 6:-5:8 7:-5:5 9:3:4 10:0:7 12:0:5 13:0:6 14:3:8 15:3:5',
  ], bars));
  d.layer('tom', tom, (bars) => beats(['3:0:6 6:0:7 11:-3:7', '3:0:6 6:0:7 9:4:5 11:0:6 13:-3:7 14:-3:8'], bars));
  d.layer('low', low, (bars) => beats(['7:0:7 15:0:5', '7:0:7 10:-2:6', '7:0:7 15:0:5', '4:3:6 6:3:6 8:0:7 10:0:7 12:-3:8 14:-3:8'], bars));
  d.layer('clave', clave, (bars) => beats(['0::6 3::6 6::7', '2::6 4::7'].map((b) => b), bars));
  d.layer('wood', wood, (bars) => beats(['2:0:5 5:5:4 8:0:5 13:5:5', '1:5:4 4:0:5 10:0:6 11:5:4 14:0:5'], bars));
  d.layer('shaker', shaker, (bars) => SIXTEENTHS.flatMap((s) => hits([s], bars, s % 4 === 2 ? 0.8 : s % 2 ? 0.3 : 0.5)));
  d.layer('open', open, (bars) => hits(OFFBEATS, bars, 0.6));
  d.layer('clap', clap, (bars) => hits([4, 12], bars, 0.6));
  d.layer('bass', bass, (bars) => again('-:2 D3:2 -:2 D3:1 D3:1 -:2 D3:2 -:2 F3:2 | -:2 D3:2 -:2 D3:1 C3:1 -:2 D3:2 -:2 A2:2', 2, bars));
  d.layer('marimba', marimba, (bars) => again(
    'D5:2 -:1 F5:1 A5:2 G5:1 F5:1 -:2 D5:2 C5:2 D5:2 | -:2 A4:1 C5:1 D5:2 F5:2 G5:3 F5:1 D5:4'
    + ' | D5:2 -:1 F5:1 A5:2 C6:1 A5:1 -:2 G5:2 F5:2 G5:2 | A5:3 G5:1 F5:2 D5:2 C5:3 A4:1 D5:4', 4, bars, 0, 0.6));
  d.layer('stab', stab, (bars) => perBar(loop(['D4.F4.A4.C5', '', 'C4.F4.G4.A#4', ''], bars), (c, at) => (c ? line(`-:3 ${c}:2`, at, 0, 0.6) : [])));

  d.part('Intro', 8, 'kick shaker clave');
  d.part('Skins', 8, 'kick shaker clave conga wood');
  d.part('Tribe', 8, 'kick shaker clave conga wood tom low bass open');
  d.part('Marimba', 8, 'kick shaker clave conga clap bass open marimba');
  d.part('Break', 8, 'conga tom low marimba stab');
  d.part('Drop', 16, 'kick shaker clave conga wood tom low clap bass open marimba stab');
  d.part('Tribe');
  d.part('Intro');
  return d.finish();
}

/** Techno de sótano: bombo con su retumbar, un acorde perdido en el eco y charles que no paran. */
function basement(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 133);
  const kick = d.channel('Kick', 'kick', 'warehouse', { volume: 0.72 });
  const rumble = d.channel('Rumble', 'trio', 'sub', { volume: 0.6 });
  const hat = d.channel('Hat', 'drum', 'closed909', { volume: 0.56 });
  const open = d.channel('Open hat', 'drum', 'open909', { volume: 0.5 });
  const ride = d.channel('Ride', 'drum', 'ride', { volume: 0.38 });
  const clap = d.channel('Clap', 'drum', 'clap909', { volume: 0.55 });
  const zap = d.channel('Zap', 'drum', 'zap', { volume: 0.48 });
  const stab = d.channel('Stab', 'trio', 'stab', { volume: 0.48 });
  const acid = d.channel('Acid', 'trio', 'makinaAcid1', { volume: 0.42 });
  const drone = d.channel('Drone', 'wave', 'abyss', { volume: 0.4 });
  d.effect(rumble, 'distortion', { drive: 12, output: -6, tone: 500 });
  d.effect(rumble, 'reverb', { size: 0.6, seconds: 1.2, highCut: 400 }, 0.35);
  d.duck(rumble, kick, 12);
  d.duck(drone, kick, 8);
  d.effect(clap, 'reverb', { size: 0.7, seconds: 1.8, lowCut: 500 }, 0.28);
  d.effect(stab, 'delay', { time: 3, feedback: 0.6 }, 0.4);
  d.effect(stab, 'reverb', { size: 0.9, seconds: 3.6, lowCut: 300 }, 0.35);
  // El corte del ácido se abre y se cierra cada cuatro compases.
  d.effect(acid, 'controller', { level: 0, base: 0.5, lfo: 0.5, cycle: 7 });
  d.follow(acid, 0, d.target(acid, 'synth.cutoff'), 0.3, 0.62);
  d.effect(acid, 'delay', { time: 3, feedback: 0.3 }, 0.18);
  d.master('club');

  d.layer('kick', kick, (bars) => hits(FOUR, bars));
  d.layer('rumble', rumble, (bars) => perBar(loop(['F2', 'F2', 'F2', 'D#2'], bars), (r, at) => FOUR.flatMap((s) => line(`-:1 ${r}:1 ${r}:1 ${r}:1`, at + s, 0, 0.8))));
  d.layer('hat', hat, (bars) => SIXTEENTHS.flatMap((s) => hits([s], bars, s % 4 === 2 ? 0.7 : s % 2 ? 0.45 : 0.28)));
  d.layer('open', open, (bars) => hits(OFFBEATS, bars, 0.7));
  d.layer('ride', ride, (bars) => hits(EIGHTHS, bars, 0.55));
  d.layer('clap', clap, (bars) => hits([4, 12], bars, 0.7));
  d.layer('zap', zap, (bars) => beats(['', '11:0:5', '', '3:7:4 14:0:6'], bars));
  d.layer('stab', stab, (bars) => perBar(loop(['F4.G#4.C5.D#5', 'F4.G#4.C5.D#5', 'F4.G#4.C5.D#5', 'D#4.G4.A#4.D5'], bars), (c, at) => line(`-:3 ${c}:1 -:6 ${c}:1`, at, 0, 0.6)));
  d.layer('acid', acid, (bars) => again('F3:1 F3:1 -:1 F4:1 F3:1 -:1 G#3:1 F3:1 D#4:1 -:1 F3:1 F3:1 C4:1 -:1 F3:1 D#3:1', 1, bars, 0, 0.6));
  d.layer('drone', drone, (bars) => perBar(loop(['F3.C4', '', 'F3.C#4', ''], bars), (c, at) => (c ? line(`${c}:32`, at, 0, 0.5) : [])));

  d.part('Intro', 8, 'kick hat drone');
  d.part('Rumble', 8, 'kick rumble hat open');
  d.part('Stab', 8, 'kick rumble hat open clap stab zap');
  d.part('Acid', 16, 'kick rumble hat open clap stab zap acid');
  d.part('Break', 8, 'drone stab acid zap');
  d.part('Peak', 16, 'kick rumble hat open ride clap stab zap acid drone');
  d.part('Rumble');
  d.part('Intro');
  return d.finish();
}

/** Tribal techno: tambores de tres contra cuatro y una flauta en modo frigio. */
function ritual(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 136);
  const kick = d.channel('Kick', 'kick', 'direct', { volume: 0.7 });
  const low = d.channel('Low drum', 'drum', 'floorTom', { volume: 0.62 });
  const mid = d.channel('Drum', 'drum', 'tom808', { volume: 0.55 });
  const high = d.channel('Conga', 'drum', 'conga', { volume: 0.55 });
  const wood = d.channel('Wood', 'drum', 'woodblock', { volume: 0.55 });
  const shaker = d.channel('Shaker', 'drum', 'shaker', { volume: 0.5 });
  const tambourine = d.channel('Tambourine', 'drum', 'tambourine', { volume: 0.48 });
  const clap = d.channel('Clap', 'drum', 'clap909', { volume: 0.5 });
  const bass = d.channel('Bass', 'trio', 'rubber', { volume: 0.62 });
  const flute = d.channel('Flute', 'fm', 'flute', { volume: 0.55 });
  const gong = d.channel('Gong', 'fm', 'gong', { volume: 0.55 });
  const drone = d.channel('Drone', 'wave', 'drift', { volume: 0.46 });
  d.duck(bass, kick, 8);
  d.duck(drone, kick, 6);
  for (const c of [low, mid, high]) d.effect(c, 'reverb', { size: 0.6, seconds: 1.4, lowCut: 120 }, 0.2);
  d.effect(flute, 'delay', { time: 6, feedback: 0.45 }, 0.3);
  d.effect(flute, 'reverb', { size: 0.95, seconds: 4 }, 0.35);
  d.effect(gong, 'reverb', { size: 1, seconds: 5 }, 0.4);
  d.master('club');

  // Tres contra cuatro: el dibujo tarda tres compases en volver a caer en el uno.
  const threes = (bars: number) => Array.from({ length: Math.ceil((bars * 16) / 6) }, (_, i) => i * 6);
  d.layer('kick', kick, (bars) => hits(FOUR, bars));
  d.layer('low', low, (bars) => beats(['0:0:8 6:0:6 11:-3:7 14:0:6', '3:0:7 6:0:6 8:-3:8 14:0:7'], bars));
  d.layer('mid', mid, (bars) => threes(bars).flatMap((s, i) => [
    { start: s, length: 0, note: 60 + (i % 3) * 3, velocity: 0.7 }, { start: s + 4, length: 0, note: 60, velocity: 0.45 },
  ]).filter((n) => n.start < bars * 16));
  d.layer('high', high, (bars) => beats(['2:0:6 3:0:4 5:4:5 7:0:6 10:0:6 13:4:7 15:0:4', '2:0:6 4:4:4 5:4:6 9:0:5 10:0:7 12:-4:6 14:4:7'], bars));
  d.layer('wood', wood, (bars) => beats(['0:0:5 3:0:4 6:5:6 10:0:5 12:5:5'], bars));
  d.layer('shaker', shaker, (bars) => SIXTEENTHS.flatMap((s) => hits([s], bars, s % 4 === 2 ? 0.75 : 0.35)));
  d.layer('tambourine', tambourine, (bars) => hits([4, 12], bars, 0.7));
  d.layer('clap', clap, (bars) => hits([4, 12], bars, 0.6));
  d.layer('bass', bass, (bars) => again('-:1 E3:1 E3:1 E3:1 -:1 E3:1 F3:1 E3:1 -:1 E3:1 E3:1 E3:1 -:1 E3:1 D3:1 E3:1', 1, bars));
  d.layer('flute', flute, (bars) => again(
    'E5:6 F5:1 E5:1 D5:2 E5:6 | G#5:3 A5:1 B5:4 A5:2 G#5:2 F5:4 | E5:6 F5:2 G#5:2 F5:2 E5:4 | D5:3 F5:1 E5:12'
    + ' | B5:6 C6:1 B5:1 A5:2 G#5:6 | A5:2 G#5:2 F5:2 E5:2 F5:4 G#5:4 | B5:4 A5:2 G#5:2 F5:4 D5:4 | E5:14 -:2', 8, bars, 0, 0.6));
  d.layer('gong', gong, (bars) => beats(['0:-12:6', '', '', '', '0:-13:6', '', '', ''], bars).map((n) => ({ ...n, length: 24 })));
  d.layer('drone', drone, (bars) => perBar(loop(['E3.B3', '', '', '', 'E3.C4', '', '', ''], bars), (c, at) => (c ? line(`${c}:64`, at, 0, 0.5) : [])));

  d.part('Intro', 8, 'low wood drone gong');
  d.part('Drums', 8, 'kick low mid shaker wood');
  d.part('Bass', 8, 'kick low mid high shaker wood bass tambourine');
  d.part('Flute', 16, 'kick low mid shaker clap bass flute drone tambourine');
  d.part('Break', 8, 'drone flute low gong');
  d.part('Ritual', 16, 'kick low mid high shaker wood clap bass flute drone tambourine gong');
  d.part('Drums');
  return d.finish();
}

/** Lo que llevan todas las de makina: bombo a negras, bajo a contratiempo, palmas, charles y sus redobles. */
function makinaBand(d: Club, { kick, bass }: { kick: string; bass: string }, roots: readonly string[]) {
  const drum = d.channel('Kick', 'kick', kick, { volume: 0.74 });
  const low = d.channel('Bass', 'trio', bass, { volume: 0.72 });
  const clap = d.channel('Clap', 'drum', 'makinaClap1', { volume: 0.66 });
  const hat = d.channel('Hat', 'drum', 'closed909', { volume: 0.62 });
  const open = d.channel('Open hat', 'drum', 'open909', { volume: 0.55 });
  const snare = d.channel('Snare', 'drum', 'makinaSnare1', { volume: 0.5 });
  const crash = d.channel('Crash', 'drum', 'crash', { volume: 0.5 });
  const riser = d.channel('Riser', 'trio', 'riser', { volume: 0.28 });
  d.duck(low, drum, 4);
  d.effect(clap, 'reverb', { size: 0.4, seconds: 0.9, lowCut: 400 }, 0.16);
  d.effect(snare, 'reverb', { size: 0.5, seconds: 1.1, lowCut: 300 }, 0.2);
  d.layer('kick', drum, (bars) => hits(FOUR, bars));
  // El último compás, sin los dos últimos golpes: deja sitio a lo que entra.
  d.layer('kickStop', drum, (bars) => hits(FOUR, bars).filter((n) => n.start < bars * 16 - 8));
  d.layer('bass', low, (bars) => perBar(loop(roots, bars), (r, at) => OFFBEATS.flatMap((s) => line(`${r}:2`, at + s, 0, 0.8))));
  d.layer('gallop', low, (bars) => perBar(loop(roots, bars), (r, at) => FOUR.flatMap((s) => line(`-:1 ${r}:1 ${r}:1 ${r}:1`, at + s, 0, 0.75))));
  d.layer('clap', clap, (bars) => hits([4, 12], bars, 0.75));
  d.layer('hat', hat, (bars) => hits([1, 3, 5, 7, 9, 11, 13, 15], bars, 0.4));
  d.layer('open', open, (bars) => hits(OFFBEATS, bars, 0.75));
  d.layer('roll', snare, (bars) => roll(Math.min(4, bars), Math.max(0, bars - 4) * 16));
  d.layer('fill', snare, (bars) => beats(['12:0:6 13:0:5 14:2:7 15:4:8'], 1).map((n) => ({ ...n, start: n.start + (bars - 1) * 16 })));
  d.layer('crash', crash, () => [{ start: 0, length: 0, note: 60, velocity: 0.8 }]);
  d.layer('riser', riser, (bars) => [{ start: (bars - 4) * 16, length: 62, note: 60, velocity: 0.7 }]);
  return { drum, low };
}

/** Makina melódica: la melodía primero sola, con su redoble, y después con todo. */
function highway(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 158);
  const roots = ['A2', 'F2', 'C3', 'G2', 'A2', 'F2', 'G2', 'E2'];
  const { drum } = makinaBand(d, { kick: 'makinaKick1', bass: 'makinaBass1' }, roots);
  const lead = d.channel('Lead', 'trio', 'makinaLead1', { volume: 0.5 });
  const second = d.channel('Second', 'wave', 'hyper', { volume: 0.48 });
  const stab = d.channel('Stab', 'trio', 'makinaStab1', { volume: 0.54 });
  const pad = d.channel('Pad', 'trio', 'strings', { volume: 0.4 });
  d.duck(pad, drum, 5);
  for (const c of [lead, second]) {
    d.effect(c, 'delay', { time: 3, feedback: 0.35 }, 0.2);
    d.effect(c, 'reverb', { size: 0.7, seconds: 2, lowCut: 250 }, 0.2);
  }
  d.effect(stab, 'reverb', { size: 0.5, seconds: 1.2, lowCut: 300 }, 0.18);
  d.master('loudest', 3);

  const melody = 'A5:2 E5:2 A5:2 B5:2 C6:4 B5:2 A5:2 | A5:2 F5:2 A5:2 C6:2 B5:4 A5:2 G5:2 | G5:2 E5:2 G5:2 A5:2 B5:4 C6:2 D6:2 | B5:6 G5:2 D5:2 G5:2 A5:2 B5:2'
    + ' | C6:2 C6:2 E6:4 D6:2 C6:2 B5:2 A5:2 | A5:2 A5:2 C6:4 B5:2 A5:2 G5:2 F5:2 | G5:2 A5:2 B5:2 G5:2 D6:4 B5:2 D6:2 | C6:2 B5:2 G#5:4 E5:4 G#5:2 B5:2';
  const chords = ['A4.C5.E5', 'F4.A4.C5', 'G4.C5.E5', 'G4.B4.D5', 'A4.C5.E5', 'F4.A4.C5', 'G4.B4.D5', 'E4.G#4.B4'];
  d.layer('lead', lead, (bars) => again(melody, 8, bars, 0, 0.75));
  d.layer('second', second, (bars) => again(melody, 8, bars, -12, 0.6));
  d.layer('pad', pad, (bars) => perBar(loop(chords, bars), (c, at) => line(`${c}:16`, at, 0, 0.6)));
  d.layer('stab', stab, (bars) => perBar(loop(roots, bars), (r, at) => line(`-:3 ${r}:1 -:2 ${r}:1 -:3 ${r}:1 -:2 ${r}:2`, at, 24, 0.65)));

  d.part('Intro', 8, 'kick open crash');
  d.part('Bass', 8, 'kick open hat clap bass stab fill crash');
  d.part('Melody', 8, 'lead pad');
  d.part('Build', 8, 'lead pad roll riser');
  d.part('Drop', 16, 'kick open hat clap bass lead second stab crash fill');
  d.part('Bridge', 8, 'kickStop open gallop stab fill crash');
  d.part('Build');
  d.part('Drop');
  d.part('Bass');
  return d.finish();
}

/** Makina de rayadas: el hoover lleva la voz, con preguntas y respuestas. */
function scratched(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 165);
  const roots = ['E2', 'E2', 'G2', 'D2', 'E2', 'E2', 'C2', 'D2'];
  makinaBand(d, { kick: 'makinaKick2', bass: 'makinaBass2' }, roots);
  const hoover = d.channel('Hoover', 'trio', 'makinaHoover1', { volume: 0.5 });
  const answer = d.channel('Answer', 'wave', 'screech', { volume: 0.56 });
  const stab = d.channel('Stab', 'trio', 'makinaStab2', { volume: 0.42 });
  const siren = d.channel('Siren', 'trio', 'siren', { volume: 0.25 });
  d.effect(hoover, 'delay', { time: 2, feedback: 0.25 }, 0.12);
  d.effect(hoover, 'reverb', { size: 0.5, seconds: 1.3, lowCut: 250 }, 0.18);
  d.effect(answer, 'delay', { time: 3, feedback: 0.35 }, 0.2);
  d.effect(siren, 'reverb', { size: 0.9, seconds: 3 }, 0.4);
  d.master('loudest', 3);

  d.layer('hoover', hoover, (bars) => again(
    'E5:2 -:1 E5:1 G5:2 E5:2 D5:2 E5:2 B4:2 D5:2 | E5:2 -:1 E5:1 A5:2 G5:2 F#5:2 D5:2 E5:4 | G5:2 -:1 G5:1 B5:2 G5:2 F#5:2 G5:2 D5:2 E5:2 | F#5:3 E5:3 D5:2 F#5:4 A5:4'
    + ' | E5:2 -:1 E5:1 G5:2 E5:2 D5:2 E5:2 B4:2 D5:2 | E5:2 -:1 E5:1 A5:2 G5:2 F#5:2 G5:2 A5:2 B5:2 | C6:3 B5:3 G5:2 E5:4 G5:4 | A5:3 F#5:3 D5:2 E5:8', 8, bars, 0, 0.75));
  d.layer('answer', answer, (bars) => again('-:12 E5:1 G5:1 B5:2 | -:12 A5:1 G5:1 E5:2 | -:16 | -:8 D5:1 F#5:1 A5:1 D6:5', 4, bars, 0, 0.6));
  d.layer('stab', stab, (bars) => perBar(loop(roots, bars), (r, at) => line(`${r}:1 -:2 ${r}:1 -:2 ${r}:1 -:1 ${r}:1 -:2 ${r}:1 -:2 ${r}:2`, at, 24, 0.6)));
  d.layer('siren', siren, (bars) => line('E5:64', (bars - 4) * 16, 0, 0.6));

  d.part('Intro', 8, 'kick open hat crash');
  d.part('Stab', 8, 'kick open hat clap bass stab crash fill');
  d.part('Break', 8, 'hoover siren roll riser');
  d.part('Drop', 16, 'kick open hat clap bass hoover crash fill');
  d.part('Answer', 8, 'kick open clap gallop stab answer crash fill');
  d.part('Break');
  d.part('Full', 16, 'kick open hat clap bass hoover answer stab crash fill');
  d.part('Intro');
  return d.finish();
}

/** Makina ácida: dos líneas de ácido que se cruzan, con el corte moviéndose solo. */
function corrosive(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 162);
  const roots = ['D2', 'D2', 'D2', 'F2', 'D2', 'D2', 'A#1', 'C2'];
  makinaBand(d, { kick: 'makinaKick3', bass: 'makinaBass3' }, roots);
  const acid = d.channel('Acid', 'trio', 'makinaAcid2', { volume: 0.46 });
  const high = d.channel('Acid 2', 'trio', 'squelch303', { volume: 0.34 });
  const stab = d.channel('Stab', 'trio', 'makinaStab3', { volume: 0.52 });
  const pad = d.channel('Pad', 'wave', 'choir', { volume: 0.36 });
  d.effect(acid, 'controller', { level: 0, base: 0.5, lfo: 0.5, cycle: 7 });
  d.follow(acid, 0, d.target(acid, 'synth.cutoff'), 0.32, 0.72);
  d.effect(acid, 'delay', { time: 3, feedback: 0.3 }, 0.15);
  d.effect(high, 'distortion', { drive: 14, output: -8 });
  d.effect(high, 'delay', { time: 3, feedback: 0.45 }, 0.25);
  d.effect(pad, 'reverb', { size: 0.9, seconds: 3.5 }, 0.35);
  d.master('loudest', 3);

  d.layer('acid', acid, (bars) => again(
    'D3:1 D3:1 D4:1 D3:1 F3:1 D3:1 C4:1 D3:1 G#3:2 A3:1 D3:1 F3:1 D4:1 C3:1 D3:1 | D3:1 D4:1 D3:1 F3:1 D3:1 A3:1 G#3:1 G3:1 F3:2 D3:1 D4:1 C4:1 A3:1 F3:1 C3:1', 2, bars, 0, 0.7));
  d.layer('high', high, (bars) => again('-:2 D5:1 F5:1 -:1 D5:1 C5:2 -:2 A4:1 C5:1 D5:4 | -:2 D5:1 F5:1 -:1 G5:1 G#5:2 A5:2 G5:1 F5:1 D5:4', 2, bars, 0, 0.6));
  d.layer('stab', stab, (bars) => perBar(loop(roots, bars), (r, at) => line(`-:2 ${r}:1 -:3 ${r}:1 -:3 ${r}:1 -:3 ${r}:1`, at, 24, 0.6)));
  d.layer('pad', pad, (bars) => perBar(loop(['D4.F4.A4', '', 'A#3.D4.F4', 'C4.E4.G4'], bars), (c, at) => (c ? line(`${c}:16`, at, 0, 0.55) : line('D4.F4.A4:16', at, 0, 0.55))));

  d.part('Intro', 8, 'kick open acid crash');
  d.part('Acid', 8, 'kick open hat clap bass acid crash fill');
  d.part('Cross', 16, 'kick open hat clap bass acid high crash fill');
  d.part('Break', 8, 'pad high roll riser');
  d.part('Drop', 16, 'kick open hat clap bass acid high stab crash fill');
  d.part('Gallop', 8, 'kick open gallop stab clap crash fill');
  d.part('Break');
  d.part('Drop');
  d.part('Intro');
  return d.finish();
}

/** Makina de los noventa: piano, más despacio y con una melodía de las de cantar. */
function sunday(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 148);
  const roots = ['G2', 'D#2', 'A#2', 'F2', 'G2', 'D#2', 'C3', 'D3'];
  const { drum } = makinaBand(d, { kick: 'makinaKick4', bass: 'makinaBass4' }, roots);
  const piano = d.channel('Piano', 'trio', 'piano80', { volume: 0.55 });
  const lead = d.channel('Lead', 'trio', 'makinaLead2', { volume: 0.46 });
  const strings = d.channel('Strings', 'trio', 'strings', { volume: 0.42 });
  const bells = d.channel('Bells', 'fm', 'tubular', { volume: 0.54 });
  d.duck(strings, drum, 5);
  d.effect(piano, 'reverb', { size: 0.6, seconds: 1.8, lowCut: 200 }, 0.22);
  d.effect(lead, 'delay', { time: 3, feedback: 0.35 }, 0.22);
  d.effect(lead, 'reverb', { size: 0.7, seconds: 2.2, lowCut: 250 }, 0.22);
  d.effect(bells, 'reverb', { size: 0.9, seconds: 3.5 }, 0.35);
  d.master('loudest', 2);

  const chords = ['G4.A#4.D5', 'G4.A#4.D#5', 'F4.A#4.D5', 'F4.A4.C5', 'G4.A#4.D5', 'G4.A#4.D#5', 'G4.C5.D#5', 'F#4.A4.D5'];
  const melody = 'D5:4 G5:4 A#5:3 A5:1 G5:4 | G5:3 F5:1 D#5:4 -:2 D#5:2 F5:4 | F5:4 A#5:4 D6:3 C6:1 A#5:4 | C6:6 A5:2 F5:4 A5:4'
    + ' | A#5:4 G5:4 D6:3 C6:1 A#5:4 | A#5:3 A5:1 G5:4 -:2 G5:2 A#5:4 | C6:4 D#6:4 D6:3 C6:1 A#5:4 | A5:4 C6:4 D6:8';
  d.layer('piano', piano, (bars) => perBar(loop(chords, bars), (c, at) => line(`${c}:3 ${c}:3 ${c}:2 -:2 ${c}:2 ${c}:2 ${c}:2`, at, 0, 0.7)));
  d.layer('lead', lead, (bars) => again(melody, 8, bars, 0, 0.75));
  d.layer('strings', strings, (bars) => perBar(loop(chords, bars), (c, at) => line(`${c}:16`, at, 0, 0.6)));
  d.layer('bells', bells, (bars) => again('D6:16 | A#5:16 | D6:16 | C6:16', 4, bars, 0, 0.5));

  d.part('Intro', 8, 'kick open crash');
  d.part('Piano', 8, 'kick open clap piano bass crash fill');
  d.part('Break', 8, 'piano strings bells');
  d.part('Build', 8, 'lead strings roll riser');
  d.part('Drop', 16, 'kick open hat clap bass piano lead crash fill');
  d.part('Break');
  d.part('Build');
  d.part('Last', 16, 'kick open hat clap bass piano lead strings bells crash fill');
  d.part('Piano');
  return d.finish();
}

/** Hard trance: arpegio de semicorcheas, bajo a contratiempo y una melodía larga encima. */
function hangar(kit: readonly string[]): ProjectState {
  const d = new Club(kit, 142);
  const roots = ['F#2', 'F#2', 'D2', 'E2', 'F#2', 'F#2', 'B2', 'C#3'];
  const { drum } = makinaBand(d, { kick: 'makinaKick5', bass: 'makinaBass5' }, roots);
  const arp = d.channel('Arp', 'trio', 'trance', { volume: 0.46 });
  const lead = d.channel('Lead', 'trio', 'supersaw', { volume: 0.52 });
  const pad = d.channel('Pad', 'trio', 'clouds', { volume: 0.4 });
  d.duck(arp, drum, 4);
  d.duck(pad, drum, 8);
  d.effect(arp, 'controller', { level: 0, base: 0.5, lfo: 0.5, cycle: 8 });
  d.follow(arp, 1, d.target(arp, 'synth.cutoff'), 0.45, 0.85);
  d.effect(arp, 'delay', { time: 3, feedback: 0.4 }, 0.25);
  d.effect(lead, 'delay', { time: 6, feedback: 0.35 }, 0.2);
  d.effect(lead, 'reverb', { size: 0.85, seconds: 3, lowCut: 250 }, 0.25);
  d.effect(pad, 'reverb', { size: 0.9, seconds: 3.5 }, 0.3);
  d.master('loudest', 2);

  const chords = ['F#4 A4 C#5 F#5', 'F#4 A4 C#5 E5', 'F#4 A4 D5 F#5', 'E4 G#4 B4 E5', 'F#4 A4 C#5 F#5', 'F#4 A4 C#5 E5', 'F#4 B4 D5 F#5', 'G#4 C#5 F5 G#5'];
  d.layer('arp', arp, (bars) => perBar(loop(chords, bars), (c, at) => {
    const n = c.split(' ');
    return SIXTEENTHS.flatMap((s) => line(`${n[[0, 2, 1, 3, 2, 1, 3, 2][s % 8]]}:1`, at + s, s % 16 > 11 ? 12 : 0, s % 4 === 0 ? 0.8 : 0.6));
  }));
  d.layer('pad', pad, (bars) => perBar(loop(chords, bars), (c, at) => line(`${c.replaceAll(' ', '.')}:16`, at, 0, 0.55)));
  d.layer('lead', lead, (bars) => again(
    'C#6:6 B5:2 A5:4 F#5:4 | A5:6 B5:2 C#6:8 | D6:6 C#6:2 A5:4 F#5:4 | B5:6 A5:2 G#5:8'
    + ' | C#6:6 B5:2 A5:4 C#6:4 | E6:6 D6:2 C#6:8 | D6:4 F#6:4 E6:4 D6:4 | C#6:6 B5:2 G#5:4 F5:4', 8, bars, 0, 0.7));

  d.part('Intro', 8, 'kick open hat crash');
  d.part('Arp', 8, 'kick open hat clap bass arp crash fill');
  d.part('Break', 8, 'arp pad');
  d.part('Lead', 8, 'arp pad lead roll riser');
  d.part('Drop', 16, 'kick open hat clap bass arp lead crash fill');
  d.part('Bridge', 8, 'kickStop open gallop pad fill crash');
  d.part('Lead');
  d.part('Full', 16, 'kick open hat clap bass arp pad lead crash fill');
  d.part('Arp');
  return d.finish();
}

/** Por su nombre en `DEMOS`. */
export const CLUB = { terrace, nightDrums, basement, ritual, highway, scratched, corrosive, sunday, hangar };
