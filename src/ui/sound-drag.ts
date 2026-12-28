import type { SynthPreset } from '../core/synth-presets.ts';
import type { PluginInfo } from '../core/plugins.ts';
import { opensAnywhere, type FileNode } from '../core/folders.ts';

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

/**
 * Deja soltar aquí un sonido del navegador de archivos o un archivo de fuera. Lo de dentro tiene preferencia. `more`, los demás
 * archivos si se sueltan varios a la vez y ahí caben. `only`, lo que vale de lo que se arrastra desde dentro; de fuera, nada.
 */
export function dropSound(el: HTMLElement, drop: (sound: Sound, e: DragEvent) => void, more?: (sounds: Sound[], e: DragEvent) => void, only?: (sound: Sound) => boolean): void {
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
    // Una canción, una mezcla, un tema o un entorno no van a un canal: los recoge quien los abra.
    if (!sound || opensAnywhere(sound.name)) return;
    e.preventDefault();
    const all = dragged ? [] : [...e.dataTransfer!.files].map(soundOf).filter((s) => !opensAnywhere(s.name));
    if (more && all.length > 1) more(all, e);
    else drop(sound, e);
  });
}
