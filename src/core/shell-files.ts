import { shell } from './shell.ts';

/**
 * Archivos y carpetas del disco en la aplicación de escritorio, donde la ventana no da los del navegador (macOS y Linux). Tienen
 * lo que la página usa de `FileSystemFileHandle` y `FileSystemDirectoryHandle`, así que el resto no nota la diferencia.
 */
interface Picked { name: string; path: string }
interface Listed { name: string; folder: boolean }

/** La aplicación de Android (`mobile/`). Tiene las mismas órdenes, con direcciones suyas en vez de rutas. */
export const isAndroid = shell !== undefined && /Android/.test(navigator.userAgent);

/** Lo que dice `desktop/src/files.rs` de un fallo, con el nombre que le daría un navegador. */
const ask = async <T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> => {
  try {
    return await shell!.invoke<T>(command, args, headers && { headers });
  } catch (e) {
    throw new DOMException(String(e), 'NotFoundError');
  }
};

const base64 = (piece: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error!);
  reader.readAsDataURL(piece);
});
const PIECE = 1 << 20;
/** Una orden con el contenido de un archivo. En Android la ventana no deja leer lo que lleva una petición: va antes, a trozos y como texto. */
async function send(command: string, content: Blob, args: Record<string, string>): Promise<void> {
  if (!isAndroid) return ask(command, new Uint8Array(await content.arrayBuffer()), { path: encodeURIComponent(args.path) });
  const staged = await ask<number>('bytes_start');
  for (let at = 0; at < content.size; at += PIECE) await ask('bytes_more', { staged, data: await base64(content.slice(at, at + PIECE)) });
  await ask(command, { ...args, staged });
}

abstract class ShellEntry {
  abstract readonly kind: 'file' | 'directory';
  // Como mucho, datos: al guardarlos en IndexedDB se pierden las funciones, y `revive` se las devuelve.
  constructor(readonly name: string, readonly path: string) {}
  async isSameEntry(other: unknown): Promise<boolean> { return (other as ShellEntry).path === this.path; }
}

export class ShellFile extends ShellEntry {
  readonly kind = 'file';
  async getFile(): Promise<File> { return new File([await ask<ArrayBuffer>('file_read', { path: this.path })], this.name); }
  /** Se escribe todo junto al cerrar. */
  async createWritable(): Promise<{ write(part: BlobPart): Promise<void>; close(): Promise<void> }> {
    const parts: BlobPart[] = [];
    return {
      write: async (part) => void parts.push(part),
      close: () => send('file_write', new Blob(parts), { path: this.path }),
    };
  }
  /** Solo si está vacío: es lo que deja un diálogo al elegir dónde guardar. */
  remove(): Promise<void> { return ask('file_discard', { path: this.path }); }
}

export class ShellFolder extends ShellEntry {
  readonly kind = 'directory';
  async *values(): AsyncGenerator<ShellFile | ShellFolder> {
    for (const { name, folder } of await ask<Listed[]>('folder_list', { path: this.path })) yield new (folder ? ShellFolder : ShellFile)(name, this.at(name));
  }
  async getFileHandle(name: string): Promise<ShellFile> { return new ShellFile(name, this.at(name)); }
  async getDirectoryHandle(name: string): Promise<ShellFolder> { return new ShellFolder(name, this.at(name)); }
  private at(name: string): string { return `${this.path.replace(/\/$/, '')}/${name}`; }
}

export const asHandle = (picked: Picked) => new ShellFile(picked.name, picked.path) as unknown as FileSystemFileHandle;

/** Uno que vuelve de IndexedDB. Los del navegador ya vuelven enteros. */
export function revive<T extends FileSystemHandle>(handle: T | undefined): T | undefined {
  if (!handle || !('path' in handle)) return handle;
  const { kind, name, path } = handle as unknown as ShellFile;
  return new (kind === 'file' ? ShellFile : ShellFolder)(name, path) as unknown as T;
}

/** En Android, la ventana no descarga nada: lo deja la aplicación en las descargas del móvil. */
export const toDownloads = isAndroid ? (content: Blob, name: string) => send('file_download', content, { path: name }) : undefined;

/** Mientras suena, Android tiene que saberlo: a una aplicación que no lo dice le quita el sonido al apagar la pantalla o salir de ella. */
export const tellPlaying = (() => {
  let told = false;
  return (on: boolean) => {
    if (!isAndroid || on === told) return;
    told = on;
    void ask('playing', { on }).catch(console.warn);
  };
})();

interface Options { types?: { description: string; accept: Record<string, string[]> }[]; suggestedName?: string }
const chosen = <T>(value: T | null): T => {
  if (value === null) throw new DOMException('', 'AbortError');
  return value;
};
const pick = async (save: boolean, { types = [], suggestedName }: Options) => asHandle(chosen(await ask<Picked | null>('file_pick', {
  save, name: suggestedName, label: types[0]?.description ?? '', extensions: Object.values(types[0]?.accept ?? {}).flat(),
})));

/** Los selectores de Chromium con los diálogos del sistema, si la ventana no los tiene. La de Android dice que sí, pero no hacen nada. */
export function installPickers(): void {
  if (!shell || ('showSaveFilePicker' in window && !isAndroid)) return;
  // Compartir tampoco lo tiene.
  if (isAndroid) Object.assign(navigator, {
    canShare: ({ files = [] }: ShareData) => files.length === 1,
    share: ({ files: [file] = [] }: ShareData) => send('file_share', file, { name: file.name, kind: file.type }),
  });
  Object.assign(window, {
    showSaveFilePicker: (options: Options) => pick(true, options),
    showOpenFilePicker: async (options: Options) => [await pick(false, options)],
    showDirectoryPicker: async () => {
      const { name, path } = chosen(await ask<Picked | null>('folder_pick'));
      return new ShellFolder(name, path);
    },
  });
}
