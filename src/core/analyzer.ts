/**
 * Lo que pinta la ventana del analizador con lo que manda el motor: `SCOPE` muestras de la izquierda y después otras
 * tantas de la derecha, de la más vieja a la más nueva. Puro: sin pantalla ni audio.
 */

/** Tiene que coincidir con `SCOPE` de `fx/analyzer.rs`. */
export const SCOPE = 2048;
/** Lo más bajo que se cuenta, en dB: lo de debajo es silencio. */
const FLOOR = -240;

const window = Float64Array.from({ length: SCOPE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / SCOPE));
const re = new Float64Array(SCOPE);
const im = new Float64Array(SCOPE);

/** Los giros de cada tamaño, que se calculan una vez. */
const turns = new Map<number, { cos: Float64Array; sin: Float64Array }>();
function turnsOf(n: number): { cos: Float64Array; sin: Float64Array } {
  let all = turns.get(n);
  if (!all) {
    const angle = (_: number, i: number) => (-2 * Math.PI * i) / n;
    const angles = Float64Array.from({ length: n / 2 }, angle);
    turns.set(n, all = { cos: angles.map(Math.cos), sin: angles.map(Math.sin) });
  }
  return all;
}

/** FFT de base 2 en su sitio. El afinador hace dos por fotograma: sin crear nada por el camino, va cinco veces más rápido. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const [x, y] = [re[i], im[i]];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = x;
      im[j] = y;
    }
  }
  const { cos, sin } = turnsOf(n);
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const every = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0, turn = 0; k < half; k++, turn += every) {
        const a = start + k;
        const b = a + half;
        const tr = re[b] * cos[turn] - im[b] * sin[turn];
        const ti = re[b] * sin[turn] + im[b] * cos[turn];
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/** Nivel de cada frecuencia (`out`, `SCOPE / 2` de ellas) de los dos lados juntos, en dB: un seno al máximo da 0. */
export function spectrum(samples: Float32Array, out: Float32Array): Float32Array {
  for (let i = 0; i < SCOPE; i++) {
    re[i] = (samples[i] + samples[SCOPE + i]) / 2 * window[i];
    im[i] = 0;
  }
  fft(re, im);
  // La ventana deja la mitad, y cada lado del espectro se lleva otra mitad.
  for (let i = 0; i < out.length; i++) out[i] = Math.max(FLOOR, 20 * Math.log10(4 * Math.hypot(re[i], im[i]) / SCOPE));
  return out;
}

/** La frecuencia que más suena, afinada entre dos puntos del espectro, y su nivel. Si no llega a `floor`, ninguna. */
export function peak(db: Float32Array, rate: number, floor: number): { hz: number; db: number } | undefined {
  let top = 1;
  for (let i = 2; i < db.length - 1; i++) if (db[i] > db[top]) top = i;
  if (db[top] < floor) return undefined;
  const [a, b, c] = [db[top - 1], db[top], db[top + 1]];
  const bend = a - 2 * b + c;
  const shift = bend < 0 ? 0.5 * (a - c) / bend : 0;
  return { hz: (top + shift) * rate / (2 * db.length), db: b - 0.25 * (a - c) * shift };
}

/** Dónde empieza la onda que se ve (`span` muestras): donde sube por cero, lo más tarde que quepa, para que se quede quieta. */
export function trigger(samples: Float32Array, span: number): number {
  const mid = (i: number) => samples[i] + samples[SCOPE + i];
  for (let i = SCOPE - span; i > 0; i--) if (mid(i - 1) < 0 && mid(i) >= 0) return i;
  return SCOPE - span;
}

/** Pico de los dos lados, en dB. */
export function loudest(samples: Float32Array): number {
  let most = 0;
  for (const x of samples) most = Math.max(most, Math.abs(x));
  return 20 * Math.log10(most);
}

/** De 1 (los dos lados iguales, mono) a -1 (en contrafase). Sin nada, `NaN`. */
export function correlation(samples: Float32Array): number {
  let [lr, ll, rr] = [0, 0, 0];
  for (let i = 0; i < SCOPE; i++) {
    const [l, r] = [samples[i], samples[SCOPE + i]];
    lr += l * r;
    ll += l * l;
    rr += r * r;
  }
  return ll * rr > 1e-20 ? lr / Math.sqrt(ll * rr) : NaN;
}
