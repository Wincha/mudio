import type { Agreement } from './agreement.ts';
import { openContainer, pack, peekManifest, readJson, type Format, type PackOptions } from './container.ts';
import { idsIn, keepTables, packTables } from './own-tables.ts';
import { PROJECT_COMPATIBLE, PROJECT_VERSION, readInfo, readProject, type ProjectInfo, type ProjectState } from './project-state.ts';

/** Lo que hace falta para volver a encontrar un sample. */
export interface SampleRef {
  id: string;
  /** Nombre del archivo. */
  name: string;
  size: number;
}

/** Archivo de audio del usuario, tal como lo cargó. */
export interface StoredSample {
  id: string;
  name: string;
  bytes: ArrayBuffer;
}

export const EXTENSION = '.mudio';
/** La de los proyectos de antes. El contenido es el mismo: se abren y se guardan encima igual. */
export const OLD_EXTENSION = '.wstudio';
/** Propio: con uno genérico, el selector de Chrome ofrecería también ejecutables. */
export const FILE_TYPE = 'application/x-web-studio';
const DOCUMENT = 'project.json';
const FORMAT: Format = { name: 'mudio-project', version: PROJECT_VERSION, compatible: PROJECT_COMPATIBLE };

export interface ProjectFile {
  project: ProjectState;
  samples: StoredSample[];
  external: SampleRef[];
  /** Quien lo guardó había aceptado el acuerdo de uso. Los proyectos antiguos no lo llevan. */
  agreement?: Agreement;
  /** Versión de mudio que lo guardó, si se sabe. */
  app?: string;
  /** Es de una versión posterior: se ha podido leer, pero quizá no todo. */
  newer: boolean;
}

/**
 * Un proyecto en un solo archivo: el contenedor con el documento y, en su carpeta, los samples en su
 * formato original. De los `external` solo se apunta cuáles son.
 */
export function encodeProject(
  project: ProjectState, samples: StoredSample[], external: SampleRef[], options: PackOptions,
): Promise<Blob> {
  // Lo que enseña el navegador de archivos va también delante, donde se lee sin abrir lo demás.
  const { title, author, genre } = project.info;
  const info = Object.fromEntries(Object.entries({ title, author, genre }).filter(([, v]) => v)) as Record<string, string>;
  return encodeDocument(FORMAT, FILE_TYPE, project, samples, external, { ...options, info });
}

/** Lo mismo, para otra clase de archivo que lleve un proyecto dentro. */
export function encodeDocument(
  format: Format, type: string, project: ProjectState, samples: StoredSample[], external: SampleRef[], options: PackOptions,
): Promise<Blob> {
  // El número evita que dos se llamen igual; hay caracteres que Windows no admite en un nombre.
  const paths = samples.map(({ name }, i) => `samples/${i + 1} ${name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}`);
  const document = {
    project, external, tables: tablesIn(project),
    samples: samples.map(({ id, name, bytes }, i) => ({ id, name, size: bytes.byteLength, path: paths[i] })),
  };
  return pack(format, [
    { name: DOCUMENT, bytes: new TextEncoder().encode(JSON.stringify(document)) },
    ...samples.map(({ bytes }, i) => ({ name: paths[i], bytes: new Uint8Array(bytes) })),
  ], options, type);
}

/** Lo que hay que leer de un archivo para saber lo que dice de sí. */
export const SONG_HEAD = 8192;

/** Lo que dice de sí un archivo de ese formato, leyendo solo su principio. */
export async function infoOf(format: Format, file: Blob): Promise<Record<string, unknown>> {
  const { info } = peekManifest(new Uint8Array(await file.slice(0, SONG_HEAD).arrayBuffer()), format) ?? {};
  return typeof info === 'object' && info !== null ? info as Record<string, unknown> : {};
}

/** Título, autor y género de un proyecto, leyendo solo su principio. Los de antes no lo dicen. */
export async function songInfo(file: Blob): Promise<Pick<ProjectInfo, 'title' | 'author' | 'genre'>> {
  const { title, author, genre } = readInfo(await infoOf(FORMAT, file));
  return { ...(title && { title }), ...(author && { author }), ...(genre && { genre }) };
}

/** Las tablas de ondas propias que suenan en un proyecto. */
export const tablesIn = ({ channels }: ProjectState) => packTables(idsIn(channels.flatMap((c) => (c.synth ? [c.synth.params] : []))));

const readRef = ({ id, name, size }: Record<keyof SampleRef, unknown>): SampleRef =>
  ({ id: String(id), name: String(name), size: Number(size) });

export async function decodeProject(file: ArrayBuffer): Promise<ProjectFile> {
  if (new TextDecoder().decode(file.slice(0, OLD_MAGIC.length)) === OLD_MAGIC) return decodeOld(file);
  return decodeDocument(FORMAT, file);
}

/** Lo que escribe `encodeDocument`. */
export async function decodeDocument(format: Format, file: ArrayBuffer): Promise<ProjectFile> {
  const { manifest, files, newer } = await openContainer(file, format);
  const { project, samples, external, tables } = await readJson(files, DOCUMENT);
  if (!Array.isArray(samples) || !Array.isArray(external)) throw new Error('El proyecto está dañado');
  keepTables(tables);
  const inside = await Promise.all(samples.map(async (raw) => ({ ref: readRef(raw), bytes: await files.get(String(raw.path))?.() })));
  return {
    project: readProject(project, Math.min(manifest.version, PROJECT_VERSION)),
    samples: inside.flatMap(({ ref: { id, name }, bytes }) => (bytes ? [{ id, name, bytes }] : [])),
    // Alguien puede haber abierto el ZIP y quitado un sonido: falta, pero lo demás vale.
    external: [...external.map(readRef), ...inside.filter((x) => !x.bytes).map((x) => x.ref)],
    agreement: manifest.agreement, app: manifest.app, newer,
  };
}

const OLD_MAGIC = 'WSTUDIO1';

/** El formato anterior al contenedor: la marca, la longitud del JSON, el JSON y los samples seguidos. */
function decodeOld(file: ArrayBuffer): ProjectFile {
  const header = OLD_MAGIC.length + 4;
  let at = header + new DataView(file).getUint32(OLD_MAGIC.length, true);
  if (at > file.byteLength) throw new Error('El archivo está cortado');
  const { project, samples, external = [] } = JSON.parse(new TextDecoder().decode(file.slice(header, at))) as {
    project: unknown; samples: Record<keyof SampleRef, unknown>[]; external?: Record<keyof SampleRef, unknown>[];
  };
  if (!Array.isArray(samples) || !Array.isArray(external)) throw new Error('El proyecto está dañado');
  return {
    newer: false,
    project: readProject(project, 1),
    external: external.map(readRef),
    samples: samples.map(readRef).map(({ id, name, size }) => {
      const end = at + size;
      if (!(end >= at && end <= file.byteLength)) throw new Error('El archivo está cortado');
      const bytes = file.slice(at, end);
      at = end;
      return { id, name, bytes };
    }),
  };
}
