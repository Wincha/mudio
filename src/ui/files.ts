import { NewerFileError } from '../core/container.ts';
import type { FolderKind, UserFolder } from '../core/environment.ts';
import { toDownloads } from '../core/shell-files.ts';
import { CompressionError } from '../core/zip.ts';
import { t, type Key } from '../i18n/index.ts';

/** Una clase de archivo que se guarda y se abre. */
export interface FileKind {
  /** Nombre que enseña el selector. */
  name(): string;
  /** Con la que se guarda. */
  extension: string;
  /** Otras con las que también se abre. */
  also?: string[];
  type: string;
}

/** Por qué no se ha podido abrir un archivo. `otherwise`, si no es por ser de una versión más nueva. */
export function explain(error: unknown, file: string, otherwise: Key): string {
  if (error instanceof NewerFileError) return t('file.tooNew', { file, version: error.app });
  if (error instanceof CompressionError) return t('file.codec', { file, method: error.method });
  return t(otherwise, { file });
}

/** Los selectores de Chromium, que TypeScript no conoce. Son los que permiten guardar encima y recordar carpetas. */
interface Pickers {
  showSaveFilePicker?(options: object): Promise<FileSystemFileHandle>;
  showOpenFilePicker?(options: object): Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?(options: object): Promise<FileSystemDirectoryHandle>;
}
const native = window as unknown as Pickers;

const extensions = ({ extension, also = [] }: FileKind) => [extension, ...also];
const only = ({ name, type }: FileKind, accept: string[]) => ({
  types: [{ description: name(), accept: { [type]: accept } }], excludeAcceptAllOption: true,
});

// Todo lo que abre un selector hay que llamarlo directamente desde un gesto: después, el navegador no deja.

/** Si se puede guardar donde diga el usuario, y no solo descargar. */
export const canSave = () => native.showSaveFilePicker !== undefined;

/** Pregunta dónde guardar. Rechaza con `AbortError` si el usuario cancela. */
export const pickDestination = (kind: FileKind, name: string): Promise<FileSystemFileHandle> =>
  native.showSaveFilePicker!({ ...only(kind, [kind.extension]), suggestedName: `${name}${kind.extension}` });

export async function writeFile(handle: FileSystemFileHandle, content: Blob): Promise<void> {
  const file = await handle.createWritable();
  await file.write(content);
  await file.close();
}

/** Guarda donde diga el usuario o, si no se puede, descarga. Da el nombre con el que queda. */
export async function saveAs(kind: FileKind, name: string, content: Promise<Blob>): Promise<string> {
  // Sin lo que Windows no deja en un nombre de archivo.
  const clean = name.replace(/[\\/:*?"<>|]/g, '_');
  if (canSave()) {
    const to = await pickDestination(kind, clean);
    await writeFile(to, await content);
    return to.name;
  }
  await download(await content, clean + kind.extension);
  return clean + kind.extension;
}

export async function download(content: Blob, name: string): Promise<void> {
  if (toDownloads) return toDownloads(content, name);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

let choosing: HTMLInputElement | undefined;
/** Está en la página mientras se elige: suelto, a Safari se le puede ir de la memoria antes de que avise. */
function input(options: { accept?: string; webkitdirectory?: boolean; multiple?: boolean }): Promise<File[]> {
  // Hay navegadores que no dicen que se ha cancelado: aquel ya no hace falta.
  choosing?.remove();
  return new Promise((resolve) => {
    const el = choosing = Object.assign(document.createElement('input'), { type: 'file', hidden: true, ...options });
    const end = (files: File[]) => {
      el.remove();
      resolve(files);
    };
    el.onchange = () => end([...el.files ?? []]);
    el.oncancel = () => end([]);
    document.body.append(el);
    el.click();
  });
}

/** Un archivo con una de esas extensiones; nada si se cancela. */
export const pickAny = async (accept: string): Promise<File | undefined> => (await input({ accept }))[0];

/** Con `handle`, se podrá guardar encima. Nada si se cancela. */
export async function pickFile(kind: FileKind): Promise<{ file: File; handle?: FileSystemFileHandle } | undefined> {
  if (!canSave() || !native.showOpenFilePicker) {
    // El iPhone y el iPad no dejan elegir archivos de una extensión que no conocen.
    const file = await pickAny(matchMedia('(pointer: coarse)').matches ? '' : extensions(kind).join(','));
    return file && { file };
  }
  try {
    const [handle] = await native.showOpenFilePicker(only(kind, extensions(kind)));
    return { file: await handle.getFile(), handle };
  } catch (e) {
    if ((e as Error).name === 'AbortError') return undefined;
    throw e;
  }
}

/** Varios de una vez, donde se pueda. Ninguno si se cancela. */
export async function pickFiles(kind: FileKind): Promise<{ file: File; handle?: FileSystemFileHandle }[]> {
  if (!canSave() || !native.showOpenFilePicker) {
    const accept = matchMedia('(pointer: coarse)').matches ? '' : extensions(kind).join(',');
    return (await input({ accept, multiple: true })).map((file) => ({ file }));
  }
  try {
    const handles = await native.showOpenFilePicker({ ...only(kind, extensions(kind)), multiple: true });
    return await Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
  } catch (e) {
    if ((e as Error).name === 'AbortError') return [];
    throw e;
  }
}

/** Una carpeta, con permiso para leerla. Nada si se cancela. */
export async function pickFolder(kind: FolderKind): Promise<UserFolder | undefined> {
  if (!native.showDirectoryPicker) {
    // Donde no se pueden elegir carpetas, como en muchos teléfonos, valen archivos sueltos.
    const whole = 'webkitdirectory' in HTMLInputElement.prototype;
    const files = await input(whole ? { webkitdirectory: true } : { multiple: true });
    return files.length > 0 ? { name: files[0].webkitRelativePath.split('/')[0] || t('browser.loose'), files } : undefined;
  }
  try {
    const handle = await native.showDirectoryPicker({ id: kind === 'folders' ? 'sounds' : 'songs', mode: 'read' });
    return { name: handle.name, handle };
  } catch (e) {
    if ((e as Error).name === 'AbortError') return undefined;
    throw e;
  }
}
