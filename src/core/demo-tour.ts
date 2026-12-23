import { Demo, FOUR, hits, line, OFFBEATS, perBar } from './demo-builder.ts';
import { LOOKS, type Look } from './dancer-looks.ts';
import { LANGUAGES } from './languages.ts';
import type { OpenWindow, ProjectState } from './project-state.ts';

// Canciones cortas, originales, para probar los instrumentos y efectos más nuevos; las tres últimas llevan además vídeo, con el
// visor abierto. Las lista `demos.ts`.

const EIGHTHS = [0, 2, 4, 6, 8, 10, 12, 14];
/** La voz, una octava más abajo de lo que se escribe: en agudo, las palabras se entienden mucho peor. */
const DOWN = -12;
const twice = <T,>(all: T[]) => [...all, ...all];

/** Todo de FM: piano de láminas, bajo con el pulgar, metales y vibráfono. */
function metro(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 104);
  d.song({ swing: 0.15 });
  const kick = d.channel('Kick', 'kick', 'k909', { volume: 0.65 });
  const snare = d.channel('Snare', 'drum', 'snare909', { volume: 0.65 });
  const hat = d.channel('Hat', 'drum', 'closed909', { volume: 0.75 });
  const bass = d.channel('Bass', 'fm', 'slap', { volume: 0.8 });
  const keys = d.channel('Keys', 'fm', 'tines', { volume: 0.7 });
  const brass = d.channel('Brass', 'fm', 'brass', { volume: 0.5 });
  const vibes = d.channel('Vibes', 'fm', 'vibraphone', { volume: 0.75 });
  d.effect(keys, 'chorus', {}, 0.45);
  d.effect(brass, 'reverb', { size: 0.5, seconds: 1.4 }, 0.2);
  d.effect(vibes, 'delay', { time: 3, feedback: 0.3 }, 0.2);
  d.effect(vibes, 'reverb', { size: 0.7, seconds: 2 }, 0.2);
  d.master('warm');

  const chords = ['F4.A4.C5.E5', 'F4.A4.B4.E5', 'E4.G4.B4.D5', 'E4.G4.C5.D5'];
  const roots = ['D3', 'G2', 'C3', 'A2'];
  const drums = (bars: number) => {
    d.notes(kick, hits([0, 7, 10], bars));
    d.notes(snare, hits([4, 12], bars));
    d.notes(hat, hits(EIGHTHS, bars, 0.6));
  };
  const comp = (bars: string[]) => d.notes(keys, perBar(bars, (c, at) => line(`${c}:3 -:3 ${c}:2 -:4 ${c}:2`, at, 0, 0.65)));
  const walk = (bars: string[]) => d.notes(bass, perBar(bars, (r, at) => [
    ...line(`${r}:3`, at), ...line(`${r}:1 -:1 ${r}:2`, at + 4, 12, 0.7), ...line(`-:2 ${r}:2 -:2 ${r}:2`, at + 8),
  ]));

  const intro = d.pattern('Intro');
  comp(chords);
  d.notes(hat, hits(EIGHTHS, 4, 0.5));
  const verse = d.pattern('Verse');
  drums(8);
  comp(twice(chords));
  walk(twice(roots));
  d.notes(vibes, line('A5:3 C6:3 E6:4 D6:2 C6:4 | B5:6 A5:2 G5:8 | E5:3 G5:3 B5:4 D6:2 B5:4 | C6:10 -:6'
    + ' | A5:3 C6:3 F6:4 E6:2 C6:4 | D6:6 B5:2 G5:8 | G5:3 B5:3 E6:4 D6:2 B5:4 | C6:4 A5:12', 0, 0, 0.75));
  const chorus = d.pattern('Chorus');
  drums(8);
  comp(twice(chords));
  walk(twice(roots));
  d.notes(brass, perBar(twice(['C5.E5.A5', 'B4.F5.A5', 'B4.E5.G5', 'C5.E5.G5']), (c, at) => line(`${c}:1 -:2 ${c}:1 -:2 ${c}:6`, at, 0, 0.8)));
  d.notes(vibes, line('E6:2 D6:2 C6:2 A5:2 C6:8 | D6:2 C6:2 B5:2 G5:2 B5:8 | B5:2 D6:2 E6:4 G6:4 E6:4 | D6:4 C6:4 A5:8'
    + ' | E6:2 D6:2 C6:2 A5:2 C6:8 | D6:2 F6:2 E6:2 D6:2 B5:8 | G6:4 E6:4 D6:4 B5:4 | C6:16', 0, 0, 0.8));
  d.arrange({ pattern: intro, steps: 64 }, { pattern: verse, steps: 128 }, { pattern: chorus, steps: 128 }, { pattern: intro, steps: 64 });
  return d.done();
}

