import { findSamples, isReadable, type Environment, type UserFolder } from '../core/environment.ts';
import type { SampleRef } from '../core/project-file.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { AUDIO_FILES } from './channel-menu.ts';
import { pickAny } from './files.ts';
import { button } from './settings.ts';
import { findWindow, openWindow } from './window.ts';
import { showError } from './hint.ts';

export interface MissingHost {
  /** Samples que faltan en el proyecto abierto, con los canales que los usan. */
  list(): { ref: SampleRef; users: string[] }[];
  /** Pone ese archivo en su sitio. Rechaza con un mensaje legible. */
  provide(ref: SampleRef, file: File): Promise<void>;
  /** Hay samples nuevos: los canales tienen que cogerlos. */
  found(): void;
  addFolder(): Promise<UserFolder | undefined>;
  hint(text: string): void;
}

/** Busca los samples que faltan en un proyecto y, si no aparecen, pregunta dónde están. */
export function createMissing(env: Environment, host: MissingHost) {
  let refresh = () => {};

  /** Busca en esas carpetas. Contesta si ya están todos. */
  async function search(folders: UserFolder[]): Promise<boolean> {
    const missing = host.list().map(({ ref }) => ref);
    const found = await findSamples(folders, missing);
    let note = '';
    for (const ref of missing) {
      const match = found.get(ref.id);
      if (!match) continue;
      try {
        await host.provide(ref, match.file);
        if (!match.exact) note = t('missing.different', { file: ref.name });
      } catch (e) {
        // Uno que no se puede leer sigue en la lista; los demás no tienen la culpa.
        note = (e as Error).message;
      }
    }
    if (found.size > 0) host.found();
    if (note) host.hint(note);
    return host.list().length === 0;
  }

  function open(): void {
    const opened = findWindow('missing');
    if (opened) {
      opened.rescue();
      return refresh();
    }
    openWindow({
      id: 'missing', title: () => t('missing'),
      tabs: [{ id: 'missing', label: () => t('missing'), icon: '', createGui, destroyGui: () => { refresh = () => {}; } }],
    });
  }

  function createGui(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'settings';
    const text = (key: Key) => {
      const p = tag(document.createElement('p'), 'text', key);
      p.className = 'dim';
      return p;
    };
    const list = document.createElement('ul');
    list.className = 'folder-list';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    let busy = false;
    const run = (work: () => Promise<unknown>) => {
      if (busy) return;
      busy = true;
      tag(status, 'text', 'missing.searching');
      work().catch((e: Error) => {
        console.error(e);
        showError(e.message);
      }).finally(() => {
        busy = false;
        refresh();
      });
    };
    const known = button('missing.search', () => run(async () => {
      const readable = [];
      for (const f of env.folders) if (await isReadable(f, true)) readable.push(f);
      await search(readable);
    }));
    const other = button('missing.folder', () => run(async () => {
      const folder = await host.addFolder();
      if (folder) await search([folder]);
    }));
    refresh = () => {
      const missing = host.list();
      if (missing.length === 0) {
        host.hint(t('missing.none'));
        findWindow('missing')?.close();
        return;
      }
      status.removeAttribute('data-t');
      status.textContent = '';
      known.disabled = env.folders.length === 0;
      list.replaceChildren(...missing.map(({ ref, users }) => {
        const row = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'folder-name';
        name.textContent = ref.name;
        const who = document.createElement('span');
        who.className = 'dim';
        who.textContent = users.join(', ');
        row.append(name, who, button('missing.locate', () => run(async () => {
          const file = await pickAny(AUDIO_FILES);
          if (!file) return;
          await host.provide(ref, file);
          host.found();
        })));
        return row;
      }));
    };
    const actions = document.createElement('div');
    actions.className = 'line';
    actions.append(known, other);
    el.append(text('missing.tip'), list, actions, status);
    refresh();
    return el;
  }

  return {
    open,
    /** Tras abrir un proyecto: mira donde ya hay permiso y solo pregunta si hace falta. */
    async check(): Promise<void> {
      if (host.list().length === 0) return;
      const readable = [];
      for (const f of env.folders) if (await isReadable(f)) readable.push(f);
      if (readable.length > 0 && await search(readable)) return;
      open();
    },
  };
}
