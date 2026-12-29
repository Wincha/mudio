import { dataLength } from './messages.ts';

/** Archivos MIDI (`.mid`), a mano: leerlos y escribirlos. Solo el formato; de canción a MIDI y al revés, `midi/song.ts`. Puro. */

import type { Marker } from '../markers.ts';
import type { SongKey } from '../song-key.ts';

export interface MidiFileNote {
  /** En pasos (semicorcheas). */
  start: number;
  length: number;
  note: number;
  /** De 1 a 127. */
  velocity: number;
  /** Lo que canta. Solo lo traen las partituras. */
  text?: string;
}
/** Volumen y expresión juntos, de 0 a 1, desde un paso. */
export interface MidiLevel { step: number; value: number }
/** Lo que toca un canal MIDI en una pista del archivo. */
export interface MidiPart {
  name: string;
  /** De 0 a 15. El 9 es la batería. */
  channel: number;
  /** El sonido de la lista General MIDI, de 0 a 127. */
  program: number;
  /** De 0 a 127, si el archivo los dice. */
  volume?: number;
  /** Si se mueve: el volumen (CC7) por la expresión (CC11). */
  levels?: MidiLevel[];
  pan?: number;
  notes: MidiFileNote[];
}
export interface MidiFile {
  title: string;
  /** Desde qué paso, en BPM. */
  tempos: { step: number; bpm: number }[];
  meters: { step: number; beats: number; unit: number }[];
  parts: MidiPart[];
  /** Lo que un archivo MIDI no dice y una partitura sí: los acordes y las secciones, la tonalidad y quién la escribió. */
  markers?: Marker[];
  key?: SongKey;
  author?: string;
}
export const DRUMS = 9;

const HEADER = 0x4d546864;
const TRACK = 0x4d54726b;
/** Más que esto en un archivo no es música. */
const MOST_NOTES = 200000;

function text(bytes: Uint8Array): string {
  let out: string;
  try {
    out = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    out = new TextDecoder('windows-1252').decode(bytes);
  }
  // Algunos programas rellenan los nombres con ceros.
  return out.replace(/[\0-\x1f]+/g, ' ').trim();
}

/** Lee un archivo MIDI. Si no lo es, lanza; si está cortado, da lo que se pueda leer. */
export function readMidiFile(bytes: Uint8Array): MidiFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14 || view.getUint32(0) !== HEADER) throw new Error('No es un archivo MIDI');
  const division = view.getInt16(12);
  // Con el tiempo en fotogramas en vez de en negras, se pone a 120: ocho pasos por segundo.
  const perStep = division > 0 ? division / 4 : (-(division >> 8) * (division & 0xff)) / 8;
  if (!(perStep > 0)) throw new Error('No es un archivo MIDI');
  const file: MidiFile = { title: '', tempos: [], meters: [], parts: [] };
  let count = 0;
  let track = 0;
  for (let at = 8 + view.getUint32(4); at + 8 <= bytes.length;) {
    const [kind, size] = [view.getUint32(at), view.getUint32(at + 4)];
    const end = Math.min(bytes.length, at + 8 + size);
    if (kind === TRACK) count += readTrack(bytes.subarray(at + 8, end), perStep, file, track++);
    if (count > MOST_NOTES) throw new Error('El archivo MIDI tiene demasiadas notas');
    at = end;
  }
  const order = (a: { step: number }, b: { step: number }) => a.step - b.step;
  file.tempos.sort(order);
  file.meters.sort(order);
  return file;
}

