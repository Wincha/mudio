import { ZONE, type Zone } from './zones.ts';

/** Lector de SFZ (`.sfz`): un texto que dice qué archivos suenan con qué teclas. Los samples van aparte, por su camino. Puro. */
export interface SfzInstrument {
  /** Con `end` en cero, hasta el final del sample: aquí no se sabe lo que mide. */
  zones: Zone[];
  /** Los archivos, por su camino desde el `.sfz`, en el orden de `Zone.sample`. */
  files: string[];
}

const NOTE = /^([a-g])([#b]?)(-?\d+)$/i;
const SEMITONES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** Un número de tecla o su nombre: en SFZ, `c4` es 60. */
function keyOf(text: string): number {
  const m = NOTE.exec(text.trim());
  if (!m) return Number(text);
  return SEMITONES[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
}

type Opcodes = Map<string, string>;

export function readSfz(text: string): SfzInstrument {
  // Fuera comentarios, y las definiciones puestas en su sitio: las más largas primero, que una puede empezar como otra.
  let source = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const names = [...source.matchAll(/#define\s+\$(\S+)\s+(\S+)/g)].map(([, name, value]) => [name, value] as const).sort((a, b) => b[0].length - a[0].length);
  source = source.replace(/#define[^\n]*/g, '').replace(/#include[^\n]*/g, '');
  for (const [name, value] of names) source = source.replaceAll(`$${name}`, value);

  let folder = '';
  let levels: Record<'global' | 'master' | 'group', Opcodes> = { global: new Map(), master: new Map(), group: new Map() };
  const zones: Zone[] = [];
  const files: string[] = [];
  for (const [, header, body] of source.matchAll(/<(\w+)>([^<]*)/g)) {
    const own: Opcodes = new Map();
    // Un valor llega hasta el siguiente `nombre=`: los archivos pueden llevar espacios.
    for (const [, name, value] of body.matchAll(/([\w$]+)=(.*?)(?=\s+[\w$]+=|\s*$|\s*\n)/gs)) own.set(name, value.trim());
    if (header === 'control') folder = own.get('default_path') ?? folder;
    else if (header === 'global') levels = { global: own, master: new Map(), group: new Map() };
    else if (header === 'master') levels = { ...levels, master: own, group: new Map() };
    else if (header === 'group') levels = { ...levels, group: own };
    else if (header === 'region') {
      const zone = zoneOf(new Map([...levels.global, ...levels.master, ...levels.group, ...own]));
      if (zone) zones.push(zone);
    }
  }
  return { zones, files };

  function zoneOf(o: Opcodes): Zone | undefined {
    const sample = o.get('sample');
    // Los generados (`*sine`) no son archivos, y los que suenan al soltar la tecla no se tocan.
    if (!sample || sample.startsWith('*') || (o.get('trigger') ?? 'attack') !== 'attack') return undefined;
    const number = (name: string, reset: number, low = -Infinity, high = Infinity) => {
      const value = Number(o.get(name) ?? NaN);
      return Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : reset;
    };
    const key = (name: string, reset: number) => {
      const value = keyOf(o.get(name) ?? '');
      return o.has(name) && Number.isFinite(value) ? value : reset;
    };
    const path = (folder + sample).replaceAll('\\', '/').replace(/^\.\//, '');
    const only = key('key', NaN);
    const has = !Number.isNaN(only);
    const [keyLow, keyHigh] = [key('lokey', has ? only : 0), key('hikey', has ? only : 127)];
    // Con -1 se apaga la tecla: lo tocan los mandos, que aquí no hay.
    if (keyHigh < 0 || keyLow > keyHigh) return undefined;
    let at = files.indexOf(path);
    if (at < 0) at = files.push(path) - 1;
    const mode = o.get('loop_mode') ?? o.get('loopmode');
    const [loopStart, loopEnd] = [number('loop_start', number('loopstart', 0, 0), 0), number('loop_end', number('loopend', -1, 0), 0) + 1];
    const turns = Math.round(number('seq_length', 1, 1, 100));
    const cutoff = number('cutoff', NaN, 20, 20000);
    return {
      ...ZONE, sample: at, keyLow: Math.max(0, keyLow), keyHigh: Math.min(127, keyHigh),
      velocityLow: number('lovel', 1, 1, 127), velocityHigh: number('hivel', 127, 1, 127),
      root: key('pitch_keycenter', has ? only : 60), tune: number('tune', number('pitch', 0)) + number('transpose', 0) * 100, tracking: number('pitch_keytrack', 100),
      gain: number('volume', 0, -144, 24), pan: number('pan', 0, -100, 100) / 100,
      start: number('offset', 0, 0), end: o.has('end') ? number('end', 0, 0) + 1 : 0,
      loop: mode === 'loop_continuous' ? 'on' : mode === 'loop_sustain' ? 'held' : 'off', loopStart, loopEnd,
      delay: number('ampeg_delay', 0, 0, 100), attack: number('ampeg_attack', 0, 0, 100), hold: number('ampeg_hold', 0, 0, 100), decay: number('ampeg_decay', 0, 0, 100),
      sustain: number('ampeg_sustain', 100, 0, 100) / 100, release: number('ampeg_release', 0.01, 0, 100),
      ...(Number.isFinite(cutoff) && { cutoff }), resonance: number('resonance', 0, 0, 40),
      group: number('group', 0) !== 0 && o.has('off_by') ? number('group', 0) : 0,
      turns, turn: Math.min(turns, number('seq_position', 1, 1)) - 1, oneShot: mode === 'one_shot',
      ...(!mode && { fileLoop: true as const }),
    };
  }
}
