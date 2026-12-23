import type { UserFolder } from './environment.ts';
import { ENVIRONMENT_EXTENSION, OLD_ENVIRONMENT_EXTENSION } from './environment.ts';
import { MIXER_EXTENSION } from './mixer-file.ts';
import { isPreset } from './preset-file.ts';
import { EXTENSION, OLD_EXTENSION } from './project-file.ts';
import { OLD_THEME_EXTENSION, THEME_EXTENSION } from './theme.ts';

/** Lo que el programa sabe leer como sonido. */
export const AUDIO_EXTENSIONS = ['.wav', '.ogg', '.mp3', '.flac'];
const endsWith = (name: string, ...extensions: string[]) => extensions.some((x) => name.toLowerCase().endsWith(x));
export const isSound = (name: string) => endsWith(name, ...AUDIO_EXTENSIONS);
export const MIDI_EXTENSIONS = ['.mid', '.midi'];
export const isMidi = (name: string) => endsWith(name, ...MIDI_EXTENSIONS);
/** Un archivo MIDI se abre como una canción más. */
export const isSong = (name: string) => endsWith(name, EXTENSION, OLD_EXTENSION) || isMidi(name);
export const isMixer = (name: string) => endsWith(name, MIXER_EXTENSION);
export const isTheme = (name: string) => endsWith(name, THEME_EXTENSION, OLD_THEME_EXTENSION);
export const isEnvironment = (name: string) => endsWith(name, ENVIRONMENT_EXTENSION, OLD_ENVIRONMENT_EXTENSION);
/** Lo que no va a un canal: se abre soltándolo en cualquier parte. */
export const opensAnywhere = (name: string) => isSong(name) || isMixer(name) || isTheme(name) || isEnvironment(name);

export interface FileNode {
  name: string;
  open(): Promise<File>;
  /** Si lo hay, se puede guardar encima. */
  handle?: FileSystemFileHandle;
}

export interface FolderNode {
  name: string;
  /** Lo que hay dentro ahora, ordenado. Rechaza si ya no se puede leer. */
  list(): Promise<{ folders: FolderNode[]; files: FileNode[] }>;
}

// «Loop 2» va antes que «Loop 10».
const { compare } = new Intl.Collator(undefined, { numeric: true });
const sort = <T extends { name: string }>(all: T[]) => all.sort((a, b) => compare(a.name, b.name));
const wanted = (name: string) => !name.startsWith('.') && (isSound(name) || isSong(name) || isPreset(name));

/** Una carpeta del usuario, para recorrerla por niveles. Solo salen sonidos, canciones, presets y las carpetas de dentro. */
export function browse({ name, handle, files }: UserFolder): FolderNode {
  if (handle) return fromHandle(handle);
  // Los que se eligen sueltos no llevan ruta.
  return fromFiles(name, (files ?? []).map((file) => ({ file, path: (file.webkitRelativePath || `/${file.name}`).split('/').slice(1) })));
}

function fromHandle(handle: FileSystemDirectoryHandle): FolderNode {
  return {
    name: handle.name,
    async list() {
      const folders: FolderNode[] = [];
      const files: FileNode[] = [];
      for await (const entry of handle.values()) {
        if (entry.kind === 'directory') {
          if (!entry.name.startsWith('.')) folders.push(fromHandle(entry as FileSystemDirectoryHandle));
        } else if (wanted(entry.name)) {
          const file = entry as FileSystemFileHandle;
          files.push({ name: file.name, open: () => file.getFile(), handle: file });
        }
      }
      return { folders: sort(folders), files: sort(files) };
    },
  };
}

function fromFiles(name: string, all: { file: File; path: string[] }[]): FolderNode {
  return {
    name,
    async list() {
      const here = all.filter(({ path }) => path.length === 1 && wanted(path[0]));
      const inside = Map.groupBy(all.filter(({ path }) => path.length > 1 && !path[0].startsWith('.')), ({ path }) => path[0]);
      return {
        folders: sort([...inside].map(([name, below]) => fromFiles(name, below.map(({ file, path }) => ({ file, path: path.slice(1) }))))),
        files: sort(here.map(({ file }) => ({ name: file.name, open: async () => file }))),
      };
    },
  };
}

export interface Placed { file: FileNode; path: string }

/** Todo lo que hay en una carpeta, también dentro de las de dentro. Las que no se puedan leer se saltan. */
export async function* walk(folder: FolderNode, path = folder.name): AsyncGenerator<Placed> {
  const { folders, files } = await folder.list().catch(() => ({ folders: [], files: [] }));
  for (const file of files) yield { file, path: `${path}/${file.name}` };
  for (const f of folders) yield* walk(f, `${path}/${f.name}`);
}

const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Si están todas las palabras de lo que se busca, en cualquier orden y sin mirar acentos ni mayúsculas. Vale también la carpeta. */
export function matcher(query: string): (path: string) => boolean {
  const words = bare(query).split(/\s+/).filter(Boolean);
  return (path) => {
    const text = bare(path);
    return words.every((w) => text.includes(w));
  };
}