/** Añade a `file` lo que hay en una pista, un canal por parte. Da cuántas notas eran. */
function readTrack(x: Uint8Array, perStep: number, file: MidiFile, index: number): number {
  let at = 0;
  let ticks = 0;
  /** El del último mensaje de un canal: los siguientes pueden no repetirlo. */
  let running = 0;
  let name = '';
  const parts = new Map<number, MidiPart & { open: Map<number, MidiFileNote>; held: Map<number, MidiFileNote>; pedal: boolean; loud: number; expression: number; moves: MidiLevel[] }>();
  const partOf = (channel: number) => {
    let part = parts.get(channel);
    if (!part) parts.set(channel, part = { name: '', channel, program: 0, notes: [], open: new Map(), held: new Map(), pedal: false, loud: 100, expression: 127, moves: [] });
    return part;
  };
  const number = () => {
    let value = 0;
    // Cuatro bytes como mucho: si vienen más, está dañado.
    for (let i = 0; i < 4 && at < x.length; i++) {
      const b = x[at++];
      value = value << 7 | (b & 0x7f);
      if (b < 0x80) break;
    }
    return value;
  };
  const now = () => ticks / perStep;
  const finish = (notes: Map<number, MidiFileNote>, note: number) => {
    const n = notes.get(note);
    if (n) n.length = now() - n.start;
    notes.delete(note);
  };
  while (at < x.length) {
    ticks += number();
    if (at >= x.length) break;
    const status = x[at] >= 0x80 ? x[at++] : running;
    if (status === 0xff) {
      const type = x[at++];
      const size = number();
      const data = x.subarray(at, at + size);
      at += size;
      if (type === 0x2f) break;
      if (type === 0x03 && !name) name = text(data);
      else if (type === 0x51 && data.length >= 3) {
        const micros = data[0] << 16 | data[1] << 8 | data[2];
        if (micros > 0) file.tempos.push({ step: now(), bpm: 6e7 / micros });
      } else if (type === 0x58 && data.length >= 2) file.meters.push({ step: now(), beats: data[0], unit: 2 ** data[1] });
      continue;
    }
    if (status === 0xf0 || status === 0xf7) {
      at += number();
      continue;
    }
    // Datos sin saber de qué: se busca el siguiente mensaje.
    if (status < 0x80 || status > 0xf0) {
      at++;
      continue;
    }
    running = status;
    const [a, b] = [x[at] & 0x7f, (x[at + 1] ?? 0) & 0x7f];
    at += dataLength(status);
    if (at > x.length) break;
    const channel = status & 0xf;
    const type = status >> 4;
    if (type === 9 && b > 0) {
      const part = partOf(channel);
      // La misma otra vez: la de antes acaba aquí.
      finish(part.open, a);
      finish(part.held, a);
      const n = { start: now(), length: 0, note: a, velocity: b };
      part.notes.push(n);
      part.open.set(a, n);
    } else if (type === 8 || type === 9) {
      const part = partOf(channel);
      const n = part.open.get(a);
      // Con el pedal pisado sigue sonando.
      if (part.pedal && n) {
        part.held.set(a, n);
        part.open.delete(a);
      } else finish(part.open, a);
    } else if (type === 0xb && a === 64) {
      const part = partOf(channel);
      part.pedal = b >= 64;
      if (!part.pedal) for (const note of [...part.held.keys()]) finish(part.held, note);
    } else if (type === 0xb && (a === 7 || a === 11)) {
      const part = partOf(channel);
      if (a === 7) {
        part.volume ??= b;
        part.loud = b;
      } else part.expression = b;
      part.moves.push({ step: now(), value: (part.loud * part.expression) / (127 * 127) });
    }
    else if (type === 0xb && a === 10) partOf(channel).pan ??= b;
    // El sonido con el que empieza: si cambia a mitad, se queda el primero.
    else if (type === 0xc && partOf(channel).notes.length === 0) partOf(channel).program = a;
  }
  let count = 0;
  for (const { open, held, pedal: _, loud: _loud, expression: _expression, moves, ...part } of parts.values()) {
    for (const notes of [open, held]) for (const note of [...notes.keys()]) finish(notes, note);
    if (part.notes.length === 0) continue;
    count += part.notes.length;
    file.parts.push({ ...part, ...levelsOf(part.volume, moves), name });
  }
  // La primera pista, si no toca nada, lleva el nombre de la canción.
  if (index === 0) file.title = name;
  return count;
}

