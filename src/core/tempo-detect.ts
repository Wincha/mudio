/** El tempo de un sonido, y el que se marca a golpes. Puro. */

/** Segundos entre dos medidas de la energía. */
const HOP = 0.005;
const [SLOWEST, FASTEST] = [60, 200];
/** Lo que se escucha como mucho, desde el principio: con dos minutos sobra. */
const LONGEST = 120;
/** Lo que tiene que cuadrar, frente al mejor, el tempo con el que un sonido dura compases justos. */
const LOOP = 0.6;
/** Medidas de cada lado al buscar un golpe grave. */
const SIDE = 8;
/** Segundos de lo más largo que se toma por un bucle: una canción entera cuadra siempre con algún número de compases. */
const LONGEST_LOOP = 60;
/** Segundos que puede sobrarle o faltarle a un bucle para darlo por justo. */
const LOOSE = 0.1;
/** Segundos que puede separarse, de principio a fin, al darle un número redondo. */
const DRIFT = 0.03;

export interface Detected {
  bpm: number;
  /** De 0 a 1, lo que se repite de verdad. Un pad, casi nada. */
  sure: number;
}

/** El tempo, de 80 a 160, con el que dura compases justos. De un sonido demasiado corto, nada. */
export function loopTempo(seconds: number): number | undefined {
  if (seconds < 1) return undefined;
  let bpm = 240 / seconds;
  while (bpm < 80) bpm *= 2;
  while (bpm >= 160) bpm /= 2;
  return bpm;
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
  const score = (bpm: number) => {
    const lag = 60 / bpm / perHop;
    const parts = [1, 2, 4].filter((n) => lag * n < frames * 0.75);
    if (parts.length === 0) return undefined;
    const sure = parts.reduce((sum, n) => sum + at(lag * n), 0) / parts.length;
    const usual = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.8) ** 2);
    return { score: sure * (0.6 + 0.4 * usual), lag, sure };
  };
  const pick = (from: typeof best, bpm: number) => {
    const now = score(bpm);
    return now && now.score > from.score ? now : from;
  };
  for (let bpm = SLOWEST; bpm <= FASTEST; bpm += 0.25) best = pick(best, bpm);
  // Un bombo a contratiempo (cada tres pasos) se repite más que el propio pulso: si con otro tempo dura compases justos, es ese.
  const exact = x.length / rate <= LONGEST_LOOP ? loopTempo(x.length / rate) ?? 0 : 0;
  const whole = [exact / 2, exact, exact * 2].filter((b) => b >= SLOWEST && b <= FASTEST).reduce(pick, { ...best, score: -Infinity });
  if (whole.score > LOOP * best.score) best = whole;
  if (best.sure < 0.05) return undefined;
  // Más fino cuanto más lejos se mire: el error se reparte entre los tiempos.
  let { lag } = best;
  for (const n of [4, 8, 16, 32, 64, 128]) {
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
  if (beats >= 4 && Math.abs((beats * 60) / bpm - seconds) < Math.min(LOOSE, seconds * 0.01)) bpm = (beats * 60) / seconds;
  // Casi siempre es un número redondo.
  const round = Math.round(bpm);
  return { bpm: Math.abs(bpm - round) < Math.min(0.12, Math.max(DRIFT / seconds * bpm, 0.01)) ? round : Math.round(bpm * 100) / 100, sure: Math.min(1, best.sure) };
}

/**
 * Segundos que sobran por delante para que el primer golpe caiga al principio de un compás de cuatro. Lo que haya antes de él, si
 * son compases enteros, se queda.
 */
export function leadIn(x: Float32Array, rate: number, bpm: number): number {
  const hop = Math.max(1, Math.round(rate * HOP));
  const frames = Math.floor(Math.min(x.length, LONGEST * rate) / hop);
  // El pulso lo llevan los graves: con lo demás, un charles a contratiempo mandaría tanto como el bombo.
  const soft = 1 - Math.exp((-2 * Math.PI * 150) / rate);
  const low = new Float32Array(frames);
  let [y, z] = [0, 0];
  for (let k = 0; k < frames; k++) {
    for (let i = k * hop; i < (k + 1) * hop; i++) {
      y += soft * (x[i] - y);
      z += soft * (y - z);
      low[k] += z * z;
    }
  }
  // De antes a después, cada lado con un par de vueltas de un bajo: si no, él solo ya parecería subir y bajar.
  const side = (k: number) => { let sum = 0; for (let i = k; i < k + SIDE; i++) sum += low[i] ?? 0; return sum; };
  const rise = low.map((_, k) => Math.max(0, side(k) - side(k - SIDE)));
  const beat = (60 / bpm / hop) * rate;
  /** Lo que sube cerca de ahí: un golpe no cae siempre en la misma medida. */
  const near = (at: number) => {
    const k = Math.round(at);
    return Math.max(rise[k - 1] ?? 0, rise[k] ?? 0, rise[k + 1] ?? 0);
  };
  let best = { sum: 0, phase: 0, beats: 1 };
  for (let phase = 0; phase < beat; phase++) {
    let [sum, beats] = [0, 0];
    for (let at = phase; at < frames; at += beat) {
      sum += rise[Math.round(at)] + 0.5 * near(at);
      beats++;
    }
    if (sum > best.sum) best = { sum, phase, beats };
  }
  if (best.sum <= 0) return 0;
  let at = best.phase;
  while (at < frames && near(at) < (0.3 * best.sum) / best.beats) at += beat;
  // Dentro de ese trozo, donde empieza de verdad.
  const from = Math.max(0, Math.round((at - 2) * hop));
  const piece = x.subarray(from, Math.round((at + 3) * hop));
  const top = piece.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const quiet = x.subarray(Math.max(0, from - 4 * hop), from).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const first = (from + Math.max(0, piece.findIndex((v) => Math.abs(v) > quiet + 0.1 * (top - quiet)))) / rate;
  const over = first % (240 / bpm);
  // Lo que no se oye no se toca.
  return over < 0.005 || over > 240 / bpm - 0.005 ? 0 : over;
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
