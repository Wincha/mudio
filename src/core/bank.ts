import { number } from './effects.ts';
import type { FontSample } from './sf2.ts';
import type { SfzInstrument } from './sfz.ts';
import { ZONE, type Zone } from './zones.ts';

/** Un instrumento de muchos samples, con todo lo que necesita para sonar. */
export interface Bank { name: string; zones: Zone[]; samples: FontSample[] }

/**
 * El archivo en el que se guarda en el proyecto: solo lo del preset elegido, aunque venga de un SoundFont con cien. Una marca,
 * lo que mide el JSON, el JSON y el PCM de los samples, seguido.
 */
export const BANK_EXTENSION = '.mdbank';
export const isBankFile = (name: string) => name.toLowerCase().endsWith(BANK_EXTENSION);
const MAGIC = 'MDBANK1\n';
const HEADER = MAGIC.length + 4;

const LOOPS = ['off', 'on', 'held'] as const;

/** Un lado de un sonido, en 16 bits. */
export const packSide = (side: Float32Array) => Int16Array.from(side, (x) => Math.round(32767 * Math.min(1, Math.max(-1, x))));

export function encodeBank({ name, zones, samples }: Bank): ArrayBuffer {
  const about = { name, zones, samples: samples.map((s) => ({ name: s.name, rate: s.rate, frames: s.pcm.length })) };
  const json = new TextEncoder().encode(JSON.stringify(about));
  // El PCM, en un sitio par.
  const at = HEADER + json.length + (json.length % 2);
  const out = new ArrayBuffer(at + 2 * samples.reduce((n, s) => n + s.pcm.length, 0));
  const bytes = new Uint8Array(out);
  bytes.set(new TextEncoder().encode(MAGIC));
  new DataView(out).setUint32(MAGIC.length, json.length, true);
  bytes.set(json, HEADER);
  const pcm = new Int16Array(out, at);
  let frame = 0;
  for (const s of samples) {
    pcm.set(s.pcm, frame);
    frame += s.pcm.length;
  }
  return out;
}

/** Al revés. Nada si es otra clase de archivo; lanza si lo es y está roto. */
export function readBank(file: ArrayBuffer): Bank | undefined {
  if (file.byteLength < HEADER || new TextDecoder().decode(new Uint8Array(file, 0, MAGIC.length)) !== MAGIC) return undefined;
  const size = new DataView(file).getUint32(MAGIC.length, true);
  const about = JSON.parse(new TextDecoder().decode(new Uint8Array(file, HEADER, size))) as { name: unknown; zones: unknown[]; samples: Record<string, unknown>[] };
  let at = HEADER + size + (size % 2);
  const samples = about.samples.map((s): FontSample => {
    const frames = Math.round(number(s.frames, 0, 2 ** 31, 0));
    if (at + frames * 2 > file.byteLength) throw new Error('El archivo está cortado');
    const pcm = new Int16Array(file.slice(at, at + frames * 2));
    at += frames * 2;
    return { name: String(s.name), rate: number(s.rate, 1, 1e6, 44100), pcm };
  });
  return { name: String(about.name), samples, zones: about.zones.flatMap((z) => readZone(z, samples.length)) };
}

function readZone(raw: unknown, samples: number): Zone[] {
  const z = (raw ?? {}) as Record<string, unknown>;
  const zone = Object.fromEntries(Object.entries(ZONE).map(([id, reset]) => [id, typeof reset === 'number' ? number(z[id], -1e9, 1e9, reset) : reset])) as unknown as Zone;
  zone.loop = LOOPS.find((l) => l === z.loop) ?? 'off';
  zone.oneShot = z.oneShot === true;
  if (z.cutoff !== undefined) zone.cutoff = number(z.cutoff, 20, 20000, 20000);
  return Number.isInteger(zone.sample) && zone.sample >= 0 && zone.sample < samples ? [zone] : [];
}

/** Los números de cada zona, en el orden de `Zone::read` en `multi.rs`. */
export const ZONE_SIZE = 27;

