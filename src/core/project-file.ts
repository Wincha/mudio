import { readAgreement, type Agreement } from './agreement.ts';
import { readProject, type ProjectState } from './project-state.ts';
import { unzip, zip } from './zip.ts';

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

export const EXTENSION = '.wstudio';
/** Propio: con uno genérico, el selector de Chrome ofrecería también ejecutables. */
export const FILE_TYPE = 'application/x-web-studio';
const DOCUMENT = 'project.json';
const FORMAT = 'mudio-project';

export interface ProjectFile {
  project: ProjectState;
  samples: StoredSample[];
  external: SampleRef[];
  /** Quien lo guardó había aceptado el acuerdo de uso. Los proyectos antiguos no lo llevan. */
  agreement?: Agreement;
}

/**
 * Un proyecto en un solo archivo: un ZIP con el documento y, en su carpeta, los samples en su formato
 * original. De los `external` solo se apunta cuáles son.
 */
export function encodeProject(
  project: ProjectState, samples: StoredSample[], external: SampleRef[], agreement: Agreement,
): Promise<Blob> {
  // El número evita que dos se llamen igual; hay caracteres que Windows no admite en un nombre.
  const paths = samples.map(({ name }, i) => `samples/${i + 1} ${name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}`);
  const document = {
    format: FORMAT, agreement, project, external,
    samples: samples.map(({ id, name, bytes }, i) => ({ id, name, size: bytes.byteLength, path: paths[i] })),
  };
  return zip([
    { name: DOCUMENT, bytes: new TextEncoder().encode(JSON.stringify(document)) },
    ...samples.map(({ bytes }, i) => ({ name: paths[i], bytes: new Uint8Array(bytes) })),
  ], FILE_TYPE);
}

const readRef = ({ id, name, size }: Record<keyof SampleRef, unknown>): SampleRef =>
  ({ id: String(id), name: String(name), size: Number(size) });

export async function decodeProject(file: ArrayBuffer): Promise<ProjectFile> {
  if (new TextDecoder().decode(file.slice(0, OLD_MAGIC.length)) === OLD_MAGIC) return decodeOld(file);
  const files = await unzip(new Uint8Array(file));
  const document = files.get(DOCUMENT);
  if (!document) throw new Error('No es un proyecto de mudio');
  const { format, agreement, project, samples, external } = JSON.parse(new TextDecoder().decode(document)) as {
    format: unknown; agreement: unknown; project: unknown;
    samples: Record<keyof SampleRef | 'path', unknown>[]; external: Record<keyof SampleRef, unknown>[];
  };
  if (format !== FORMAT || !Array.isArray(samples) || !Array.isArray(external)) throw new Error('El proyecto está dañado');
  const result: ProjectFile = {
    project: readProject(project), samples: [], external: external.map(readRef), agreement: readAgreement(agreement),
  };
  for (const raw of samples) {
    const ref = readRef(raw);
    const bytes = files.get(String(raw.path));
    // Alguien puede haber abierto el ZIP y quitado un sonido: falta, pero lo demás vale.
    if (bytes) result.samples.push({ id: ref.id, name: ref.name, bytes });
    else result.external.push(ref);
  }
  return result;
}

const OLD_MAGIC = 'WSTUDIO1';

/** El formato anterior al ZIP: la marca, la longitud del JSON, el JSON y los samples seguidos. */
function decodeOld(file: ArrayBuffer): ProjectFile {
  const header = OLD_MAGIC.length + 4;
  let at = header + new DataView(file).getUint32(OLD_MAGIC.length, true);
  if (at > file.byteLength) throw new Error('El archivo está cortado');
  const { project, samples, external = [] } = JSON.parse(new TextDecoder().decode(file.slice(header, at))) as {
    project: unknown; samples: Record<keyof SampleRef, unknown>[]; external?: Record<keyof SampleRef, unknown>[];
  };
  if (!Array.isArray(samples) || !Array.isArray(external)) throw new Error('El proyecto está dañado');
  return {
    project: readProject(project),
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
