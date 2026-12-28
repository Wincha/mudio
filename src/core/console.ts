/** Lo que enseña la consola de arriba: el reloj, el espectro y la carga del audio. */

/** Lo que enseña el reloj: lo que ha pasado o lo que queda. */
export const CLOCK_MODES = ['elapsed', 'remaining'] as const;
export type ClockMode = (typeof CLOCK_MODES)[number];
/** Lo que dibuja el visualizador. */
export const VISUALIZERS = ['spectrum', 'wave', 'off'] as const;
export type Visualizer = (typeof VISUALIZERS)[number];

/** Minutos y segundos, y aparte las centésimas, que van más pequeñas. Lo que queda, con un menos. */
export function clockText(seconds: number, remaining = false): { time: string; hundredths: string } {
  const hundredths = Math.floor(Math.max(0, seconds) * 100 + 1e-6);
  const s = Math.floor(hundredths / 100);
  return {
    time: `${remaining ? '−' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
    hundredths: String(hundredths % 100).padStart(2, '0'),
  };
}

/** Los segundos de una hora escrita a mano: «12,4», «1:02.5» o «1:00:01». Sin entenderla, nada. */
export function readTime(text: string): number | undefined {
  const found = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:[.,]\d+)?)$/.exec(text.trim());
  if (!found) return undefined;
  const [hours, minutes] = [Number(found[1] ?? 0), Number(found[2] ?? 0)];
  const seconds = Number(found[3].replace(',', '.'));
  if ((found[2] && seconds >= 60) || (found[1] && minutes >= 60)) return undefined;
  return hours * 3600 + minutes * 60 + seconds;
}

const [LOWEST, HIGHEST] = [30, 16000];
/** En dB por punto. Un seno a toda escala da −14 con la ventana del `AnalyserNode`. */
const [QUIET, LOUD] = [-100, -20];

/**
 * Reparte un espectro (`AnalyserNode.getFloatFrequencyData`, en dB) en bandas iguales al oído, de 30 Hz a 16 kHz.
 * Cada una, de 0 a 1, con lo más fuerte que tenga dentro.
 */
export function bands(db: Float32Array, sampleRate: number, count: number, out: number[] = []): number[] {
  const hz = sampleRate / 2 / db.length;
  const top = Math.min(HIGHEST, sampleRate / 2);
  out.length = count;
  for (let i = 0; i < count; i++) {
    const from = LOWEST * (top / LOWEST) ** (i / count);
    const to = LOWEST * (top / LOWEST) ** ((i + 1) / count);
    // La más estrecha que un punto se queda con el suyo.
    let first = Math.round(from / hz);
    const last = Math.max(first, Math.round(to / hz) - 1);
    let loudest = -Infinity;
    for (; first <= last && first < db.length; first++) loudest = Math.max(loudest, db[first]);
    out[i] = Math.min(1, Math.max(0, (loudest - QUIET) / (LOUD - QUIET)));
  }
  return out;
}

/**
 * Cuánto tarda en calcularse el audio, sobre lo que dura. En el hilo del audio no hay `performance.now()`, solo
 * `Date.now()`, de milisegundo en milisegundo: medido muchas veces, cada bloque cuenta 0 o 1 y la media sale bien.
 */
export class LoadMeter {
  private busy = 0;
  private blocks = 0;
  private readonly blockMs: number;
  private readonly every: number;

  /** `seconds`: cada cuánto da la media. */
  constructor(sampleRate: number, frames: number, seconds: number) {
    this.blockMs = (frames / sampleRate) * 1000;
    this.every = Math.round((seconds * 1000) / this.blockMs);
  }

  /** Lo que ha tardado un bloque. Cuando toca, devuelve la carga, de 0 a 1 (o más, si no da tiempo). */
  block(ms: number): number | undefined {
    this.busy += ms;
    if (++this.blocks < this.every) return undefined;
    const load = this.busy / (this.blocks * this.blockMs);
    this.busy = this.blocks = 0;
    return load;
  }
}
