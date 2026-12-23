import { isReadable, saveEnvironment, type Environment, type FolderKind, type UserFolder } from '../core/environment.ts';
import { isPreset } from '../core/preset-file.ts';
import { browse, isSong, type FileNode, type FolderNode } from '../core/folders.ts';
import { songInfo } from '../core/project-file.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { isCompact, onLayout } from './layout.ts';
import type { FileAction } from './project.ts';
import { make } from './settings.ts';
import { dragSound, type Sound } from './sound-drag.ts';
import { findWindow, openWindow } from './window.ts';
import { showError } from './hint.ts';

export interface BrowserHost {
  /** Nuevo, abrir, guardar… */
  files: FileAction[];
  /** Sonidos que vienen con el programa. */
  factory: Sound[];
  /** Canciones que vienen con el programa, antes que las de las carpetas. */
  demos: { name: Key; genre: string; open(): void }[];
  /** Lo hace sonar, en lugar de lo que sonara. */
  preview(sound: Sound): void;
  /** Carga en el canal elegido. El punto es donde preguntar, si hace falta. */
  use(sound: Sound, x: number, y: number): void;
  openSong(file: FileNode): void;
  addFolder(kind: FolderKind): Promise<UserFolder | undefined>;
  allow(kind: FolderKind, folder: UserFolder): Promise<void>;
  /** El panel se ha abierto o cerrado: el espacio de trabajo ha cambiado. */
  moved(): void;
  hint(text: string): void;
}

export interface Browser {
  /** Abre o cierra: un panel a la izquierda o, en pantallas pequeñas, una ventana. */
  toggle(): void;
  /** Las carpetas o los botones han podido cambiar. */
  refresh(): void;
}

const ICONS = {
  folder: '<svg viewBox="0 0 16 16"><path d="M1.5 13V3.5h4.5l1.5 2h7V13z"/></svg>',
  sound: '<svg viewBox="0 0 16 16"><path d="M2 7v2M5 4.5v7M8 2.5v11M11 5v6M14 7v2"/></svg>',
  song: '<svg viewBox="0 0 16 16"><path d="M1.5 4h6M1.5 8h4M1.5 12h7M10 4h4.5M8 8h6.5M11 12h3.5"/></svg>',
  use: '<svg viewBox="0 0 16 16"><path d="M2 8h8M7 4.5 10.5 8 7 11.5M13.5 2.5v11"/></svg>',
  add: '<svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>',
};

/** Icono y nombre. */
function label<E extends HTMLElement>(el: E, icon: keyof typeof ICONS, name: HTMLElement): E {
  el.innerHTML = ICONS[icon];
  name.className = 'entry-name';
  el.append(name);
  return el;
}
const known = (key: Key) => tag(make('span', ''), 'text', key);
/** Un nombre que viene de fuera: solo como texto. */
function plain(name: string): HTMLElement {
  const el = make('span', '');
  el.textContent = name;
  return el;
}

