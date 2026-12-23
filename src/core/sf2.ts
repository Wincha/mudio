import { ZONE, type Zone } from './zones.ts';

/** Lector de SoundFont 2 (`.sf2`): los presets que trae y, del elegido, sus zonas y sus samples. Puro. */
export interface FontPreset { name: string; bank: number; program: number }
export interface FontSample { name: string; rate: number; pcm: Int16Array<ArrayBuffer> }
export interface SoundFont {
  name: string;
  /** Por banco y número. */
  presets: FontPreset[];
  /** Las zonas de un preset y solo los samples que usa. */
  read(preset: number): { zones: Zone[]; samples: FontSample[] };
}

/** Los números de los generadores que se entienden. */
const G = {
  start: 0, end: 1, loopStart: 2, loopEnd: 3, startCoarse: 4, cutoff: 8, resonance: 9, endCoarse: 12, pan: 17, delay: 33, attack: 34, hold: 35, decay: 36, sustain: 37,
  release: 38, instrument: 41, keys: 43, velocities: 44, loopStartCoarse: 45, attenuation: 48, loopEndCoarse: 50, coarse: 51, fine: 52, sample: 53, modes: 54, scale: 56,
  group: 57, root: 58,
} as const;
/** Lo que vale uno que no está. */
const RESET: Readonly<Record<number, number>> = {
  [G.cutoff]: 13500, [G.delay]: -12000, [G.attack]: -12000, [G.hold]: -12000, [G.decay]: -12000, [G.release]: -12000, [G.scale]: 100, [G.root]: -1,
  [G.keys]: 0x7f00, [G.velocities]: 0x7f00,
};
/** En el preset, estos no se suman a los del instrumento: son del sample. */
const OWN = new Set<number>([G.start, G.end, G.loopStart, G.loopEnd, G.startCoarse, G.endCoarse, G.loopStartCoarse, G.loopEndCoarse, G.modes, G.group, G.root, G.sample, G.instrument, G.keys, G.velocities]);
/** Los fabricantes lo escribían pensando en su chip, que solo bajaba esta parte: sin ella, casi todos suenan flojos. */
const ATTENUATION = 0.4;
/** Lo que mide cada registro. */
const SIZE = { phdr: 38, pbag: 4, pgen: 4, inst: 22, ibag: 4, igen: 4, shdr: 46 } as const;
type Table = keyof typeof SIZE;
type Gens = Map<number, number>;

const seconds = (timecents: number) => (timecents <= -12000 ? 0 : 2 ** (Math.min(8000, timecents) / 1200));

