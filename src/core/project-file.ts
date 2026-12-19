import { readProject, type ProjectState } from './project-state.ts';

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
const MAGIC = 'WSTUDIO1';
const HEADER = MAGIC.length + 4;

/**
 * Un proyecto en un solo archivo: la marca, la longitud del JSON, el JSON y los samples seguidos,
 * en su formato original. De los `external` solo se apunta cuáles son.
 */
export function encodeProject(project: ProjectState, samples: StoredSample[], external: SampleRef[] = []): Blob {
  const json = new TextEncoder().encode(JSON.stringify({
    project, external, samples: samples.map(({ id, name, bytes }) => ({ id, name, size: bytes.byteLength })),
  }));
  const header = new Uint8Array(HEADER);
  new TextEncoder().encodeInto(MAGIC, header);
  new DataView(header.buffer).setUint32(MAGIC.length, json.length, true);
  return new Blob([header, json, ...samples.map((s) => s.bytes)], { type: FILE_TYPE });
}

export function decodeProject(file: ArrayBuffer): { project: ProjectState; samples: StoredSample[]; external: SampleRef[] } {
  if (file.byteLength < HEADER || new TextDecoder().decode(file.slice(0, MAGIC.length)) !== MAGIC) {
    throw new Error('No es un proyecto de web-studio');
  }
  let at = HEADER + new DataView(file).getUint32(MAGIC.length, true);
  if (at > file.byteLength) throw new Error('El archivo está cortado');
  const { project, samples, external = [] } = JSON.parse(new TextDecoder().decode(file.slice(HEADER, at))) as {
    project: unknown; samples: Record<keyof SampleRef, unknown>[]; external?: Record<keyof SampleRef, unknown>[];
  };
  if (!Array.isArray(samples) || !Array.isArray(external)) throw new Error('El proyecto está dañado');
  return {
    project: readProject(project),
    external: external.map(({ id, name, size }) => ({ id: String(id), name: String(name), size: Number(size) })),
    samples: samples.map(({ id, name, size }) => {
      const end = at + Number(size);
      if (!(end >= at && end <= file.byteLength)) throw new Error('El archivo está cortado');
      const bytes = file.slice(at, end);
      at = end;
      return { id: String(id), name: String(name), bytes };
    }),
  };
}