/** Navegador de archivos: las carpetas del usuario en árbol y, arriba, lo que se hace con el proyecto. */
export function createBrowser(env: Environment, host: BrowserHost): Browser {
  const dock = document.getElementById('browser')!;
  const report = (work: Promise<unknown>) => void work.catch((e: Error) => {
    console.error(e);
    showError(e.message);
  });

  const bar = make('div', 'file-bar', ...host.files.map((action) => {
    const b = make('button', 'key');
    b.type = 'button';
    b.innerHTML = action.icon;
    if (action.keys) b.dataset.keys = action.keys;
    tag(tag(b, 'label', action.label), 'title', action.label);
    b.append(known(action.label));
    b.onclick = () => action.run(b);
    return b;
  }));
  tag(bar, 'label', 'file').setAttribute('role', 'group');

  const genreOf = (text: string) => {
    const genre = make('small', 'entry-genre');
    genre.textContent = text;
    return genre;
  };
  function fileRow(file: FileNode): HTMLElement {
    if (!isSong(file.name)) return soundRow({ name: file.name, source: file.open });
    const name = label(make('div', 'entry'), 'song', plain(file.name));
    tag(name, 'title', 'browser.song.tip', { name: file.name });
    name.onclick = () => host.openSong(file);
    // Lo que dice de sí, en cuanto se lea. Se lee solo el principio del archivo.
    void file.open().then(songInfo).then(({ title, author, genre }) => {
      if (genre) name.append(genreOf(genre));
      const about = [title, author, genre].filter(Boolean).join(' · ');
      if (about) tag(name, 'title', 'browser.song.tip', { name: `${file.name} · ${about}` });
    }, () => {});
    return row(name);
  }
  function demoRow(demo: BrowserHost['demos'][number]): HTMLElement {
    const name = label(make('div', 'entry'), 'song', known(demo.name));
    name.append(genreOf(demo.genre));
    tag(name, 'title', 'browser.song.tip', { name: `${t(demo.name)} · ${demo.genre}` });
    name.onclick = () => demo.open();
    return row(name);
  }
  function soundRow(sound: Sound): HTMLElement {
    const name = label(make('div', 'entry'), 'sound', plain(sound.name));
    // Un preset no se puede oír sin ponerlo.
    if (isPreset(sound.name)) {
      tag(name, 'title', 'browser.use', { name: sound.name });
      name.onclick = () => use.click();
    } else {
      tag(name, 'title', 'browser.sound.tip', { name: sound.name });
      name.onclick = () => host.preview(sound);
    }
    dragSound(name, sound);
    const use = make('button', 'use');
    use.type = 'button';
    use.innerHTML = ICONS.use;
    tag(tag(use, 'label', 'browser.use', { name: sound.name }), 'title', 'browser.use', { name: sound.name });
    use.onclick = () => {
      const { left, bottom } = use.getBoundingClientRect();
      host.use(sound, left, bottom);
    };
    return row(name, use);
  }
  /** El nombre no es un `button` porque Firefox no deja arrastrarlos. */
  function row(name: HTMLElement, ...more: Node[]): HTMLElement {
    name.tabIndex = 0;
    name.setAttribute('role', 'button');
    return make('div', 'browser-file', name, ...more);
  }

  interface Branch { el: HTMLElement; open(): void }
  function branch(head: HTMLButtonElement, list: () => Promise<Node[]>): Branch {
    const inside = make('div', 'branch-inside');
    inside.hidden = true;
    const show = async (open: boolean) => {
      head.setAttribute('aria-expanded', String(open));
      inside.hidden = !open;
      if (!open) return;
      // Cada vez que se abre, por si han cambiado los archivos.
      try {
        const nodes = await list();
        inside.replaceChildren(...(nodes.length > 0 ? nodes : [tag(make('p', 'dim'), 'text', 'browser.nothing')]));
      } catch (e) {
        console.error(e);
        inside.replaceChildren(tag(make('p', 'warning'), 'text', 'browser.failed'));
      }
    };
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    head.onclick = () => void show(inside.hidden === true);
    return { el: make('div', 'branch', head, inside), open: () => { if (inside.hidden) void show(true); } };
  }
  function folderHead(name: string): HTMLButtonElement {
    const head = label(make('button', 'entry'), 'folder', plain(name));
    head.title = name;
    return head;
  }
  async function contents(folder: FolderNode): Promise<Node[]> {
    const { folders, files } = await folder.list();
    return [...folders.map((f) => branch(folderHead(f.name), () => contents(f)).el), ...files.map(fileRow)];
  }

  /** Se reaprovechan, para que no se cierre lo abierto cada vez que cambia algo. */
  const roots = new WeakMap<UserFolder, Branch & { readable: boolean }>();
  function root(kind: FolderKind, folder: UserFolder, readable: boolean): Branch {
    const made = roots.get(folder);
    if (made?.readable === readable) return made;
    const head = folderHead(folder.name);
    const next = { ...branch(head, () => contents(browse(folder))), readable };
    if (!readable) {
      const pending = known('folders.pending');
      pending.className = 'warning';
      head.append(pending);
      // Hay que pedir el permiso desde la propia pulsación.
      head.onclick = () => report(host.allow(kind, folder).then(async () => {
        if (await isReadable(folder)) root(kind, folder, true).open();
      }));
    }
    roots.set(folder, next);
    return next;
  }

  const factory = branch(label(make('button', 'entry'), 'folder', known('browser.factory')),
    async () => host.factory.map(soundRow));
  const demos = branch(label(make('button', 'entry'), 'folder', known('browser.demos')),
    async () => host.demos.map(demoRow));

  const sections = (['folders', 'songFolders'] as const).map((kind) => {
    const add = label(make('button', 'entry add'), 'add', known('folders.add'));
    add.type = 'button';
    add.onclick = () => report(host.addFolder(kind).then((folder) => { if (folder) root(kind, folder, true).open(); }));
    const own = make('div', '');
    const el = make('section', '', tag(make('h3', ''), 'text', kind), (kind === 'folders' ? factory : demos).el, own, add);
    return { kind, own, el };
  });
  const tree = make('div', 'tree', ...sections.map(({ el }) => el));
  tree.onkeydown = (e) => {
    const now = (e.target as Element).closest<HTMLElement>('.entry');
    if (!now || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' && !(now instanceof HTMLButtonElement)) {
      e.preventDefault();
      return now.click();
    }
    const expanded = now.getAttribute('aria-expanded');
    if ((e.key === 'ArrowRight' && expanded === 'false') || (e.key === 'ArrowLeft' && expanded === 'true')) return now.click();
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const all = [...tree.querySelectorAll<HTMLElement>('.entry')].filter((x) => x.checkVisibility());
    const next = all[all.indexOf(now) + by];
    next?.focus();
    // Para ir oyendo una carpeta entera sin soltar las flechas.
    if (next?.draggable) next.click();
  };
  const el = make('div', 'browser', bar, tree);

  let turn = 0;
  function refresh(): void {
    for (const [i, { disabled }] of host.files.entries()) {
      (bar.children[i] as HTMLButtonElement).hidden = disabled?.() ?? false;
    }
    const mine = ++turn;
    for (const { kind, own } of sections) {
      const all = env[kind];
      void Promise.all(all.map((f) => isReadable(f))).then((readable) => {
        if (mine !== turn) return;
        const next = all.map((f, i) => root(kind, f, readable[i]).el);
        // Volver a poner lo que ya está le quitaría el foco.
        if (next.length !== own.children.length || next.some((x, i) => x !== own.children[i])) own.replaceChildren(...next);
      });
    }
  }

  function arrange(): void {
    const docked = !isCompact() && env.browser;
    if (!isCompact()) findWindow('browser')?.close();
    if (docked) dock.append(el);
    dock.hidden = !docked;
    document.documentElement.toggleAttribute('data-browser', docked);
    document.getElementById('open-browser')!.setAttribute('aria-pressed', String(docked));
    host.moved();
  }
  onLayout(arrange);
  arrange();
  refresh();

  return {
    refresh,
    toggle() {
      refresh();
      if (isCompact()) {
        openWindow({ id: 'browser', title: () => t('browser'), tabs: [{ id: 'browser', label: () => t('browser'), icon: '', createGui: () => el }] });
        return;
      }
      env.browser = !env.browser;
      arrange();
      report(saveEnvironment(env));
    },
  };
}