export function readSoundFont(bytes: ArrayBuffer): SoundFont {
  const v = new DataView(bytes);
  const bad = () => new Error('No es un SoundFont');
  const text = (at: number, length: number) => {
    let out = '';
    for (let i = 0; i < length && at + i < v.byteLength; i++) {
      const c = v.getUint8(at + i);
      if (c === 0) break;
      out += String.fromCharCode(c);
    }
    return out.trim();
  };
  if (v.byteLength < 12 || text(0, 4) !== 'RIFF' || text(8, 4) !== 'sfbk') throw bad();
  const tables = new Map<string, [at: number, size: number]>();
  const chunks = (at: number, end: number) => {
    while (at + 8 <= end) {
      const [id, size] = [text(at, 4), v.getUint32(at + 4, true)];
      const last = Math.min(end, at + 8 + size);
      if (id === 'LIST') chunks(at + 12, last);
      else tables.set(id, [at + 8, last - at - 8]);
      at += 8 + size + (size % 2);
    }
  };
  chunks(12, v.byteLength);
  const pcm = tables.get('smpl');
  if (!pcm || (Object.keys(SIZE) as Table[]).some((t) => !tables.has(t))) throw bad();
  // El último de cada tabla es solo un tope.
  const count = (t: Table) => Math.max(0, Math.floor(tables.get(t)![1] / SIZE[t]) - 1);
  const row = (t: Table, i: number) => {
    if (i < 0 || i > count(t)) throw bad();
    return tables.get(t)![0] + i * SIZE[t];
  };

  /** Las zonas de una lista, cada una con lo de la general, que es la primera si no apunta a nada. */
  function bags(bag: 'pbag' | 'ibag', gen: 'pgen' | 'igen', from: number, to: number, target: number): Gens[] {
    let shared: Gens = new Map();
    const out: Gens[] = [];
    for (let b = from; b < to; b++) {
      const gens: Gens = new Map(shared);
      const last = v.getUint16(row(bag, b + 1), true);
      for (let g = v.getUint16(row(bag, b), true); g < last; g++) {
        const at = row(gen, g);
        const id = v.getUint16(at, true);
        gens.set(id, id === G.keys || id === G.velocities || id === G.sample || id === G.instrument ? v.getUint16(at + 2, true) : v.getInt16(at + 2, true));
      }
      if (gens.has(target)) out.push(gens);
      else if (b === from) shared = gens;
    }
    return out;
  }
  const range = (gens: Gens, id: number) => {
    const both = gens.get(id) ?? RESET[id];
    return [both & 0xff, both >> 8];
  };

  const all = Array.from({ length: count('phdr') }, (_, i) => {
    const at = row('phdr', i);
    return { index: i, name: text(at, 20), program: v.getUint16(at + 20, true), bank: v.getUint16(at + 22, true) };
  }).sort((a, b) => a.bank - b.bank || a.program - b.program);

  return {
    name: tables.has('INAM') ? text(...tables.get('INAM')!) : '',
    presets: all.map(({ name, bank, program }) => ({ name, bank, program })),
    read(preset) {
      const { index } = all[preset];
      const zones: Zone[] = [];
      const samples: FontSample[] = [];
      /** De un sample del archivo, su lugar entre los que se usan. */
      const used = new Map<number, number>();
      const bagOf = (t: 'phdr' | 'inst', i: number) => v.getUint16(row(t, i) + (t === 'phdr' ? 24 : 20), true);
      for (const outer of bags('pbag', 'pgen', bagOf('phdr', index), bagOf('phdr', index + 1), G.instrument)) {
        const [keys, forces] = [range(outer, G.keys), range(outer, G.velocities)];
        const instrument = outer.get(G.instrument)!;
        for (const inner of bags('ibag', 'igen', bagOf('inst', instrument), bagOf('inst', instrument + 1), G.sample)) {
          const get = (id: number) => (inner.get(id) ?? RESET[id] ?? 0) + (OWN.has(id) ? 0 : outer.get(id) ?? 0);
          const [ownKeys, ownForces] = [range(inner, G.keys), range(inner, G.velocities)];
          const [keyLow, keyHigh] = [Math.max(keys[0], ownKeys[0]), Math.min(keys[1], ownKeys[1])];
          const [velocityLow, velocityHigh] = [Math.max(1, forces[0], ownForces[0]), Math.min(forces[1], ownForces[1])];
          if (keyLow > keyHigh || velocityLow > velocityHigh) continue;
          const id = inner.get(G.sample)!;
          const at = row('shdr', id);
          const [start, end, loopStart, loopEnd, rate] = [0, 1, 2, 3, 4].map((n) => v.getUint32(at + 20 + n * 4, true));
          // Los de la ROM del chip no están en el archivo.
          if (v.getUint16(at + 44, true) & 0x8000 || end <= start || end * 2 > pcm[1]) continue;
          if (!used.has(id)) {
            used.set(id, samples.length);
            samples.push({ name: text(at, 20), rate, pcm: new Int16Array(bytes.slice(pcm[0] + start * 2, pcm[0] + end * 2)) });
          }
          const length = end - start;
          const within = (n: number) => Math.min(length, Math.max(0, n));
          const root = get(G.root) >= 0 ? get(G.root) : v.getUint8(at + 40);
          const mode = get(G.modes) & 3;
          const cutoff = get(G.cutoff);
          zones.push({
            ...ZONE, sample: used.get(id)!, keyLow, keyHigh, velocityLow, velocityHigh,
            root: root > 127 ? 60 : root, tune: get(G.coarse) * 100 + get(G.fine) + v.getInt8(at + 41), tracking: get(G.scale),
            gain: -Math.max(0, get(G.attenuation)) * ATTENUATION / 10, pan: Math.max(-1, Math.min(1, get(G.pan) / 500)),
            start: within(get(G.start) + get(G.startCoarse) * 32768), end: within(length + get(G.end) + get(G.endCoarse) * 32768),
            loop: mode === 1 ? 'on' : mode === 3 ? 'held' : 'off',
            loopStart: within(loopStart - start + get(G.loopStart) + get(G.loopStartCoarse) * 32768), loopEnd: within(loopEnd - start + get(G.loopEnd) + get(G.loopEndCoarse) * 32768),
            delay: seconds(get(G.delay)), attack: seconds(get(G.attack)), hold: seconds(get(G.hold)), decay: seconds(get(G.decay)),
            sustain: 10 ** (-Math.min(1440, Math.max(0, get(G.sustain))) / 200), release: seconds(get(G.release)),
            ...(cutoff < 13500 && { cutoff: 8.176 * 2 ** (Math.max(1500, cutoff) / 1200) }), resonance: Math.max(0, get(G.resonance)) / 10,
            group: get(G.group),
          });
        }
      }
      return { zones, samples };
    },
  };
}
