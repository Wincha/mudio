import { random } from './melody.ts';
import type { SampleData } from './types.ts';

/**
 * Respuestas al impulso para la reverb por convolución: las de fábrica se calculan aquí (rebotes en las paredes de una
 * sala, una cola que se oscurece, muelles…) y las del usuario salen de un sample. Puro, y siempre iguales.
 */

/** Los sitios, en el orden en que se guardan: solo se añade al final. El primero, un archivo del usuario. */
export const SPACES = ['file', 'room', 'studio', 'hall', 'church', 'cave', 'plate', 'spring', 'reverse', 'cabinet'] as const;
export type Space = (typeof SPACES)[number];

/** Lo más largo que puede ser una, en segundos. Es `LONGEST` de `convolver.rs`. */
export const LONGEST_IMPULSE = 12;

interface Room {
  /** Largo, ancho y alto, en metros. */
  size: readonly [number, number, number];
  /** Lo que tarda en bajar 60 dB. */
  seconds: number;
  /** Lo que devuelve cada pared, de 0 a 1. */
  walls: number;
  /** El corte de la cola al empezar y al acabar, en Hz: el aire se come los agudos. */
  bright: readonly [number, number];
  /** Lo fuerte que es la cola, comparada con todos los rebotes juntos, y lo que tarda en llenarse, en segundos. */
  tail: number;
  build: number;
}
const ROOMS = {
  room: { size: [4.2, 3.1, 2.5], seconds: 0.45, walls: 0.75, bright: [9000, 3500], tail: 0.6, build: 0.008 },
  studio: { size: [7.4, 5.3, 3.4], seconds: 0.8, walls: 0.7, bright: [11000, 4500], tail: 0.8, build: 0.015 },
  hall: { size: [29, 18.5, 12], seconds: 2.4, walls: 0.8, bright: [9000, 2200], tail: 1.6, build: 0.05 },
  church: { size: [46, 21, 18], seconds: 5.5, walls: 0.85, bright: [6500, 1400], tail: 2.5, build: 0.09 },
  cave: { size: [63, 38, 24], seconds: 4.2, walls: 0.92, bright: [3800, 700], tail: 0.9, build: 0.2 },
} as const satisfies Partial<Record<Space, Room>>;

/** Lo que duran las que no son una sala. */
const OTHERS = { plate: 1.9, spring: 2.2, reverse: 1.4, cabinet: 0.04 } as const;
/** Lo que dura cada sitio de fábrica, en segundos, con el tamaño y la duración como vienen. */
export const secondsOf = (space: Exclude<Space, 'file'>): number => (space in ROOMS ? ROOMS[space as keyof typeof ROOMS].seconds : OTHERS[space as keyof typeof OTHERS]);

const SOUND = 343;
/** Entre las dos orejas, en metros. */
const HEAD = 0.18;

const noise = (seed: number) => {
  const dice = random(seed);
  return () => dice() * 2 - 1;
};

/** Ruido que se apaga y se va oscureciendo. */
function tailOf(rate: number, frames: number, seconds: number, [first, last]: readonly [number, number], build: number, seed: number): Float32Array<ArrayBuffer> {
  const next = noise(seed);
  const out = new Float32Array(frames);
  let [a, b] = [0, 0];
  for (let i = 0; i < frames; i++) {
    const t = i / rate;
    const pole = 1 - Math.exp((-2 * Math.PI * first * (last / first) ** Math.min(1, t / seconds)) / rate);
    a += (next() - a) * pole;
    b += (a - b) * pole;
    out[i] = b * Math.exp((-6.91 * t) / seconds) * (1 - Math.exp(-t / build));
  }
  return out;
}

/** Los rebotes en las seis paredes, hasta tres seguidos, como fuentes al otro lado de cada una. */
function bounces(out: Float32Array, rate: number, room: Room, side: number): void {
  const [x, y, z] = room.size;
  const from = [x * 0.31, y * 0.42, z * 0.45];
  const to = [x * 0.72, y * 0.57 + side * HEAD / 2, z * 0.4];
  const direct = Math.hypot(...from.map((v, i) => v - to[i]));
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) for (let k = -3; k <= 3; k++) {
    const order = Math.abs(i) + Math.abs(j) + Math.abs(k);
    if (order === 0 || order > 3) continue;
    const image = [[i, x], [j, y], [k, z]].map(([n, length], axis) => (n % 2 === 0 ? n * length + from[axis] : (n + 1) * length - from[axis]));
    const distance = Math.hypot(...image.map((v, axis) => v - to[axis]));
    const at = ((distance - direct) / SOUND) * rate;
    const level = (direct / distance) * room.walls ** order;
    const frame = Math.floor(at);
    if (frame < 0 || frame + 1 >= out.length) continue;
    out[frame] += level * (1 - (at - frame));
    out[frame + 1] += level * (at - frame);
  }
}

