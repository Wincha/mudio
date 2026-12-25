import { shell } from './shell.ts';

/**
 * Archivos y carpetas del disco en la aplicación de escritorio, donde la ventana no da los del navegador (macOS y Linux). Tienen
 * lo que la página usa de `FileSystemFileHandle` y `FileSystemDirectoryHandle`, así que el resto no nota la diferencia.
 */
interface Picked { name: string; path: string }
interface Listed { name: string; folder: boolean }

/** Lo que dice `desktop/src/files.rs` de un fallo, con el nombre que le daría un navegador. */
const ask = async <T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> => {
  try {
    return await shell!.invoke<T>(command, args, headers && { headers });
  } catch (e) {
    throw new DOMException(String(e), 'NotFoundError');
  }
};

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
      close: async () => {
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        await ask('file_write', bytes, { path: encodeURIComponent(this.path) });
      },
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

interface Options { types?: { description: string; accept: Record<string, string[]> }[]; suggestedName?: string }
const chosen = <T>(value: T | null): T => {
  if (value === null) throw new DOMException('', 'AbortError');
  return value;
};
const pick = async (save: boolean, { types = [], suggestedName }: Options) => asHandle(chosen(await ask<Picked | null>('file_pick', {
  save, name: suggestedName, label: types[0]?.description ?? '', extensions: Object.values(types[0]?.accept ?? {}).flat(),
})));

/** Los selectores de Chromium con los diálogos del sistema, si la ventana no los tiene. */
export function installPickers(): void {
  if (!shell || 'showSaveFilePicker' in window) return;
  Object.assign(window, {
    showSaveFilePicker: (options: Options) => pick(true, options),
    showOpenFilePicker: async (options: Options) => [await pick(false, options)],
    showDirectoryPicker: async () => {
      const { name, path } = chosen(await ask<Picked | null>('folder_pick'));
      return new ShellFolder(name, path);
    },
  });
}
