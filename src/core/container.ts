import { readAgreement, type Agreement } from './agreement.ts';
import type { Compression } from './codecs.ts';
import { VERSION } from './version.ts';
import { firstEntry, openZip, zip, type ZipFile } from './zip.ts';

/** Una clase de archivo y la versión en que se guarda ahora. */
export interface Format {
  name: string;
  version: number;
  /** La versión más antigua del formato que puede leer lo que se guarda ahora. */
  compatible: number;
}

/**
 * Lo primero de cada archivo, sin comprimir, para poder leerlo siempre. Su forma no puede cambiar:
 * solo se le pueden añadir datos.
 */
interface Manifest {
  version: number;
  compatible: number;
  /** Versión de mudio que lo guardó. */
  app?: string;
  agreement?: Agreement;
  /** Lo que el archivo dice de sí, para enseñarlo sin abrirlo: en un proyecto, título, autor y género. */
  info?: Record<string, string>;
}
const MANIFEST = 'manifest.json';

/** El archivo es de una versión posterior, y dice que esta no puede leerlo. */
export class NewerFileError extends Error {
  readonly app: string;
  constructor(app: string) {
    super(`Hace falta una versión más nueva de mudio: lo guardó la ${app}`);
    this.app = app;
  }
}

export interface PackOptions {
  /** Con qué se guarda. Es una elección de cada archivo, y no depende de la versión. */
  compression: Compression;
  agreement?: Agreement;
  /** Va en el manifiesto. Vacío, no se apunta. */
  info?: Record<string, string>;
}

/** Un archivo de mudio: un ZIP que empieza diciendo qué es. */
export function pack(
  { name, version, compatible }: Format, files: ZipFile[], { compression, agreement, info }: PackOptions, type?: string,
): Promise<Blob> {
  // `compression` es informativa. La que vale es la que el ZIP apunta en cada pieza.
  const manifest = { format: name, version, compatible, app: VERSION, compression, agreement, ...(info && Object.keys(info).length > 0 && { info }) };
  const bytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  return zip([{ name: MANIFEST, bytes, compression: 'store' }, ...files], compression, type);
}

type Files = ReturnType<typeof openZip>;

/** Lee el principio y comprueba que se puede con lo demás, que se descomprime al pedirlo. */
export async function openContainer(file: ArrayBuffer, format: Format): Promise<{ manifest: Manifest; files: Files; newer: boolean }> {
  const files = openZip(new Uint8Array(file));
  const raw = await readJson(files, MANIFEST);
  const { version, compatible } = raw;
  const valid = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) > 0;
  if (raw.format !== format.name || !valid(version) || !valid(compatible)) throw new Error(`No es de tipo ${format.name}`);
  const app = typeof raw.app === 'string' ? raw.app.slice(0, 50) : undefined;
  if (compatible > format.version) throw new NewerFileError(app ?? '?');
  return { manifest: { version, compatible, app, agreement: readAgreement(raw.agreement) }, files, newer: version > format.version };
}

/** El manifiesto de un archivo de ese formato, leyendo solo su principio. Si no está entero o no es de ese formato, nada. */
export function peekManifest(head: Uint8Array<ArrayBuffer>, format: Format): Record<string, unknown> | undefined {
  const first = firstEntry(head);
  if (first?.name !== MANIFEST) return undefined;
  try {
    const raw = JSON.parse(new TextDecoder().decode(first.bytes)) as unknown;
    return typeof raw === 'object' && raw !== null && (raw as Record<string, unknown>).format === format.name ? raw as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

export async function readJson(files: Files, name: string): Promise<Record<string, unknown>> {
  const bytes = await files.get(name)?.();
  const raw = bytes && JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  if (typeof raw !== 'object' || raw === null) throw new Error(`Falta ${name} o está dañado`);
  return raw as Record<string, unknown>;
}

/** Convierte lo guardado en una versión en lo mismo de la siguiente. */
export type Step = (old: object) => object;

/** Pasa por todos los cambios desde `version`. El primer paso va de la 1 a la 2. */
export const migrate = (raw: object, version: number, steps: Step[]): object =>
  steps.slice(version - 1).reduce((now, step) => step(now), raw);