/** Un muelle: cada vuelta llega con los graves antes que los agudos, más dispersa que la anterior. */
function spring(rate: number, frames: number, lap: number, seed: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(frames);
  const next = noise(seed);
  const top = 4200;
  for (let n = 1; n * lap < frames / rate; n++) {
    const length = 0.012 + 0.009 * n;
    const level = 0.72 ** n;
    let phase = next() * Math.PI;
    for (let i = 0; i < length * rate; i++) {
      const at = Math.round(n * lap * rate) + i;
      if (at >= frames) break;
      const done = i / (length * rate);
      phase += (2 * Math.PI * top * Math.sqrt(done)) / rate;
      out[at] += level * Math.sin(phase) * Math.sin(Math.PI * done) + level * 0.04 * next();
    }
  }
  return out;
}

/** El altavoz de un ampli de guitarra: sin graves, con cuerpo, algo de presencia y nada por encima de 5 kHz. */
function cabinet(rate: number, frames: number, side: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(frames);
  // Resonancias que se apagan: frecuencia, lo que duran y su nivel.
  const rings = [[110, 0.012, 0.5], [420 + 15 * side, 0.004, 0.35], [1150, 0.0016, 0.5], [2600 + 60 * side, 0.0011, 0.9], [3900, 0.0006, 0.6]];
  for (let i = 0; i < frames; i++) {
    const t = i / rate;
    for (const [hz, seconds, level] of rings) out[i] += level * (hz / 2600) * Math.exp(-t / seconds) * Math.sin(2 * Math.PI * hz * t);
  }
  return out;
}

/** Una de fábrica, los dos lados. */
function made(space: Exclude<Space, 'file'>, rate: number): Float32Array<ArrayBuffer>[] {
  const frames = Math.round(secondsOf(space) * rate);
  return [-1, 1].map((side, i) => {
    if (space in ROOMS) {
      const room: Room = ROOMS[space as keyof typeof ROOMS];
      const out = tailOf(rate, frames, room.seconds, room.bright, room.build, 11 + i);
      const early = new Float32Array(frames);
      bounces(early, rate, room, side);
      // La cola es densa y los rebotes, sueltos: se comparan por energía.
      const loud = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0));
      const [a, b] = [room.tail / loud(out), 1 / loud(early)];
      for (let k = 0; k < frames; k++) out[k] = out[k] * a + early[k] * b;
      return out;
    }
    if (space === 'plate') return tailOf(rate, frames, OTHERS.plate, [14000, 5000], 0.0015, 21 + i);
    if (space === 'spring') return spring(rate, frames, i === 0 ? 0.0337 : 0.0391, 31 + i);
    if (space === 'cabinet') return cabinet(rate, frames, side);
    // Al revés: crece hasta cortarse.
    return tailOf(rate, frames, OTHERS.reverse * 1.6, [9000, 2500], 0.001, 41 + i).reverse();
  });
}

/** Lo que cambia la respuesta: el sitio, su tamaño (más grande, más larga y más grave) y cuánto se la deja durar. */
export interface ImpulseShape { space: Space; size: number; length: number }

/** Lo que va a durar, en segundos. `own`, lo que dura el archivo. */
export const impulseSeconds = ({ space, size, length }: ImpulseShape, own = 0): number =>
  Math.min(LONGEST_IMPULSE, (space === 'file' ? own : secondsOf(space)) * size) * length;

/** La respuesta lista para el motor, a su frecuencia y con la misma energía sea cual sea. Sin archivo, la de una sala. */
export function impulseOf(shape: ImpulseShape, rate: number, own?: SampleData): Float32Array<ArrayBuffer>[] {
  const space = shape.space === 'file' && !own ? 'room' : shape.space;
  const source = space === 'file' ? { sides: own!.channels, rate: own!.sampleRate } : { sides: made(space, rate), rate };
  const long = source.sides[0].length;
  const step = source.rate / rate / shape.size;
  const frames = Math.max(1, Math.round(Math.min(LONGEST_IMPULSE * rate, long / step) * shape.length));
  // Cortada, se apaga antes de llegar al corte.
  const fade = shape.length < 1 ? frames : 0;
  const out = [0, 1].map((side) => {
    const x = source.sides[side] ?? source.sides[0];
    return Float32Array.from({ length: frames }, (_, i) => {
      const at = i * step;
      const k = Math.floor(at);
      const value = (x[k] ?? 0) + ((x[k + 1] ?? 0) - (x[k] ?? 0)) * (at - k);
      return fade > 0 ? value * Math.cos((Math.PI / 2) * (i / fade)) ** 2 : value;
    });
  });
  const energy = Math.max(...out.map((x) => x.reduce((sum, v) => sum + v * v, 0)));
  const scale = energy > 0 ? 1 / Math.sqrt(energy) : 0;
  for (const x of out) for (let i = 0; i < x.length; i++) x[i] *= scale;
  return out;
}
