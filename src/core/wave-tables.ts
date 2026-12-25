import { TABLES } from './synth-spec.ts';

/** Muestras de cada onda de una tabla. Es `FRAME` de `wavetable.rs`. */
export const FRAME = 2048;
/** Ondas de cada tabla de fábrica. */
const FRAMES = 16;
export const MAX_FRAMES = 64;
const TAU = 2 * Math.PI;

/** Una onda: `x` va de 0 a 1 a lo largo de ella, y `m`, a lo largo de la tabla. */
type Shape = (x: number, m: number) => number;
/** Lo mismo, por armónicos: cuánto hay del `k`, y su fase. */
interface Harmonics { last: number; level(k: number, m: number): number; phase(k: number): number }

const saw = (x: number) => 1 - 2 * (x % 1);
const pulse = (x: number, width: number) => (x % 1 < width ? 1 : -1);
const triangle = (x: number) => 1 - 4 * Math.abs(((x + 0.25) % 1) - 0.5);
const sine = (x: number) => Math.sin(TAU * x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const bell = (x: number, width: number) => Math.exp(-((x / width) ** 2));

/** Las fases, revueltas, para que no se junten en un pico. */
const additive = (last: number, level: Harmonics['level'], phase: Harmonics['phase'] = (k) => (k * k * 0.618) % 1): Harmonics => ({ last, level, phase });

/** Una vuelta de seno: el armónico `k` es la misma, leída de `k` en `k`. */
const turn = Float64Array.from({ length: FRAME }, (_, i) => sine(i / FRAME));
/** Suma los armónicos en una onda. */
function addUp({ last, level, phase }: Harmonics, m: number, wave: Float32Array): void {
  const sum = new Float64Array(FRAME);
  for (let k = 1; k <= last; k++) {
    const a = level(k, m);
    if (a <= 1e-4) continue;
    const [here, ahead] = [a * Math.cos(TAU * phase(k)), a * sine(phase(k))];
    for (let i = 0; i < FRAME; i++) sum[i] += here * turn[(k * i) % FRAME] + ahead * turn[(k * i + FRAME / 4) % FRAME];
  }
  wave.set(sum);
}

/** Las resonancias de la boca en la a, la e, la i, la o y la u, en hercios. */
const VOWELS = [[800, 1150, 2900], [400, 1700, 2600], [270, 2290, 3010], [450, 800, 2830], [325, 700, 2700]];
const vowel = (k: number, m: number) => {
  const at = Math.min(m * 4, 3.999);
  const i = Math.floor(at);
  return [0, 1, 2].reduce((sum, f) => {
    const peak = mix(VOWELS[i][f], VOWELS[i + 1][f], at - i);
    return sum + [1, 0.6, 0.3][f] * bell(k * 110 - peak, 90 + 60 * f);
  }, 0.02);
};

const SHAPES: Record<Exclude<(typeof TABLES)[number], 'own'>, Shape | Harmonics> = {
  basic(x, m) {
    const all = [sine, triangle, saw, (y: number) => pulse(y, 0.5)];
    const at = Math.min(m * 3, 2.999);
    const i = Math.floor(at);
    return mix(all[i](x), all[i + 1](x), at - i);
  },
  pwm: (x, m) => pulse(x, 0.5 - 0.46 * m),
  sync: (x, m) => saw(x * (1 + 5 * m)) * (1 - x ** 8),
  harmonics: additive(24, (k, m) => (k === 1 ? 0.6 : 0) + bell(k - 1 - 15 * m, 1.5)),
  vowels: additive(40, vowel),
  fm: (x, m) => sine(x + 0.8 * m * sine(2 * x)),
  metal: additive(47, (k, m) => ([1, 3, 7, 11, 17, 23, 31, 41].includes(k) ? k ** -(1.6 - 1.5 * m) : 0)),
  growl: (x, m) => Math.tanh(3 * (sine(x) + m * sine(3 * x + 0.35 * m * sine(x)) + 0.5 * m * sine(7 * x))),
  organ: additive(16, (k, m) => ([1, 2, 3, 4, 6, 8, 10, 12, 16].includes(k) ? (k === 1 ? 1 : Math.min(1, Math.max(0, m * 9 - Math.log2(k) * 2))) / Math.sqrt(k) : 0), () => 0),
  fold: (x, m) => Math.sin((1 + 7 * m) * (Math.PI / 2) * sine(x)),
  grain: additive(160, (k, m) => k ** -(1.3 - m), (k) => (Math.sin(k * 12.9898) * 43758.5453) % 1),
  crystal: additive(64, (k, m) => (k === 1 ? 1 : 0) + 0.7 * bell(k - 6 - 44 * m, 2)),
  hoover: (x, m) => saw(x) + pulse(x, 0.5 - 0.4 * m) + 0.6 * saw(2 * x + 0.25 * m),
  bits(x, m) {
    const steps = 2 ** (4 - 3 * m);
    return (Math.floor(saw(x) * steps) + 0.5) / steps;
  },
};

/** Quita la continua y la deja con un nivel parecido al de las demás, sin que pase de lo que cabe. */
export function level(wave: Float32Array): void {
  const middle = wave.reduce((a, b) => a + b, 0) / wave.length;
  let peak = 0;
  let power = 0;
  for (let i = 0; i < wave.length; i++) {
    wave[i] -= middle;
    peak = Math.max(peak, Math.abs(wave[i]));
    power += wave[i] ** 2;
  }
  if (peak < 1e-6) return wave.fill(0) as unknown as void;
  const gain = Math.min(1.3 / peak, 0.6 / Math.sqrt(power / wave.length));
  for (let i = 0; i < wave.length; i++) wave[i] *= gain;
}

const made = new Map<number, Float32Array>();
/** Una tabla de fábrica, por su número en `TABLES`, con sus ondas seguidas. Se calcula la primera vez. */
export function factoryTable(index: number): Float32Array {
  const id = TABLES[index];
  const known = made.get(index);
  if (known) return known;
  const shape = SHAPES[id === 'own' || !id ? 'basic' : id];
  const table = new Float32Array(FRAMES * FRAME);
  for (let f = 0; f < FRAMES; f++) {
    const wave = table.subarray(f * FRAME, (f + 1) * FRAME);
    const m = f / (FRAMES - 1);
    if (typeof shape === 'function') for (let i = 0; i < FRAME; i++) wave[i] = shape(i / FRAME, m);
    else addUp(shape, m, wave);
    level(wave);
  }
  made.set(index, table);
  return table;
}