/** La batería entera del Drum Synth, el multibanda en el Master y dos moduladores: el bombo agacha el fondo y un LFO abre el bajo. */
function circuit(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 128);
  const kick = d.channel('Kick', 'kick', 'house', { volume: 0.65 });
  const tom = d.channel('Tom', 'drum', 'electroTom', { volume: 0.6 });
  const clap = d.channel('Clap', 'drum', 'clap909', { volume: 0.7 });
  const closed = d.channel('Hat', 'drum', 'closed808', { volume: 0.8 });
  const opened = d.channel('Open hat', 'drum', 'open909', { volume: 0.7 });
  const bell = d.channel('Cowbell', 'drum', 'cowbell', { volume: 0.7 });
  const zap = d.channel('Zap', 'drum', 'zap', { volume: 0.8 });
  const bass = d.channel('Bass', 'trio', 'synthwave', { volume: 0.85 });
  const pad = d.channel('Pad', 'wave', 'aurora', { volume: 0.8 });
  // El bombo manda en el volumen del fondo: más bombo, menos fondo.
  d.effect(kick, 'controller', { level: 1, attack: 0.002, release: 0.22 });
  d.follow(kick, 0, d.target(pad, 'volume'), 0.8, 0.2);
  // Y un LFO de dos compases, en el corte del bajo.
  d.effect(bass, 'controller', { level: 0, base: 0.5, lfo: 0.5, cycle: 6 });
  d.follow(bass, 0, d.target(bass, 'synth.cutoff'), 0.35, 0.68);
  d.effect(bell, 'delay', { time: 3, feedback: 0.4 }, 0.3);
  d.effect(zap, 'reverb', { size: 0.6, seconds: 1.5 }, 0.25);
  d.master('club');

  const roots = ['F2', 'F2', 'D#2', 'C#2'];
  const beat = (bars: number) => {
    d.notes(kick, hits([0, 6, 10], bars));
    d.notes(clap, hits([4, 12], bars));
    d.notes(closed, hits([0, 2, 3, 4, 6, 8, 10, 11, 12], bars, 0.55));
    d.notes(opened, hits([14], bars, 0.6));
  };
  const chords = () => d.notes(pad, perBar(twice(['F4.G#4.C5', 'F4.G#4.C5', 'D#4.G4.A#4', 'C#4.F4.G#4']), (c, at) => line(`${c}:16`, at, 0, 0.6)));

  const intro = d.pattern('Intro');
  beat(4);
  d.notes(bell, hits([0, 3, 6, 11], 4, 0.5));
  const a = d.pattern('A');
  beat(8);
  d.notes(bass, perBar(twice(roots), (r, at) => [0, 3, 6, 8, 11, 14].flatMap((s, i) => line(`${r}:2`, at + s, i % 3 === 2 ? 12 : 0))));
  chords();
  d.notes(zap, hits([15], 8, 0.6));
  const b = d.pattern('Break');
  d.notes(kick, hits(FOUR, 8));
  chords();
  // Los toms, y un redoble que crece en el último compás.
  d.notes(tom, [...hits([8, 11, 14], 7), ...Array.from({ length: 16 }, (_, i) => ({ start: 112 + i, length: 0, note: 60 + (i >> 2) * 2, velocity: 0.35 + i / 30 }))]);
  d.notes(bell, hits([0, 3, 6, 11], 8, 0.5));
  d.arrange({ pattern: intro, steps: 64 }, { pattern: a, steps: 128 }, { pattern: b, steps: 128 }, { pattern: a, steps: 128 });
  return d.done();
}

