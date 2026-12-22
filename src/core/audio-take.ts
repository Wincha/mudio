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
