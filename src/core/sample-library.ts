import { decodeSample } from './decode.ts';
import { createKit } from './kit.ts';
import type { StoredSample } from './project-file.ts';
import type { SampleData } from './types.ts';

/**
 * Samples del proyecto por clave. De los del usuario se guarda el archivo original, que ocupa
 * mucho menos que el audio decodificado; este se vuelve a sacar si hace falta, por ejemplo al deshacer.
 */
export class SampleLibrary {
  private readonly files = new Map<string, StoredSample>();
  private readonly decoded = new Map<string, WeakRef<SampleData>>();
  private readonly keys = new WeakMap<SampleData, string>();

  constructor(private readonly ctx: BaseAudioContext) {}

  /** Lee un archivo del usuario y se lo queda. */
  async add(file: File): Promise<SampleData> {
    const bytes = await file.arrayBuffer();
    const id = crypto.randomUUID();
    const sample = await this.decode(id, bytes);
    this.files.set(id, { id, name: file.name, bytes });
    return sample;
  }

  /** Archivos que vienen con un proyecto. */
  store(samples: StoredSample[]): void {
    for (const s of samples) this.files.set(s.id, s);
  }

  idOf(sample: SampleData): string {
    const id = this.keys.get(sample);
    if (!id) throw new Error('Sample fuera de la biblioteca');
    return id;
  }

  async get(id: string): Promise<SampleData> {
    const ready = this.decoded.get(id)?.deref();
    if (ready) return ready;
    if (id.startsWith('kit:')) {
      const found = createKit().find(({ name }) => `kit:${name}` === id);
      if (found) return this.remember(id, found.sample);
    }
    const file = this.files.get(id);
    if (!file) throw new Error('Falta un sample del proyecto');
    return this.decode(id, file.bytes);
  }

  /** Los archivos del usuario entre esas claves. */
  filesOf(ids: Iterable<string>): StoredSample[] {
    return [...new Set(ids)].flatMap((id) => this.files.get(id) ?? []);
  }

  private async decode(id: string, bytes: ArrayBuffer): Promise<SampleData> {
    // Decodificar vacía el búfer que recibe: se le da una copia.
    return this.remember(id, await decodeSample(this.ctx, bytes.slice(0)));
  }

  private remember(id: string, sample: SampleData): SampleData {
    this.decoded.set(id, new WeakRef(sample));
    this.keys.set(sample, id);
    return sample;
  }
}