/** Tres granulares sobre un mismo sonido de cristal: nube, lluvia y destellos. */
function mist(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 72);
  const grain = (name: string, volume: number, params: Record<string, number>) => d.playing(name, 'grain', 'Glass', { jitter: 1, spread: 1, ...params }, volume);
  const cloud = grain('Cloud', 0.8, { speed: 0.1, size: 0.25, density: 30, spray: 0.35, ampAttack: 0.9, ampRelease: 2.2 });
  const rain = grain('Rain', 0.5, { speed: 0.1, size: 0.03, density: 22, spray: 1.5, soft: 0.6, octaves: 0.4, ampAttack: 0.4, ampRelease: 1 });
  const shimmer = grain('Shimmer', 0.5, { speed: 0.05, size: 0.3, density: 28, spray: 0.2, octaves: 0.5, ampAttack: 0.8, ampRelease: 2.5 });
  const bass = d.channel('Bass', 'trio', 'warmPad', { volume: 0.45 });
  const bell = d.channel('Bell', 'fm', 'crystal', { volume: 0.7 });
  const pulse = d.channel('Pulse', 'kick', 'k808', { volume: 0.45 });
  d.effect(cloud, 'reverb', { size: 0.95, seconds: 6 }, 0.35);
  d.effect(rain, 'delay', { time: 3, feedback: 0.55 }, 0.35);
  d.effect(shimmer, 'reverb', { size: 1, seconds: 7 }, 0.5);
  d.effect(bell, 'delay', { time: 6, feedback: 0.5 }, 0.35);
  d.effect(bell, 'reverb', { size: 0.9, seconds: 5 }, 0.35);
  d.master('natural', 6);

  const fog = () => {
    d.notes(cloud, perBar(['D4.A4.E5', 'A#3.F4.D5', 'F4.C5.G5', 'C4.G4.E5'], (c, at) => line(`${c}:16`, at, 0, 0.7)));
    d.notes(bass, perBar(['D3', 'A#2', 'F3', 'C3'], (r, at) => line(`${r}:16`, at, 0, 0.6)));
  };
  const intro = d.pattern('Intro');
  fog();
  const a = d.pattern('A');
  fog();
  d.notes(rain, line('A5:32 | G5:32', 0, 0, 0.7));
  d.notes(bell, line('A5:4 E6:4 D6:8 | F5:4 D6:4 C6:8 | G5:4 C6:4 E6:8 | D6:6 E6:2 G5:8', 0, 0, 0.6));
  d.notes(pulse, hits([0, 10], 4, 0.6));
  const b = d.pattern('B');
  fog();
  d.notes(shimmer, line('E5.A5:16 | F5.A5:16 | G5.C6:16 | G5.B5:16', 0, 0, 0.6));
  d.notes(bell, line('E6:8 D6:4 A5:4 | F6:8 D6:8 | E6:4 G6:4 E6:4 C6:4 | D6:16', 0, 0, 0.6));
  d.notes(pulse, hits([0], 4, 0.6));
  d.arrange({ pattern: intro, steps: 64 }, { pattern: a, steps: 64 }, { pattern: b, steps: 64 }, { pattern: intro, steps: 64 });
  return d.done();
}