/** Como lo quiere el motor: las zonas en números y los samples uno detrás de otro. */
export function packZones({ zones, samples }: Bank): { zones: Float64Array<ArrayBuffer>; pcm: Int16Array<ArrayBuffer> } {
  const starts: number[] = [];
  let frames = 0;
  for (const s of samples) {
    starts.push(frames);
    frames += s.pcm.length;
  }
  const pcm = new Int16Array(frames);
  samples.forEach((s, i) => pcm.set(s.pcm, starts[i]));
  const packed = new Float64Array(zones.length * ZONE_SIZE);
  zones.forEach((z, i) => {
    const [from, { rate, pcm: own }] = [starts[z.sample], samples[z.sample]];
    // Dentro de su sample: al lado hay otro.
    const at = (frame: number) => from + Math.min(own.length, Math.max(0, frame));
    packed.set([
      z.keyLow, z.keyHigh, z.velocityLow, z.velocityHigh, z.root, z.tune, z.tracking, z.gain, z.pan, at(z.start), at(z.end),
      LOOPS.indexOf(z.loop), at(z.loopStart), at(z.loopEnd), z.delay, z.attack, z.hold, z.decay, z.sustain, z.release, z.cutoff ?? 0, z.resonance,
      z.group, z.turns, z.turn, Number(z.oneShot), rate,
    ], i * ZONE_SIZE);
  });
  return { zones: packed, pcm };
}

/** Un archivo de los que pide un SFZ, ya decodificado. */
export interface SfzSound {
  name: string;
  rate: number;
  channels: readonly Float32Array[];
  /** Los puntos de bucle que traiga dentro, en frames. */
  loop?: readonly [number, number];
  /** Frames de aquí por cada uno del archivo, si ha habido que pasarlo a otra frecuencia. */
  scale: number;
}

/** Junta un SFZ con sus samples. Las zonas de los que falten no suenan. */
export function sfzBank(name: string, { zones, files }: SfzInstrument, sounds: readonly (SfzSound | undefined)[]): Bank {
  const samples: FontSample[] = [];
  /** De cada archivo, el lugar de su lado izquierdo; si es estéreo, el derecho va detrás. */
  const places = files.map((_, i) => {
    const sound = sounds[i];
    if (!sound) return -1;
    const at = samples.length;
    for (const side of sound.channels.slice(0, 2)) {
      samples.push({ name: sound.name, rate: sound.rate, pcm: packSide(side) });
    }
    return at;
  });
  return {
    name, samples,
    zones: zones.flatMap(({ fileLoop, ...z }) => {
      const [at, sound] = [places[z.sample], sounds[z.sample]];
      if (!sound) return [];
      const frames = sound.channels[0].length;
      const frame = (x: number) => Math.min(frames, Math.round(x * sound.scale));
      const looped = fileLoop && sound.loop ? 'on' : z.loop;
      const [loopStart, loopEnd] = z.loopEnd > 0 ? [frame(z.loopStart), frame(z.loopEnd)] : sound.loop ?? [0, frames];
      const zone: Zone = { ...z, sample: at, start: frame(z.start), end: z.end > 0 ? frame(z.end) : frames, loop: looped, loopStart, loopEnd };
      if (sound.channels.length < 2) return [zone];
      // Cada lado, a su sitio; con panorama, baja el contrario.
      const down = (by: number) => zone.gain + Math.max(-144, 20 * Math.log10(1 - Math.max(0, by)));
      return [{ ...zone, pan: -1, gain: down(z.pan) }, { ...zone, sample: at + 1, pan: 1, gain: down(-z.pan) }];
    }),
  };
}

/** La frecuencia a la que se grabó, leída de su cabecera. Nada si no la dice. */
export function rateOf(file: ArrayBuffer): number | undefined {
  const v = new DataView(file);
  const has = (at: number, text: string) => file.byteLength >= at + text.length && [...text].every((c, i) => v.getUint8(at + i) === c.charCodeAt(0));
  if (has(0, 'fLaC') && file.byteLength > 21) return (v.getUint8(18) << 12) | (v.getUint8(19) << 4) | (v.getUint8(20) >> 4);
  if (has(0, 'OggS') && has(29, 'vorbis') && file.byteLength > 44) return v.getUint32(40, true);
  if (!has(0, 'RIFF') || !has(8, 'WAVE')) return undefined;
  for (let at = 12; at + 16 <= file.byteLength; at += 8 + v.getUint32(at + 4, true) + (v.getUint32(at + 4, true) % 2)) if (has(at, 'fmt ')) return v.getUint32(at + 12, true);
  return undefined;
}
