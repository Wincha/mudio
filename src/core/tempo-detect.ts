/** El tempo de un sonido, y el que se marca a golpes. Puro. */

/** Segundos entre dos medidas de la energía. */
const HOP = 0.005;
const [SLOWEST, FASTEST] = [60, 200];
/** Lo que se escucha como mucho, desde el principio: con dos minutos sobra. */
const LONGEST = 120;

export interface Detected {
  bpm: number;
  /** De 0 a 1, lo que se repite de verdad. Un pad, casi nada. */
  sure: number;
}

/** Nada si no hay golpes en los que fijarse. */
export function detectTempo(x: Float32Array, rate: number): Detected | undefined {
  const hop = Math.max(1, Math.round(rate * HOP));
  const frames = Math.floor(Math.min(x.length, LONGEST * rate) / hop);
  const levels = new Float32Array(frames);
  let loudest = 0;
  for (let k = 0; k < frames; k++) {
    // Los graves (el bombo) y los agudos (el charles y la caja), por separado: que un bajo largo no tape los golpes.
    let [whole, sharp] = [0, 0];
    for (let i = k * hop + 1; i < (k + 1) * hop; i++) {
      const d = x[i] - x[i - 1];
      whole += x[i] * x[i];
      sharp += d * d;
    }
    levels[k] = whole / hop + (4 * sharp) / hop;
    loudest = Math.max(loudest, levels[k]);
  }
  if (loudest <= 1e-9) return undefined;
  // Lo que sube de una medida a la siguiente, en decibelios: los golpes.
  const db = levels.map((v) => 10 * Math.log10(v / loudest + 1e-4));
  const onsets = new Float32Array(frames);
  let mean = 0;
  for (let k = 2; k < frames; k++) {
    onsets[k] = Math.max(0, db[k] - Math.max(db[k - 1], db[k - 2]) - 1);
    mean += onsets[k] / frames;
  }
  if (mean <= 0) return undefined;
  for (let k = 0; k < frames; k++) onsets[k] -= mean;
  const same = (lag: number) => {
    if (lag >= frames) return 0;
    let sum = 0;
    for (let k = lag; k < frames; k++) sum += onsets[k] * onsets[k - lag];
    return sum / (frames - lag);
  };
  const power = same(0);
  if (power <= 0) return undefined;
  const perHop = hop / rate;
  // Si vuelve a los uno, dos y cuatro tiempos, es ese; los de siempre, algo por delante de sus mitades y sus dobles.
  const cache = new Map<number, number>();
  const at = (lag: number) => {
    const k = Math.round(lag);
    // Un golpe tocado a mano no cae justo: vale el de al lado.
    if (!cache.has(k)) cache.set(k, Math.max(same(k - 1), same(k), same(k + 1)) / power);
    return cache.get(k)!;
  };
  let best = { score: -Infinity, lag: 0, sure: 0 };
  for (let bpm = SLOWEST; bpm <= FASTEST; bpm += 0.25) {
    const lag = 60 / bpm / perHop;
    const parts = [1, 2, 4].filter((n) => lag * n < frames * 0.75);
    if (parts.length === 0) continue;
    const sure = parts.reduce((sum, n) => sum + at(lag * n), 0) / parts.length;
    const usual = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.8) ** 2);
    const score = sure * (0.6 + 0.4 * usual);
    if (score > best.score) best = { score, lag, sure };
  }
  if (best.sure < 0.05) return undefined;
  // Más fino cuanto más lejos se mire: el error se reparte entre los tiempos.
  let { lag } = best;
  for (const n of [4, 8, 16, 32]) {
    if (lag * n >= frames * 0.8) break;
    const middle = Math.round(lag * n);
    let top = middle;
    const reach = Math.max(2, Math.round(lag * 0.04 * Math.sqrt(n)));
    for (let k = middle - reach; k <= middle + reach; k++) if (same(k) > same(top)) top = k;
    if (same(top) < 0.3 * same(Math.round(best.lag))) break;
    const [a, b, c] = [same(top - 1), same(top), same(top + 1)];
    const bend = a - 2 * b + c;
    lag = (top + (bend < 0 ? (0.5 * (a - c)) / bend : 0)) / n;
  }
  let bpm = 60 / (lag * perHop);
  // Un bucle recortado dura compases justos: si cuadra, su duración es la medida más fina que hay.
  const seconds = x.length / rate;
  const beats = Math.round((seconds * bpm) / 60 / 4) * 4;
  if (beats >= 4 && Math.abs((beats * 60) / seconds / bpm - 1) < 0.01) bpm = (beats * 60) / seconds;
  // Casi siempre es un número redondo.
  const whole = Math.round(bpm);
  return { bpm: Math.abs(bpm - whole) < 0.12 ? whole : Math.round(bpm * 100) / 100, sure: Math.min(1, best.sure) };
}

/** Entre dos golpes de más de esto, se empieza de nuevo. */
const PAUSE = 2.2;

/** El tempo de los golpes marcados a esas horas (en segundos): la recta que mejor pasa por los de la última tanda. */
export function tapTempo(times: readonly number[]): number | undefined {
  let from = times.length - 1;
  while (from > 0 && times[from] - times[from - 1] < PAUSE) from--;
  // Los últimos: quien marca, corrige.
  const all = times.slice(Math.max(from, times.length - 16));
  const n = all.length;
  if (n < 2) return undefined;
  const [mi, mt] = [(n - 1) / 2, all.reduce((a, b) => a + b, 0) / n];
  let [up, down] = [0, 0];
  all.forEach((t, i) => {
    up += (i - mi) * (t - mt);
    down += (i - mi) ** 2;
  });
  return 60 / (up / down);
}