/** El Multisample, con un piano de trece muestras y tres fuerzas, y un cuarteto pequeño alrededor. */
function parlour(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 84);
  d.song({ swing: 0.25 });
  const piano = d.playing('Piano', 'multi', 'Piano', {}, 0.85);
  const bass = d.channel('Bass', 'guitar', 'fingerBass', { volume: 0.7 });
  const strings = d.channel('Strings', 'wave', 'pwmStrings', { volume: 0.55 });
  const flute = d.channel('Flute', 'fm', 'flute', { volume: 0.55 });
  const brush = d.channel('Brush', 'drum', 'shaker', { volume: 0.65 });
  const kick = d.channel('Kick', 'kick', 'house', { volume: 0.4 });
  d.effect(piano, 'reverb', { size: 0.5, seconds: 1.6 }, 0.15);
  d.effect(flute, 'reverb', { size: 0.7, seconds: 2.2 }, 0.25);
  d.effect(strings, 'reverb', { size: 0.8, seconds: 2.8 }, 0.25);
  d.master('natural');

  // Sol, mi menor, do y re.
  const left = ['G3 D4 B4 D4', 'E3 B3 G4 B3', 'C3 G3 E4 G3', 'D3 A3 F#4 A3'];
  const hand = (bars: string[]) => d.notes(piano, perBar(bars, (c, at) => c.split(' ').flatMap((n, i) => [
    ...line(`${n}:4`, at + i * 2, 0, i ? 0.4 : 0.55), ...line(`${n}:4`, at + 8 + i * 2, 0, 0.4),
  ])));
  const tune = 'D5:4 G5:4 B5:6 A5:2 | G5:6 F#5:2 E5:8 | E5:4 G5:4 C6:6 B5:2 | A5:10 -:6';
  const answer = 'B5:4 D6:4 G5:6 A5:2 | B5:6 A5:2 G5:8 | C6:4 B5:2 A5:2 G5:4 E5:4 | F#5:4 A5:4 G5:8';
  const rhythm = () => {
    d.notes(brush, hits(EIGHTHS, 8, 0.5));
    d.notes(kick, hits([0, 10], 8, 0.6));
    d.notes(bass, perBar(twice(['G2', 'E2', 'C3', 'D3']), (r, at) => line(`${r}:6 -:4 ${r}:5`, at, 0, 0.7)));
  };

  const intro = d.pattern('Intro', 64);
  hand(left);
  d.notes(piano, line(tune, 0, 0, 0.7));
  const a = d.pattern('A', 128);
  hand(twice(left));
  rhythm();
  d.notes(piano, line(`${tune} | ${answer}`, 0, 0, 0.85));
  d.notes(strings, perBar(twice(['G4.B4.D5', 'G4.B4.E5', 'G4.C5.E5', 'F#4.A4.D5']), (c, at) => line(`${c}:16`, at, 0, 0.5)));
  const b = d.pattern('B', 128);
  hand(twice(left));
  rhythm();
  d.notes(flute, line(`${answer} | ${tune}`, 0, 0, 0.75));
  d.notes(piano, line('-:8 B5.D6:4 -:4 | -:8 G5.B5:4 -:4 | -:8 C6.E6:4 -:4 | -:8 A5.D6:4 -:4', 0, 0, 0.55));
  d.arrange({ pattern: intro, steps: 64 }, { pattern: a, steps: 128 }, { pattern: b, steps: 128 }, { pattern: intro, steps: 64 });
  return d.done();
}

