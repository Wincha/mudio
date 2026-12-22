/**
 * Detección del tono, para el afinador: el método de McLeod (la diferencia normalizada entre la señal y ella misma
 * desplazada), con la autocorrelación por FFT. Puro: sin pantalla ni audio.
 */
import { fft } from './analyzer.ts';

/** Lo más grave que se busca, en Hz: por debajo de la cuerda más grave de un bajo de cinco. */
const LOWEST = 30;
/** Lo más bajo que se escucha: por debajo es silencio. */
const QUIET = 1e-4;
/** Cuánto tiene que parecerse la señal a sí misma desplazada para que sea un tono, de 0 a 1. */
const CLEAR = 0.8;
/** De los picos, el primero que llegue a esta parte del más alto: así no se salta una octava. */
const FIRST = 0.9;

let re = new Float64Array(0);
let im = new Float64Array(0);
let nsdf = new Float64Array(0);

/** La frecuencia de lo que suena y cuánto se parece a un tono (de 0 a 1). Si es silencio o ruido, ninguna. */
export function detectPitch(x: Float32Array, rate: number): { hz: number; clarity: number } | undefined {
  const w = x.length;
  let energy = 0;
  for (const v of x) energy += v * v;
  if (Math.sqrt(energy / w) < QUIET) return undefined;
  // Autocorrelación: el espectro de potencia de vuelta al tiempo, con ceros detrás para que no dé la vuelta.
  let n = 1;
  while (n < 2 * w) n <<= 1;
  if (re.length !== n) [re, im] = [new Float64Array(n), new Float64Array(n)];
  re.fill(0);
  im.fill(0);
  re.set(x);
  fft(re, im);
  for (let i = 0; i < n; i++) [re[i], im[i]] = [re[i] * re[i] + im[i] * im[i], 0];
  // El espectro de potencia es real y simétrico: otra FFT lo devuelve al tiempo.
  fft(re, im);
  const most = Math.min(Math.floor(rate / LOWEST), w >> 1);
  if (nsdf.length < most + 1) nsdf = new Float64Array(most + 1);
  let m = 2 * energy;
  for (let tau = 0; tau <= most; tau++) {
    nsdf[tau] = m > 0 ? (2 * re[tau] / n) / m : 0;
    m -= x[tau] * x[tau] + x[w - 1 - tau] * x[w - 1 - tau];
  }
  // Los picos de cada tramo por encima de cero, después de la primera bajada.
  const peaks: number[] = [];
  let tau = 1;
  while (tau < most && nsdf[tau] > 0) tau++;
  while (tau < most) {
    while (tau < most && nsdf[tau] <= 0) tau++;
    let top = tau;
    while (tau < most && nsdf[tau] > 0) {
      if (nsdf[tau] > nsdf[top]) top = tau;
      tau++;
    }
    if (top < most && nsdf[top] > 0) peaks.push(top);
  }
  if (peaks.length === 0) return undefined;
  const highest = Math.max(...peaks.map((p) => nsdf[p]));
  const chosen = peaks.find((p) => nsdf[p] >= FIRST * highest)!;
  // Entre los puntos de al lado, con una parábola.
  const [a, b, c] = [nsdf[chosen - 1], nsdf[chosen], nsdf[chosen + 1]];
  const bend = a - 2 * b + c;
  const shift = bend < 0 ? 0.5 * (a - c) / bend : 0;
  const clarity = Math.min(1, b - 0.25 * (a - c) * shift);
  if (clarity < CLEAR) return undefined;
  return { hz: rate / (chosen + shift), clarity };
}

/** La nota más cercana (en MIDI: el La de la afinación es el 69) y cuánto se desvía de ella, en centésimas. */
export function toNote(hz: number, a4 = 440): { note: number; cents: number } {
  const exact = 69 + 12 * Math.log2(hz / a4);
  const note = Math.round(exact);
  return { note, cents: Math.round((exact - note) * 100 * 1e6) / 1e6 + 0 };
}

/** El La de la afinación, en Hz, con el tono general (en centésimas), y al revés, en centésimas enteras como el mando. */
export const a4Of = (cents: number) => 440 * 2 ** (cents / 1200);
export const centsOf = (a4: number) => Math.round(1200 * Math.log2(a4 / 440)) + 0;

/** Lo que tarda en apagarse la lectura cuando deja de oírse un tono, en ms: entre dos golpes de púa sigue ahí. */
const HOLD = 600;

export interface Reading { note: number; cents: number; hz: number }

/** Lo que enseña el afinador: la nota, y una aguja que no tiembla. Sin tono, la última se queda un momento. */
export class TunerReading {
  private shown: Reading | undefined;
  private heard = -Infinity;

  /** Con lo que se acaba de oír (o nada) a esa hora, en ms. `smoothing`, de 0 (al momento) a 1 (lo más calmado). */
  update(hz: number | undefined, now: number, a4: number, smoothing: number): Reading | undefined {
    if (hz === undefined) {
      if (now - this.heard > HOLD) this.shown = undefined;
      return this.shown;
    }
    this.heard = now;
    const { note, cents } = toNote(hz, a4);
    const before = this.shown?.note === note ? this.shown : undefined;
    // Otra nota va directa; la misma se acerca poco a poco, pero siempre algo.
    const k = before ? 1 - Math.min(0.95, Math.max(0, smoothing)) : 1;
    this.shown = before ? { note, cents: before.cents + (cents - before.cents) * k, hz: before.hz + (hz - before.hz) * k } : { note, cents, hz };
    return this.shown;
  }
}
