/** Un trozo de lo que entra, tal como llega: los dos lados y el frame del contexto en el que empieza. */
export interface InputChunk {
  frame: number;
  sides: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
}

/** Lo que se va grabando de la entrada de audio. */
export class AudioTake {
  private readonly chunks: InputChunk[] = [];
  /** El frame siguiente al último que ha llegado. */
  end = 0;

  push(chunk: InputChunk): void {
    this.chunks.push(chunk);
    this.end = Math.max(this.end, chunk.frame + chunk.sides[0].length);
  }

  /** De `from` hasta lo último que llegó, cada lado seguido. Lo que falte es silencio, para no mover lo demás. Vacío, nada. */
  cut(from: number): InputChunk['sides'] | undefined {
    const length = this.end - from;
    if (length <= 0) return undefined;
    const sides: InputChunk['sides'] = [new Float32Array(length), new Float32Array(length)];
    for (const { frame, sides: pcm } of this.chunks) {
      const skip = Math.max(0, from - frame);
      if (skip < pcm[0].length) pcm.forEach((x, i) => sides[i].set(x.subarray(skip), frame + skip - from));
    }
    return sides;
  }
}

/** Muestras seguidas en el tope para que sea saturar, y no un pico que llega justo. */
const FLAT = 3;
/** Segundos sin saturar para que lo siguiente cuente como otra vez. */
const APART = 0.25;

/** Cuántas veces ha saturado lo grabado, en cualquiera de sus lados: eso ya no se arregla después. */
export function overloads(sides: readonly Float32Array[], rate: number): number {
  let [times, last] = [0, -Infinity];
  const runs = sides.map(() => 0);
  for (let i = 0; i < (sides[0]?.length ?? 0); i++) {
    for (let s = 0; s < sides.length; s++) {
      runs[s] = Math.abs(sides[s][i]) >= 0.999 ? runs[s] + 1 : 0;
      if (runs[s] < FLAT) continue;
      if (i - last > APART * rate) times++;
      last = i;
    }
  }
  return times;
}

/** El bucle en el que se ha grabado: sus pasos, y los segundos de la primera vuelta y de las demás. */
export interface TakeLoop { start: number; end: number; first: number; lap: number }

/** Dónde va cada toma: su paso, los segundos de la grabación que se salta y, si no llega al final de esta, lo que dura. */
export interface Laps {
  clips: { start: number; skip: number; length?: number }[];
  /** La que suena: la última entera. */
  best: number;
}

/** Menos segundos que estos al final no son otra toma: es lo que se tarda en parar. */
const SHORTEST = 0.5;

/** Parte en vueltas lo que se grabó en bucle desde el paso `from`. */
export function lapsOf(seconds: number, from: number, { start, end, first, lap }: TakeLoop): Laps {
  const clips: Laps['clips'] = [];
  let whole = 0;
  for (let skip = 0; clips.length === 0 || seconds - skip >= SHORTEST; skip = Math.round((first + (clips.length - 1) * lap) * 1e6) / 1e6) {
    const at = clips.length === 0 ? from : start;
    const full = seconds - skip >= (clips.length === 0 ? first : lap) - 1e-6;
    clips.push({ start: at, skip, ...(full && { length: end - at }) });
    if (full) whole = clips.length;
  }
  return { clips, best: Math.max(0, whole - 1) };
}