/** La Voz, cantando en inglés, con guitarra y coro. */
function lighthouse(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 88);
  const voice = d.channel('Voice', 'voice', 'radio', { volume: 0.85 });
  const choir = d.channel('Choir', 'voice', 'angels', { volume: 0.4 });
  const guitar = d.channel('Guitar', 'guitar', 'twelve', { volume: 0.7 });
  const bass = d.channel('Bass', 'guitar', 'fingerBass', { volume: 0.7 });
  const kick = d.channel('Kick', 'kick', 'house', { volume: 0.4 });
  const shaker = d.channel('Shaker', 'drum', 'shaker', { volume: 0.65 });
  const language = LANGUAGES.indexOf('en');
  d.sound(voice, { language });
  d.sound(choir, { language });
  d.effect(voice, 'compressor', { threshold: -24, ratio: 3, makeup: 4 });
  d.effect(voice, 'reverb', { size: 0.6, seconds: 1.8 }, 0.2);
  d.effect(choir, 'reverb', { size: 0.9, seconds: 4 }, 0.4);
  d.effect(guitar, 'reverb', { size: 0.4, seconds: 1.2 }, 0.15);
  d.master('streaming');

  const C = 'C4.E4.G4.C5';
  const F = 'F3.A3.C4.F4';
  const chords = [C, C, 'A3.C4.E4.A4', F, C, 'G3.B3.D4.G4', F, C];
  // Punteada: el bajo del acorde y las demás cuerdas, de una en una.
  const pick = (bars: string[]) => d.notes(guitar, perBar(bars, (c, at) => {
    const strings = c.split('.');
    return [0, 2, 3, 2, 1, 2, 3, 2].flatMap((i, n) => line(`${strings[i]}:4`, at + n * 2, i ? 12 : 0, n % 4 ? 0.55 : 0.75));
  }));
  const band = () => {
    pick(chords);
    d.notes(bass, perBar(['C3', 'C3', 'A2', 'F2', 'C3', 'G2', 'F2', 'C3'], (r, at) => line(`${r}:7 -:1 ${r}:6`, at, 0, 0.7)));
    d.notes(kick, hits([0, 8], 8, 0.7));
    d.notes(shaker, hits(EIGHTHS, 8, 0.5));
  };
  const melody = 'E5:2 E5:2 G5:4 E5:2 D5:2 C5:2 D5:2 | E5:12 -:4 | C5:2 C5:2 E5:4 D5:2 C5:2 A4:2 C5:2 | A4:12 -:4'
    + ' | E5:2 E5:2 G5:4 A5:2 G5:2 E5:2 D5:2 | D5:12 -:4 | A4:2 C5:2 F5:4 E5:2 D5:2 D5:2 B4:2 | C5:12 -:4';
  const intro = d.pattern('Intro', 64);
  pick(chords.slice(0, 4));
  const first = d.pattern('Verse', 128);
  band();
  d.sing(voice, melody, 'when the night comes in from the sea | leave a light on the shore for me'
    + ' | I will row till the stars are gone | keep it burn -ing un -til the dawn', DOWN);
  const last = d.pattern('Last', 128);
  band();
  d.sing(voice, melody, 'when the wind is a wall of rain | say my name and I turn a -gain | I will fol -low your lit -tle sun | turn it on till the night is done', DOWN);
  d.sing(choir, 'E5.G5:32 | C5.F5:32 | E5.G5:16 D5.G5:16 | C5.F5:16 C5.E5:16', 'ah ah ah ah ah ah ah ah ah ah ah ah');
  d.lyrics([
    'When the night comes in from the sea,', 'leave a light on the shore for me.', 'I will row till the stars are gone:', 'keep it burning until the dawn.',
    'When the wind is a wall of rain,', 'say my name and I turn again.', 'I will follow your little sun:', 'turn it on till the night is done.',
  ].map((text, i) => [64 + i * 32, text]));
  d.arrange({ pattern: intro, steps: 64 }, { pattern: first, steps: 128 }, { pattern: last, steps: 128 }, { pattern: intro, steps: 64 });
  return d.done();
}

/** El playlist debajo y el visor delante, a la derecha del rack. */
const WATCHING: OpenWindow[] = [
  { id: 'playlist', left: 60, top: 390, width: 700 }, { id: 'video', left: 690, top: 70, width: 560, size: [560, 315] },
];

