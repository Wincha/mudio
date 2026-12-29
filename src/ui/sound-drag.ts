import type { SynthPreset } from '../core/synth-presets.ts';
import type { PluginInfo } from '../core/plugins.ts';
import { isSound, opensAnywhere, type FileNode } from '../core/folders.ts';
import { t } from '../i18n/index.ts';

/** Un sonido que todavía no está en el proyecto. */
export interface Sound {
  name: string;
  /** Cómo leerlo o, si es de fábrica, su clave en la biblioteca. */
  source: string | (() => Promise<File>);
  /** Ver `FileNode.near`. */
  near?: FileNode['near'];
  /** No es un archivo, sino un plugin instalado. */
  plugin?: PluginInfo;
  /** Ni eso, sino un preset de fábrica: con qué notas se prueba. */
  preset?: SynthPreset;
  trial?: { notes: readonly number[]; seconds: number };
}

export const soundOf = (file: File): Sound => ({ name: file.name, source: async () => file });

/** El que se está arrastrando. El navegador no deja pasar más que texto entre origen y destino. */
let dragged: Sound | undefined;

export function dragSound(el: HTMLElement, sound: Sound): void {
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    dragged = sound;
    e.dataTransfer!.effectAllowed = 'copy';
    // Firefox no empieza a arrastrar sin datos.
    e.dataTransfer!.setData('text/plain', sound.name);
  });
  el.addEventListener('dragend', () => { dragged = undefined; });
}

/** Los archivos de una carpeta soltada, con los de las que lleve dentro. */
async function filesIn(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) return [await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const inside: FileSystemEntry[] = [];
  // Los da por tandas, hasta que una viene vacía.
  for (let some; (some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))).length > 0;) inside.push(...some);
  return (await Promise.all(inside.map(filesIn))).flat();
}
const byName = new Intl.Collator(undefined, { numeric: true });

/** Lo soltado de fuera de una vez. De las carpetas, solo lo que suena, por orden. */
async function soundsOf(files: File[], folders: FileSystemEntry[]): Promise<Sound[]> {
  const inside = (await Promise.all(folders.map(filesIn))).flat().filter((f) => isSound(f.name) && !f.name.startsWith('.'));
  const all = [...files.filter((f) => !opensAnywhere(f.name)), ...inside.sort((a, b) => byName.compare(a.name, b.name))];
  if (all.length === 0) throw new Error(t('drop.nothing'));
  return all.map(soundOf);
}

/**
 * Deja soltar aquí un sonido del navegador de archivos o un archivo de fuera. Lo de dentro tiene preferencia. `more` recibe varios
 * archivos soltados a la vez, o los de una carpeta; donde no caben, siguen hacia quien los coja. `only`, lo que vale de lo que se arrastra desde dentro; de fuera, nada.
 */
export function dropSound(el: HTMLElement, drop: (sound: Sound, e: DragEvent) => void, more?: (sounds: Promise<Sound[]>, e: DragEvent) => void, only?: (sound: Sound) => boolean): void {
  const welcome = (e: DragEvent) => (only ? dragged !== undefined && only(dragged) : dragged !== undefined || e.dataTransfer?.types.includes('Files'));
  el.addEventListener('dragover', (e) => {
    if (e.defaultPrevented || !welcome(e)) return el.classList.remove('drop');
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
    el.classList.add('drop');
  });
  el.addEventListener('dragleave', (e) => {
    if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove('drop');
  });
  el.addEventListener('drop', (e) => {
    el.classList.remove('drop');
    if (e.defaultPrevented || !welcome(e)) return;
    const file = e.dataTransfer?.files[0];
    const sound = dragged ?? (file && soundOf(file));
    if (!dragged) {
      // Solo se puede preguntar ahora: después, el navegador ya no lo dice.
      const files: File[] = [];
      const folders: FileSystemEntry[] = [];
      for (const item of e.dataTransfer!.items) {
        const entry = item.webkitGetAsEntry?.();
        if (entry?.isDirectory) folders.push(entry);
        else files.push(...[item.getAsFile()].filter((f) => f !== null));
      }
      if (folders.length > 0 || files.filter((f) => !opensAnywhere(f.name)).length > 1) {
        if (!more) return;
        e.preventDefault();
        return more(soundsOf(files, folders), e);
      }
    }
    // Una canción, una mezcla, un tema o un entorno no van a un canal: los recoge quien los abra.
    if (!sound || opensAnywhere(sound.name)) return;
    e.preventDefault();
    drop(sound, e);
  });
}
