import { decodeSample } from './decode.ts';
import { extraSound } from './extra-sounds.ts';
import { createKit } from './kit.ts';
import { mediaKind } from './media.ts';
import type { SampleRef, StoredSample } from './project-file.ts';
import { recording } from './recordings.ts';
import type { SampleData } from './types.ts';

/** Clave del sample de un canal vacío: silencio, sin que falte nada. */
export const EMPTY = 'empty';
const SILENCE: SampleData = { sampleRate: 48000, channels: [new Float32Array(4800)] };

/**
 * Samples del proyecto por clave. De los del usuario se guarda el archivo original, que ocupa
 * mucho menos que el audio decodificado; este se vuelve a sacar si hace falta, por ejemplo al deshacer.
 * Uno que falta suena a silencio hasta que aparece: un proyecto siempre se puede abrir.
 */
export class SampleLibrary {
  private readonly files = new Map<string, StoredSample>();
  private readonly missing = new Map<string, SampleRef>();
  private readonly decoded = new Map<string, WeakRef<SampleData>>();
  private readonly keys = new WeakMap<SampleData, string>();

  constructor(private readonly ctx: Parameters<typeof decodeSample>[0]) {
    this.keys.set(SILENCE, EMPTY);
  }

  /** Lee un archivo del usuario y se lo queda. Lanza, sin cambiar nada, si no tiene sonido que se pueda leer. */
  async add(file: File): Promise<SampleData> {
    const id = crypto.randomUUID();
    const bytes = await file.arrayBuffer();
    const sample = await this.decode(bytes);
    this.files.set(id, { id, name: file.name, bytes });
    return this.remember(id, sample);
  }

  /** Se queda un archivo que no es de sonido: una foto o un vídeo. Devuelve su clave. */
  async keep(file: File): Promise<string> {
    const id = crypto.randomUUID();
    this.files.set(id, { id, name: file.name, bytes: await file.arrayBuffer() });
    return id;
  }

  /** Pone ese archivo como el sample de esa clave. Lanza, sin cambiar nada, si no se puede leer. */
  async provide(id: string, file: File): Promise<SampleData> {
    const bytes = await file.arrayBuffer();
    const { sampleRate } = this.ctx;
    // Una foto, o un vídeo mudo, no tiene sonido que leer.
    const sample = await this.decode(bytes).catch((e: unknown) => {
      if (!mediaKind(file.name)) throw e;
      return { sampleRate, channels: [new Float32Array(Math.round(sampleRate / 10))] };
    });
    this.files.set(id, { id, name: file.name, bytes });
    this.missing.delete(id);
    return this.remember(id, sample);
  }

  /** Lo que viene con un proyecto: los samples que trae y los que solo nombra. */
  store(samples: StoredSample[], external: SampleRef[] = []): void {
    for (const s of samples) {
      this.files.set(s.id, s);
      // Si faltaba, lo que se recuerda de él es silencio.
      if (this.missing.delete(s.id)) this.decoded.delete(s.id);
    }
    for (const ref of external) if (!this.files.has(ref.id)) this.missing.set(ref.id, ref);
  }

  idOf(sample: SampleData): string {
    const id = this.keys.get(sample);
    if (!id) throw new Error('Sample fuera de la biblioteca');
    return id;
  }

  /** Nunca falla: si el sample no está o no se puede leer, queda apuntado como que falta. */
  async get(id: string): Promise<SampleData> {
    if (id === EMPTY) return SILENCE;
    const ready = this.decoded.get(id)?.deref();
    if (ready) return ready;
    const name = id.startsWith('kit:') ? id.slice(4) : undefined;
    const kit = name !== undefined && (createKit().find((k) => k.name === name)?.sample ?? extraSound(name));
    if (kit) return this.remember(id, kit);
    // Sin red, y sin haberla guardado antes, falta como cualquier otro.
    const recorded = name !== undefined && await recording(name).catch((e: unknown) => console.error(e));
    if (recorded) return this.remember(id, await decodeSample(this.ctx, recorded));
    const file = this.files.get(id);
    if (file) {
      try {
        return this.remember(id, await this.decode(file.bytes));
      } catch (e) {
        console.error(e);
        this.files.delete(id);
        this.missing.set(id, { id, name: file.name, size: file.bytes.byteLength });
      }
    }
    if (!this.missing.has(id)) this.missing.set(id, { id, name: id.replace(/^kit:/, ''), size: 0 });
    const { sampleRate } = this.ctx;
    return this.remember(id, { sampleRate, channels: [new Float32Array(Math.round(sampleRate / 10))] });
  }

  /** Los archivos del usuario entre esas claves. */
  filesOf(ids: Iterable<string>): StoredSample[] {
    return [...new Set(ids)].flatMap((id) => this.files.get(id) ?? []);
  }

  /** Los que faltan entre esas claves. */
  missingOf(ids: Iterable<string>): SampleRef[] {
    return [...new Set(ids)].flatMap((id) => this.missing.get(id) ?? []);
  }

  /** Lee un sonido sin quedárselo: para oír algo que no es del proyecto. */
  decode(bytes: ArrayBuffer): Promise<SampleData> {
    // Decodificar vacía el búfer que recibe: se le da una copia.
    return decodeSample(this.ctx, bytes.slice(0));
  }

  private remember(id: string, sample: SampleData): SampleData {
    this.decoded.set(id, new WeakRef(sample));
    this.keys.set(sample, id);
    return sample;
  }
}