/** El visualizador, que cambia de dibujo con la música, y los rótulos. */
function lights(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 132);
  const scope = d.video('Lights', 'scope', { hue: 0.62, trail: 0.6, gain: 0.6 });
  const text = d.video('Captions', 'text', { hue: 0.9, size: 0.55 });
  const kick = d.channel('Kick', 'kick', 'house', { volume: 0.7 });
  const clap = d.channel('Clap', 'drum', 'clap909', { volume: 0.7 });
  const hat = d.channel('Hat', 'drum', 'open909', { volume: 0.65 });
  const bass = d.channel('Bass', 'trio', 'garage', { volume: 0.7 });
  const arp = d.channel('Arp', 'trio', 'trance', { volume: 0.6 });
  const pad = d.channel('Pad', 'trio', 'sweep', { volume: 0.45 });
  d.effect(arp, 'delay', { time: 3, feedback: 0.4, repeats: 1 }, 0.3);
  d.effect(arp, 'reverb', { size: 0.7, seconds: 2.2 }, 0.2);
  d.effect(pad, 'reverb', { size: 0.9, seconds: 4 }, 0.3);
  d.master('club');

  const chords = ['A4 C5 E5 A5', 'A4 C5 E5 G5', 'F4 A4 C5 F5', 'G4 B4 D5 G5'];
  const run = (bars: string[]) => d.notes(arp, perBar(bars, (c, at) => {
    const n = c.split(' ');
    return Array.from({ length: 16 }, (_, i) => line(`${n[[0, 2, 1, 3][i % 4]]}:1`, at + i, i % 8 > 5 ? 12 : 0, i % 4 ? 0.6 : 0.85)).flat();
  }));
  const intro = d.pattern('Intro');
  run(chords);
  d.acts(scope, 'stars:64');
  d.acts(text, 'title.zoom:32 author.scroll:32');
  const drop = d.pattern('Drop');
  run(twice(chords));
  d.notes(kick, hits(FOUR, 8));
  d.notes(clap, hits([4, 12], 8));
  d.notes(hat, hits(OFFBEATS, 8, 0.6));
  d.notes(bass, perBar(twice(['A2', 'A2', 'F2', 'G2']), (r, at) => OFFBEATS.flatMap((s) => line(`${r}:2`, at + s))));
  d.acts(scope, 'tunnel.flash:4 tunnel:28 | bars.shake:4 bars:28 | mirror.flash:4 mirror:28 | ring:28 ring.fade:4');
  const pause = d.pattern('Break');
  d.notes(pad, perBar(['A4.C5.E5', 'A4.C5.E5', 'F4.A4.C5', 'G4.B4.D5'], (c, at) => line(`${c}:16`, at, 0, 0.7)));
  run(chords);
  d.acts(scope, 'wave:64');
  d.acts(text, 'genre.ripple:32 title.bounce:32');
  d.open(...WATCHING);
  d.arrange({ pattern: intro, steps: 64 }, { pattern: drop, steps: 128 }, { pattern: pause, steps: 64 }, { pattern: drop, steps: 128 });
  return d.done();
}