/** Cada cuánto se guarda un movimiento, en pasos: los archivos traen a veces uno por tic. */
const FINE = 0.25;
const MOVES = 2000;
/** El volumen de una parte y, si se mueve, por dónde va. Quieto con una expresión fija, es solo el volumen. */
function levelsOf(volume: number | undefined, moves: readonly MidiLevel[]): { volume?: number; levels?: MidiLevel[] } {
  const levels: MidiLevel[] = [];
  for (const m of moves) {
    const last = levels.at(-1);
    if (last && (m.step === last.step || (m.step - last.step < FINE && last.step > 0))) last.value = m.value;
    else if (m.value !== last?.value) levels.push({ ...m });
  }
  const loud = (volume ?? 100) / 127;
  if (levels.length === 0) return {};
  if (levels[0].step > 0) levels.unshift({ step: 0, value: loud });
  if (levels.every((x) => x.value === levels[0].value)) return { volume: Math.round(levels[0].value * 127) };
  return { levels: levels.slice(0, MOVES) };
}

/** Tics por negra al escribir: caben justos los tresillos y las fusas. */
const DIVISION = 960;

/** Lo escribe con una pista por parte, y otra delante con el título, el tempo y los compases. */
export function writeMidiFile({ title, tempos, meters, parts }: MidiFile): Uint8Array<ArrayBuffer> {
  const ticks = (step: number) => Math.max(0, Math.round((step * DIVISION) / 4));
  const named = (name: string) => {
    const bytes = new TextEncoder().encode(name);
    return [0xff, 0x03, ...length(bytes.length), ...bytes];
  };
  const first: Event[] = [{ at: 0, data: named(title) },
    ...tempos.map(({ step, bpm }) => {
      const micros = Math.min(0xffffff, Math.round(6e7 / bpm));
      return { at: ticks(step), data: [0xff, 0x51, 3, micros >> 16, micros >> 8 & 0xff, micros & 0xff] };
    }),
    ...meters.map(({ step, beats, unit }) => ({ at: ticks(step), data: [0xff, 0x58, 4, beats, Math.round(Math.log2(unit)), 24, 8] }))];
  const rest = parts.map(({ name, channel, program, volume, levels = [], pan, notes }): Event[] => [
    { at: 0, data: named(name) },
    ...(channel === DRUMS ? [] : [{ at: 0, data: [0xc0 | channel, program] }]),
    ...(volume === undefined ? [] : [{ at: 0, data: [0xb0 | channel, 7, volume] }]),
    ...(pan === undefined ? [] : [{ at: 0, data: [0xb0 | channel, 10, pan] }]),
    ...levels.map(({ step, value }) => ({ at: ticks(step), data: [0xb0 | channel, 11, Math.min(127, Math.max(0, Math.round((value * 127 * 127) / (volume || 127))))] })),
    ...notes.flatMap(({ start, length, note, velocity }): Event[] => {
      const from = ticks(start);
      return [{ at: from, data: [0x90 | channel, note, velocity], order: 1 }, { at: Math.max(from + 1, ticks(start + length)), data: [0x80 | channel, note, 64] }];
    }),
  ]);
  const chunks = [first, ...rest].map(chunk);
  const out = new Uint8Array(14 + chunks.reduce((sum, c) => sum + c.length, 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, HEADER);
  view.setUint32(4, 6);
  view.setUint16(8, 1);
  view.setUint16(10, chunks.length);
  view.setUint16(12, DIVISION);
  let at = 14;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** `order`: en el mismo instante, primero se suelta y después se pulsa. */
interface Event { at: number; data: number[]; order?: number }

function length(value: number): number[] {
  const out = [value & 0x7f];
  for (let v = value >> 7; v > 0; v >>= 7) out.unshift(v & 0x7f | 0x80);
  return out;
}

function chunk(events: Event[]): Uint8Array {
  const body: number[] = [];
  let before = 0;
  for (const { at, data } of events.sort((a, b) => a.at - b.at || (a.order ?? 0) - (b.order ?? 0))) {
    body.push(...length(at - before), ...data);
    before = at;
  }
  body.push(0, 0xff, 0x2f, 0);
  const out = new Uint8Array(8 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, TRACK);
  view.setUint32(4, body.length);
  out.set(body, 8);
  return out;
}
