import { FRAME, MAX_FRAMES } from './wave-tables.ts';

/**
 * El primer canal de un wav, muestra a muestra. El navegador lo pasaría a la frecuencia de la tarjeta, y las ondas
 * dejarían de medir lo que miden. Nada si no es un wav o es de un formato raro.
 */
export function readWav(file: ArrayBuffer): { data: Float32Array; frame?: number } | undefined {
  const v = new DataView(file);
  const text = (at: number, length: number) => String.fromCharCode(...new Uint8Array(file, at, Math.min(length, file.byteLength - at)));
  if (file.byteLength < 44 || text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') return undefined;
  let format: { float: boolean; channels: number; bytes: number } | undefined;
  let frame: number | undefined;
  for (let at = 12; at + 8 <= file.byteLength;) {
    const [id, start] = [text(at, 4), at + 8];
    const size = Math.min(v.getUint32(at + 4, true), file.byteLength - start);
    if (id === 'fmt ' && size >= 16) {
      const tag = v.getUint16(start, true);
      // El formato extendido lleva el de verdad más adelante.
      const kind = tag === 0xfffe && size >= 26 ? v.getUint16(start + 24, true) : tag;
      if (kind !== 1 && kind !== 3) return undefined;
      format = { float: kind === 3, channels: v.getUint16(start + 2, true), bytes: v.getUint16(start + 14, true) / 8 };
    } else if (id === 'clm ') {
      const samples = Number(/^<!>(\d+)/.exec(text(start, Math.min(size, 16)))?.[1]);
      if (samples >= 16 && samples <= 8192) frame = samples;
    } else if (id === 'data' && format) {
      const { float, channels, bytes } = format;
      const read = {
        1: float ? undefined : (p: number) => (v.getUint8(p) - 128) / 128,
        2: float ? undefined : (p: number) => v.getInt16(p, true) / 32767,
        3: float ? undefined : (p: number) => (v.getInt16(p + 1, true) * 256 + v.getUint8(p)) / 8388607,
        4: float ? (p: number) => v.getFloat32(p, true) : (p: number) => v.getInt32(p, true) / 2147483647,
        8: float ? (p: number) => v.getFloat64(p, true) : undefined,
      }[bytes];
      if (!read || channels < 1) return undefined;
      const step = bytes * channels;
      const data = Float32Array.from({ length: Math.floor(size / step) }, (_, i) => read(start + i * step));
      return { data: data.map((x) => (Number.isFinite(x) ? x : 0)), frame };
    }
    at = start + size + (size % 2);
  }
  return undefined;
}

/** Un ciclo que empieza en `from` y mide `length`, estirado a una onda. */
function stretch(pcm: Float32Array, from: number, length: number): Float32Array {
  if (length === FRAME) return pcm.slice(from, from + FRAME);
  const at = (i: number) => pcm[from + ((i + length) % length)] ?? 0;
  return Float32Array.from({ length: FRAME }, (_, k) => {
    const x = (k / FRAME) * length;
    const i = Math.floor(x);
    const t = x - i;
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  });
}

const [SHORTEST, LONGEST] = [32, 2048];
const SPAN = 4096;
/** Cada cuántas muestras se repite un sonido, mirando donde suena más fuerte. Si no se repite, `FRAME`. */
function periodOf(pcm: Float32Array, loudest: number): number {
  const from = Math.max(0, Math.min(loudest, pcm.length - SPAN - LONGEST));
  const span = Math.min(SPAN, pcm.length - from - LONGEST);
  if (span < LONGEST) return Math.min(FRAME, pcm.length);
  const scores: number[] = [];
  for (let lag = SHORTEST; lag <= LONGEST; lag++) {
    let [both, a, b] = [0, 1e-9, 1e-9];
    for (let i = from; i < from + span; i++) {
      both += pcm[i] * pcm[i + lag];
      a += pcm[i] ** 2;
      b += pcm[i + lag] ** 2;
    }
    scores.push(both / Math.sqrt(a * b));
  }
  // Se parece siempre a sí mismo con un retardo muy corto: se cuenta desde que deja de parecerse.
  const away = scores.findIndex((s) => s < 0.3);
  const best = away < 0 ? 0 : Math.max(...scores.slice(away));
  if (best < 0.5) return FRAME;
  // También se repite cada dos ciclos, cada tres… Vale el primero.
  let at = scores.findIndex((s, i) => i >= away && s > best * 0.95);
  while (scores[at + 1] > scores[at]) at++;
  return at + SHORTEST;
}

/** Ciclos de un sonido cualquiera, repartidos de principio a fin y empezando cada uno donde el anterior. */
function cyclesOf(pcm: Float32Array): Float32Array[] {
  let [peak, loudest] = [0, 0];
  pcm.forEach((x, i) => { if (Math.abs(x) > peak) [peak, loudest] = [Math.abs(x), i]; });
  if (peak === 0) return [new Float32Array(FRAME)];
  const heard = (x: number) => Math.abs(x) > peak * 0.02;
  const [first, last] = [pcm.findIndex(heard), pcm.findLastIndex(heard)];
  const period = periodOf(pcm, loudest);
  const room = Math.max(0, Math.min(last + 1, pcm.length) - first - 2 * period);
  const count = Math.min(MAX_FRAMES, 1 + Math.floor(room / period));
  let before: Float32Array | undefined;
  return Array.from({ length: count }, (_, n) => {
    const from = first + Math.round(count > 1 ? (n / (count - 1)) * room : 0);
    let [offset, best] = [0, -Infinity];
    const step = Math.max(1, Math.floor(period / 256));
    for (let o = 0; o < period && from + o + period <= pcm.length; o += step) {
      let score = 0;
      if (before) for (let k = 0; k < period; k += step) score += before[k] * pcm[from + o + k];
      // El primero, donde cruza el cero hacia arriba con más fuerza.
      else if (pcm[from + o] <= 0 && pcm[from + o + 1] > 0) score = pcm[from + o + (period >> 3)];
      else continue;
      if (score > best) [offset, best] = [o, score];
    }
    before = pcm.slice(from + offset, from + offset + period);
    const wave = stretch(pcm, from + offset, period);
    // Que el final empalme con el principio.
    const gap = (pcm[from + offset + period] ?? 0) - pcm[from + offset];
    return wave.map((x, k) => x - gap * (k / FRAME - 0.5));
  });
}

/** Convierte un audio en una tabla de ondas. `size`, cuántas muestras mide cada una, si se sabe. */
export function cutTable(pcm: Float32Array, size?: number): Float32Array {
  let waves: Float32Array[];
  const each = size ?? (pcm.length > 0 && pcm.length % FRAME === 0 ? FRAME : pcm.length <= 2 * FRAME ? pcm.length : 0);
  if (each > 0) {
    const all = Math.max(1, Math.floor(pcm.length / each));
    const count = Math.min(MAX_FRAMES, all);
    waves = Array.from({ length: count }, (_, i) => stretch(pcm, each * (count > 1 ? Math.round((i * (all - 1)) / (count - 1)) : 0), each));
  } else waves = cyclesOf(pcm);

  // Sin continua, y todas con la misma ganancia: lo que cambia de volumen a lo largo de la tabla, se queda.
  let [peak, power] = [0, 0];
  for (const wave of waves) {
    const middle = wave.reduce((a, x) => a + x, 0) / FRAME;
    let sum = 0;
    wave.forEach((x, i) => {
      wave[i] = x - middle;
      peak = Math.max(peak, Math.abs(wave[i]));
      sum += wave[i] ** 2;
    });
    power = Math.max(power, sum / FRAME);
  }
  const gain = peak < 1e-6 ? 0 : Math.min(1.3 / peak, 0.6 / Math.sqrt(power));
  const table = new Float32Array(waves.length * FRAME);
  waves.forEach((wave, i) => table.set(wave.map((x) => x * gain), i * FRAME));
  return table;
}