/** Tres bailarines, cada uno con su aspecto y sus pasos, delante del visualizador. */
function dancefloor(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 118);
  // El orden del rack es el de las capas: el fondo, primero.
  const scope = d.video('Background', 'scope', { hue: 0.8, trail: 0.35, gain: 0.45 });
  const dancer = (name: string, look: Look, hue: number, offset: number, size: number) => d.video(name, 'dancer', { look: LOOKS.indexOf(look), hue, offset, size });
  const anime = dancer('Anime', 'anime', 0.55, 0.2, 0.5);
  const hiphop = dancer('Hip hop', 'hiphop', 0.3, 0.8, 0.5);
  const disco = dancer('Disco', 'disco', 0.1, 0.5, 0.65);
  const kick = d.channel('Kick', 'kick', 'house', { volume: 0.7 });
  const clap = d.channel('Clap', 'drum', 'clap808', { volume: 0.7 });
  const hat = d.channel('Hat', 'drum', 'open909', { volume: 0.7 });
  const bass = d.channel('Bass', 'fm', 'house', { volume: 0.75 });
  const guitar = d.channel('Guitar', 'guitar', 'funk', { volume: 0.8 });
  const strings = d.channel('Strings', 'trio', 'strings', { volume: 0.6 });
  const brass = d.channel('Brass', 'trio', 'brass', { volume: 0.5 });
  d.effect(strings, 'reverb', { size: 0.8, seconds: 2.4 }, 0.3);
  d.effect(brass, 'reverb', { size: 0.5, seconds: 1.3 }, 0.2);
  d.master('streaming');

  const roots = ['E2', 'A2', 'D3', 'B2'];
  const chords = ['G4.B4.D5', 'G4.C#5.E5', 'F#4.A4.D5', 'F#4.B4.D5'];
  const groove = (bars: number) => {
    const turn = (all: string[]) => (bars === 4 ? all : twice(all));
    d.notes(kick, hits(FOUR, bars));
    d.notes(clap, hits([4, 12], bars));
    d.notes(hat, hits(OFFBEATS, bars, 0.6));
    d.notes(bass, perBar(turn(roots), (r, at) => EIGHTHS.flatMap((s, i) => line(`${r}:1.5`, at + s, i % 2 ? 12 : 0, i % 2 ? 0.65 : 0.85))));
    d.notes(guitar, perBar(turn(chords), (c, at) => [2, 3, 6, 9, 11, 14].flatMap((s, i) => line(`${c}:1`, at + s, 0, i % 2 ? 0.55 : 0.8))));
  };
  const intro = d.pattern('Intro');
  groove(4);
  d.acts(scope, 'bars:64');
  d.acts(disco, 'groove:32 clap.sway:32');
  d.acts(anime, '-:32 march:32');
  d.acts(hiphop, '-:32 shuffle:32');
  const verse = d.pattern('Verse');
  groove(8);
  d.notes(strings, line('B5:12 A5:4 | G5:16 | F#5:8 A5:8 | B5:16 | D6:12 B5:4 | C#6:16 | A5:8 D6:8 | B5:16', 0, 0, 0.7));
  d.acts(scope, 'ring:64 mirror:64');
  d.acts(disco, 'disco:32 groove.armWave:32 disco:32 twist:24 spin:8');
  d.acts(anime, 'groove:32 jump:16 clap:16 sway.armsUp:32 kick:24 spin:8');
  d.acts(hiphop, 'shuffle:32 robot:32 headbang:32 armWave:32');
  const chorus = d.pattern('Chorus');
  groove(8);
  d.notes(brass, perBar(['E5.G5.B5', 'E5.G5.C#6', 'D5.F#5.A5', 'D5.F#5.B5', 'E5.G5.B5', 'E5.G5.C#6', 'D5.F#5.A5', 'D#5.F#5.B5'],
    (c, at) => line(`${c}:2 -:1 ${c}:1 -:2 ${c}:2 -:2 ${c}:4`, at, 0, 0.75)));
  d.notes(strings, line('E6:16 | C#6:16 | D6:16 | B5:16 | E6:16 | G6:16 | F#6:16 | D#6:16', 0, 0, 0.6));
  d.acts(scope, 'tunnel.flash:4 tunnel:60 stars.flash:4 stars:60');
  d.acts(disco, 'armsUp.jump:32 disco:32 salsa:32 armsUp.jump:24 bow:8');
  d.acts(anime, 'armsUp.jump:32 salsa:32 twist:32 armsUp.jump:24 bow:8');
  d.acts(hiphop, 'armsUp.jump:32 robot:32 shuffle:32 armsUp.jump:24 bow:8');
  d.open(...WATCHING);
  d.arrange({ pattern: intro, steps: 64 }, { pattern: verse, steps: 128 }, { pattern: chorus, steps: 128 });
  return d.done();
}

/** Una canción con su letra a la vista: la Voz la canta y, con el micro, el karaoke puntúa. */
function karaoke(kit: readonly string[]): ProjectState {
  const d = new Demo(kit, 112);
  const scope = d.video('Background', 'scope', { hue: 0.5, trail: 0.8, gain: 0.35 });
  const words = d.video('Karaoke', 'karaoke', { size: 0.6 });
  const voice = d.channel('Voice', 'voice', 'radio', { volume: 0.85 });
  const kick = d.channel('Kick', 'kick', 'house', { volume: 0.7 });
  const snare = d.channel('Snare', 'drum', 'snare909', { volume: 0.5 });
  const hat = d.channel('Hat', 'drum', 'closed909', { volume: 0.65 });
  const bass = d.channel('Bass', 'trio', 'rubber', { volume: 0.6 });
  const keys = d.channel('Keys', 'trio', 'piano80', { volume: 0.45 });
  d.effect(voice, 'compressor', { threshold: -24, ratio: 3, makeup: 4 });
  d.effect(voice, 'delay', { time: 4, feedback: 0.2 }, 0.1);
  d.effect(voice, 'reverb', { size: 0.5, seconds: 1.6 }, 0.18);
  d.effect(keys, 'chorus', {}, 0.3);
  d.master('streaming');
  d.guide(words, voice);

  const band = (bars: number) => {
    d.notes(kick, hits([0, 8, 10], bars));
    d.notes(snare, hits([4, 12], bars));
    d.notes(hat, hits(EIGHTHS, bars, 0.55));
    d.notes(bass, perBar(['A2', 'F2', 'C3', 'G2', 'A2', 'F2', 'G2', 'A2'].slice(0, bars), (r, at) => line(`${r}:3 ${r}:3 ${r}:2 -:2 ${r}:2 ${r}:4`, at)));
    d.notes(keys, perBar(['A4.C5.E5', 'A4.C5.F5', 'G4.C5.E5', 'G4.B4.D5', 'A4.C5.E5', 'A4.C5.F5', 'G4.B4.D5', 'A4.C5.E5'].slice(0, bars),
      (c, at) => line(`${c}:6 ${c}:6 ${c}:4`, at, 0, 0.6)));
  };
  const melody = 'A4:2 A4:2 B4:2 C5:4 A4:2 C5:2 D5:2 | E5:2 C5:10 -:4 | E5:4 D5:2 C5:2 G5:4 E5:2 D5:2 | B4:2 D5:10 -:4'
    + ' | A4:2 A4:2 B4:2 C5:4 A4:2 C5:2 D5:2 | E5:2 F5:10 -:4 | D5:2 D5:2 E5:2 D5:4 B4:2 G4:2 B4:2 | C5:2 A4:10 -:4';
  const intro = d.pattern('Intro');
  band(4);
  d.acts(scope, 'wave:64');
  const verse = d.pattern('Verse');
  band(8);
  d.sing(voice, melody, 'su -be la lu -na ba -ja el mar | can -ta con -mi -go sin pa -rar | to -da la ca -lle quie -re bai -lar | que la can -ción va a co -men -zar', DOWN);
  d.acts(scope, 'ring:64 stars:64');
  const chorus = d.pattern('Chorus');
  band(8);
  d.sing(voice, melody, 'su -be la voz has -ta el bal -cón | can -ta con to -da la ra -zón | que no se a -pa -gue tu can -ción | por -que la can -tas con co -ra -zón', DOWN);
  d.acts(scope, 'tunnel.flash:4 tunnel:60 mirror.flash:4 mirror:60');
  d.lyrics([
    'Sube la luna, baja el mar,', 'canta conmigo sin parar.', 'Toda la calle quiere bailar,', 'que la canción va a comenzar.',
    'Sube la voz hasta el balcón,', 'canta con toda la razón.', 'Que no se apague tu canción,', 'porque la cantas con corazón.',
  ].map((text, i) => [64 + i * 32, text]));
  d.open(...WATCHING);
  d.arrange({ pattern: intro, steps: 64 }, { pattern: verse, steps: 128 }, { pattern: chorus, steps: 128 }, { pattern: intro, steps: 64 });
  return d.done();
}

/** Por su nombre en `DEMOS`. */
export const TOUR = { metro, circuit, mist, parlour, lighthouse, lights, dancefloor, karaoke };
