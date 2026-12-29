import { isReadable, saveEnvironment, type Environment, type FolderKind, type UserFolder } from '../core/environment.ts';
import { isChannelFile, soundOfFile } from '../core/channel-file.ts';
import { isPreset } from '../core/preset-file.ts';
import { browse, isFont, isSfz, isSong, isSound, matcher, walk, type FileNode, type FolderNode } from '../core/folders.ts';
import { groupPlugins, plugins, type PluginInfo } from '../core/plugins.ts';
import { SOUND_KINDS, soundsOf, type SoundGroup, type SoundKind } from '../core/sound-kinds.ts';
import { songInfo } from '../core/project-file.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { isCompact, onLayout } from './layout.ts';
import type { FileAction } from './project.ts';
import { make } from './settings.ts';
import { presetLabel } from './presets.ts';
import { onMenu } from './long-press.ts';
import { openMenu } from './popup.ts';
import { dragSound, type Sound } from './sound-drag.ts';
import { soundLabel } from './sound-label.ts';
import { findWindow, openWindow } from './window.ts';
import { showError } from './hint.ts';

export interface BrowserHost {
  /** Nuevo, abrir, guardar… */
  files: FileAction[];
  /** Sonidos que vienen con el programa. */
  factory: Sound[];
  /** Los plugins: buscarlos, en la configuración. */
  findPlugins(): void;
  /** Canciones que vienen con el programa, antes que las de las carpetas. */
  demos: { name: Key; genre: string; open(opened: () => void): void; bring(x: number, y: number): void }[];
  /** Lo hace sonar, en lugar de lo que sonara. */
  preview(sound: Sound): void;
  /** Carga en el canal elegido. El punto es donde preguntar, si hace falta. */
  use(sound: Sound, x: number, y: number): void;
  /** En un canal nuevo, sin preguntar. */
  insert(sound: Sound): void;
  /** Pasa a un sample lo que suena. */
  toSample(sound: Sound, x: number, y: number): void;
  /** `opened`, cuando ya está puesta: se puede cancelar para no perder lo de antes. */
  openSong(file: FileNode, opened: () => void): void;
  /** La lista de canciones para un concierto, y ponerle una. */
  setlist: { open(): void; add(file: FileNode): void };
  /** Trae canales de esa canción a la que hay abierta. */
  bringFrom(file: FileNode, x: number, y: number): void;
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
  /** Se abre por las canciones de fábrica. */
  showDemos(): void;
  /** Por los instrumentos de fábrica, para elegir uno por lo que es. */
  showInstruments(): void;
  /** Lo que hay abierto ya no es la canción que se abrió desde aquí. */
  songGone(): void;
}

const ICONS = {
  folder: '<svg viewBox="0 0 16 16"><path d="M1.5 13V3.5h4.5l1.5 2h7V13z"/></svg>',
  sound: '<svg viewBox="0 0 16 16"><path d="M2 7v2M5 4.5v7M8 2.5v11M11 5v6M14 7v2"/></svg>',
  song: '<svg viewBox="0 0 16 16"><path d="M1.5 4h6M1.5 8h4M1.5 12h7M10 4h4.5M8 8h6.5M11 12h3.5"/></svg>',
  use: '<svg viewBox="0 0 16 16"><path d="M2 8h8M7 4.5 10.5 8 7 11.5M13.5 2.5v11"/></svg>',
  plugin: '<svg viewBox="0 0 16 16"><path d="M5.5 2v3.5M10.5 2v3.5M3.5 5.5h9V8a4.5 4.5 0 0 1-9 0zM8 12.5V15"/></svg>',
  find: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>',
  star: '<svg viewBox="0 0 16 16"><path d="M8 1.8l1.9 4 4.4.5-3.3 3 .9 4.4L8 11.5l-3.9 2.2.9-4.4-3.3-3 4.4-.5z"/></svg>',
  setlist: '<svg viewBox="0 0 16 16"><path d="M6 3.5h8.5M6 8h8.5M6 12.5h8.5M1.5 2l2.5 1.5L1.5 5zM2 8h1M2 12.5h1"/></svg>',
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
  /** La canción abierta desde aquí y el último sonido usado, por su camino. Se ven marcados, para saber por dónde se iba. */
  const last: { song?: string; sound?: string } = {};
  type Kind = keyof typeof last;
  const showMark = (name: HTMLElement, kind: Kind) => {
    if (name.dataset[kind] === last[kind]) name.setAttribute('aria-current', 'true');
    else name.removeAttribute('aria-current');
  };
  function mark(kind: Kind, path?: string): void {
    last[kind] = path;
    for (const name of el.querySelectorAll<HTMLElement>(`.entry[data-${kind}]`)) showMark(name, kind);
  }
  function placed(name: HTMLElement, kind: Kind, path: string): void {
    name.dataset[kind] = path;
    showMark(name, kind);
  }

  function fileRow(file: FileNode, path: string): HTMLElement {
    if (!isSong(file.name)) return soundRow({ name: file.name, source: file.open }, path);
    const name = label(make('div', 'entry'), 'song', plain(file.name));
    tag(name, 'title', 'browser.song.tip', { name: file.name });
    placed(name, 'song', path);
    name.onclick = () => host.openSong(file, () => mark('song', path));
    onMenu(name, (x, y) => openMenu(x, y, file.name, [[[{ label: t('setlist.addOne'), run: () => host.setlist.add(file) }]]]));
    // Lo que dice de sí, en cuanto se lea. Se lee solo el principio del archivo.
    void file.open().then(songInfo).then(({ title, author, genre }) => {
      if (genre) name.append(genreOf(genre));
      const about = [title, author, genre].filter(Boolean).join(' · ');
      if (about) tag(name, 'title', 'browser.song.tip', { name: `${file.name} · ${about}` });
    }, () => {});
    return row(name, bringButton(file.name, (x, y) => host.bringFrom(file, x, y)));
  }
  function demoRow(demo: BrowserHost['demos'][number]): HTMLElement {
    const name = label(make('div', 'entry'), 'song', known(demo.name));
    name.append(genreOf(demo.genre));
    tag(name, 'title', 'browser.song.tip', { name: `${t(demo.name)} · ${demo.genre}` });
    placed(name, 'song', demo.name);
    name.onclick = () => demo.open(() => mark('song', demo.name));
    return row(name, bringButton(t(demo.name), demo.bring));
  }
  function bringButton(name: string, bring: (x: number, y: number) => void): HTMLElement {
    const b = make('button', 'use');
    b.type = 'button';
    b.innerHTML = ICONS.use;
    tag(tag(b, 'label', 'bring.tip', { name }), 'title', 'bring.tip', { name });
    b.onclick = () => {
      const { left, bottom } = b.getBoundingClientRect();
      bring(left, bottom);
    };
    return b;
  }
  /** Pone o quita de los preferidos. */
  function starOf(path: string): HTMLElement {
    const star = make('button', 'use star');
    star.type = 'button';
    star.innerHTML = ICONS.star;
    const show = () => star.setAttribute('aria-pressed', String(env.favorites.includes(path)));
    tag(tag(star, 'label', 'browser.favorite'), 'title', 'browser.favorite');
    star.onclick = () => {
      env.favorites = env.favorites.includes(path) ? env.favorites.filter((x) => x !== path) : [...env.favorites, path];
      show();
      report(saveEnvironment(env));
    };
    show();
    return star;
  }
  function soundRow(sound: Sound, path: string): HTMLElement {
    const name = label(make('div', 'entry'), sound.plugin ? 'plugin' : 'sound', plain(sound.name));
    // Un instrumento o un plugin no se pueden oír sin ponerlos.
    if (sound.plugin || isFont(sound.name) || isSfz(sound.name)) {
      tag(name, 'title', 'browser.use', { name: sound.name });
      name.onclick = () => use.click();
    } else {
      const saved = isPreset(sound.name) || isChannelFile(sound.name);
      if (saved) describe(name, sound);
      tag(name, 'title', sound.preset || saved ? 'browser.preset.tip' : 'browser.sound.tip', { name: sound.name });
      name.onclick = () => {
        mark('sound', path);
        host.preview(sound);
      };
    }
    placed(name, 'sound', path);
    dragSound(name, sound);
    const use = make('button', 'use');
    use.type = 'button';
    use.innerHTML = ICONS.use;
    tag(tag(use, 'label', 'browser.use', { name: sound.name }), 'title', 'browser.use', { name: sound.name });
    use.onclick = () => {
      mark('sound', path);
      const { left, bottom } = use.getBoundingClientRect();
      host.use(sound, left, bottom);
    };
    onMenu(name, (x, y) => openMenu(x, y, sound.name, [[[
      { label: t('browser.toChosen'), run: () => use.click() },
      { label: t('browser.new'), run: () => host.insert(sound) },
      // Un sample ya lo es, y lo de un plugin o un banco no se sabe hasta ponerlo.
      ...(sound.plugin || isFont(sound.name) || isSfz(sound.name) || (isSound(sound.name) && typeof sound.source !== 'string') ? []
        : [{ label: t('toSample'), run: () => host.toSample(sound, x, y) }]),
    ]]]));
    return row(name, starOf(path), use);
  }
  /** Debajo del nombre, qué es: un sample, el instrumento que sea… Se lee del principio del archivo. */
  function describe(name: HTMLElement, { name: file, source }: Sound): void {
    if (typeof source === 'string') return;
    const kind = make('small', 'entry-kind');
    const title = name.querySelector('.entry-name')!;
    const text = make('span', 'entry-text');
    title.replaceWith(text);
    text.append(title, kind);
    void source().then((f) => soundOfFile(file, f)).then((of) => { kind.textContent = (of && soundLabel(of)) ?? ''; }, () => {});
  }
  /** El nombre no es un `button` porque Firefox no deja arrastrarlos. */
  function row(name: HTMLElement, ...more: Node[]): HTMLElement {
    name.tabIndex = 0;
    name.setAttribute('role', 'button');
    return make('div', 'browser-file', name, ...more);
  }

  interface Branch { el: HTMLElement; open(): void; again(): void }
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
    return { el: make('div', 'branch', head, inside), open: () => { if (inside.hidden) void show(true); }, again: () => { if (!inside.hidden) void show(true); } };
  }
  function folderHead(name: string): HTMLButtonElement {
    const head = label(make('button', 'entry'), 'folder', plain(name));
    head.title = name;
    return head;
  }
  async function contents(folder: FolderNode, path = folder.name): Promise<Node[]> {
    const { folders, files } = await folder.list();
    return [...folders.map((f) => branch(folderHead(f.name), () => contents(f, `${path}/${f.name}`)).el), ...files.map((f) => fileRow(f, `${path}/${f.name}`))];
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
    async () => host.factory.map((s) => soundRow(s, String(s.source))));
  /** Los presets de fábrica por lo que son: un bajo, un piano… */
  const presetRow = ({ synth, notes, seconds }: SoundGroup) => (preset: SoundGroup['presets'][number]) => {
    const el = soundRow({ name: presetLabel(preset), source: '', preset, trial: { notes, seconds } }, `preset:${preset.name}`);
    el.querySelector<HTMLElement>('.entry')!.append(genreOf(t(`synth.${synth}`)));
    return el;
  };
  const folder = (name: HTMLElement, list: () => Node[]) => branch(label(make('button', 'entry'), 'folder', name), async () => list());
  const kindRows = (kind: SoundKind) => soundsOf(kind).flatMap((group) => (group.of
    ? [folder(plain(t('presets.makinaOf', { kind: t(`presets.${group.of}`) })), () => group.presets.map(presetRow(group))).el] : group.presets.map(presetRow(group))));
  const instruments = folder(known('browser.instruments'), () => SOUND_KINDS.map((kind) => folder(known(`presets.${kind}`), () => kindRows(kind)).el));
  const demos = branch(label(make('button', 'entry'), 'folder', known('browser.demos')),
    async () => host.demos.map(demoRow));

  // --- plugins ---
  const pluginRow = (plugin: PluginInfo) => {
    const el = soundRow({ name: plugin.name, source: '', plugin }, `plugin:${plugin.id}`);
    el.querySelector<HTMLElement>('.entry')!.append(genreOf(plugin.vendor));
    return el;
  };
  const kinds = ([['plugins.instruments', true], ['plugins.effects', false]] as const).map(([name, instrument]) => {
    const list = async () => groupPlugins(plugins.list, instrument).map(({ category, plugins: all }) =>
      branch(label(make('button', 'entry'), 'folder', known(`plugins.${category}`)), async () => all.map(pluginRow)).el);
    return branch(label(make('button', 'entry'), 'folder', known(name)), list);
  });
  const finding = label(make('button', 'entry add'), 'find', known('plugins.find'));
  finding.type = 'button';
  finding.onclick = host.findPlugins;
  const pluginSection = make('section', '', tag(make('h3', ''), 'text', 'plugins'), ...kinds.map((k) => k.el), finding);
  pluginSection.hidden = !plugins.available;
  // Cambian al buscarlos: lo que esté abierto se vuelve a leer.
  let listed = plugins.list;
  plugins.onChange(() => {
    if (listed === plugins.list) return;
    listed = plugins.list;
    for (const k of kinds) k.again();
  });

  const sections = (['folders', 'songFolders'] as const).map((kind) => {
    const add = label(make('button', 'entry add'), 'add', known('folders.add'));
    add.type = 'button';
    add.onclick = () => report(host.addFolder(kind).then((folder) => { if (folder) root(kind, folder, true).open(); }));
    const list = label(make('button', 'entry'), 'setlist', known('setlist.menu'));
    list.type = 'button';
    list.onclick = host.setlist.open;
    const own = make('div', '');
    const el = make('section', '', tag(make('h3', ''), 'text', kind), ...(kind === 'folders' ? [instruments.el, factory.el] : [list, demos.el]), own, add);
    return { kind, own, el };
  });
  const tree = make('div', 'tree', ...sections.map(({ el }) => el), pluginSection);
  function move(e: KeyboardEvent, tree: HTMLElement): void {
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
  }

  // --- buscar ---
  /** Lo más que se enseña: más no ayuda a encontrar nada. */
  const MOST = 200;
  const query = make('input', 'browser-query');
  query.type = 'search';
  tag(query, 'label', 'browser.search');
  const starred = make('button', 'use star');
  starred.type = 'button';
  starred.innerHTML = ICONS.star;
  tag(tag(starred, 'label', 'browser.favorites'), 'title', 'browser.favorites');
  starred.setAttribute('aria-pressed', 'false');
  const found = make('div', 'tree');
  found.hidden = true;
  found.onkeydown = tree.onkeydown = (e) => move(e, found.hidden ? tree : found);
  /** Todo lo de las carpetas, que se lee una vez por búsqueda: al volver al campo, otra vez, por si ha cambiado. */
  let index: Promise<{ file: FileNode; path: string }[]>[] | undefined;
  let searching = 0;
  async function search(): Promise<void> {
    const mine = ++searching;
    const only = starred.getAttribute('aria-pressed') === 'true';
    const text = query.value.trim();
    found.hidden = text === '' && !only;
    tree.hidden = !found.hidden;
    if (found.hidden) return;
    const fits = matcher(text);
    const favorites = new Set(env.favorites);
    const take = (path: string, name = path) => fits(name) && (!only || favorites.has(path));
    const nodes: Node[] = host.factory.filter((s) => take(String(s.source), s.name)).map((s) => soundRow(s, String(s.source)));
    // Al final, detrás de lo de las carpetas. Los numerados no: son cientos.
    const presets: Node[] = SOUND_KINDS.flatMap((kind) => soundsOf(kind).flatMap((group) => group.presets
      .filter((p) => (!group.of || favorites.has(`preset:${p.name}`)) && take(`preset:${p.name}`, `${presetLabel(p)} ${t(`synth.${group.synth}`)} ${t(`presets.${kind}`)}`))
      .map(presetRow(group))));
    const after = document.createComment('');
    nodes.push(...plugins.list.filter((p) => take(`plugin:${p.id}`, `${p.name} ${p.vendor} ${p.kinds.join(' ')}`)).map(pluginRow));
    if (!only) nodes.push(...host.demos.filter((d) => fits(`${t(d.name)} ${d.genre}`)).map(demoRow));
    found.replaceChildren(...nodes, after, ...presets);
    index ??= [...env.folders, ...env.songFolders].map(async (folder) => {
      const all: { file: FileNode; path: string }[] = [];
      if (await isReadable(folder)) for await (const placed of walk(browse(folder))) all.push(placed);
      return all;
    });
    // Cada carpeta sale en cuanto está leída.
    await Promise.all(index.map(async (reading) => {
      const all = await reading;
      if (mine !== searching) return;
      const room = MOST - (found.childElementCount - presets.length);
      after.before(...all.filter(({ path }) => take(path)).slice(0, Math.max(0, room)).map(({ file, path }) => {
        const el = fileRow(file, path);
        el.querySelector<HTMLElement>('.entry')!.title = path;
        return el;
      }));
    }));
    if (mine === searching && found.childElementCount === 0) found.append(tag(make('p', 'dim'), 'text', only ? 'browser.noFavorites' : 'browser.notFound'));
  }
  query.onfocus = () => { index = undefined; };
  query.oninput = () => void search();
  query.onkeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      (found.hidden ? tree : found).querySelector<HTMLElement>('.entry')?.focus();
    } else if (e.key === 'Escape' && query.value) {
      e.stopPropagation();
      query.value = '';
      void search();
    }
  };
  starred.onclick = () => {
    index = undefined;
    starred.setAttribute('aria-pressed', String(starred.getAttribute('aria-pressed') !== 'true'));
    void search();
  };
  const finder = label(make('div', 'browser-find'), 'find', make('span', ''));
  finder.lastElementChild!.replaceWith(query, starred);
  const el = make('div', 'browser', bar, finder, tree, found);

  /** Por dónde iba. Al quitarlo de la página se pierde, así que se apunta y se devuelve. Se desplaza el árbol o, en el móvil, su ventana. */
  let place = 0;
  addEventListener('scroll', ({ target }) => {
    if (target instanceof HTMLElement && target !== found && target.contains(tree) && found.hidden) place = target.scrollTop;
  }, { capture: true, passive: true });
  function goBack(): void {
    const to = place;
    for (let at: HTMLElement | null = tree; at; at = at.parentElement) at.scrollTop = to;
  }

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
    dock.hidden = !docked;
    if (docked) {
      dock.append(el);
      goBack();
    }
    document.documentElement.toggleAttribute('data-browser', docked);
    document.getElementById('open-browser')!.setAttribute('aria-pressed', String(docked));
    host.moved();
  }
  function show(this: Browser, { el, open }: Branch): void {
    if (isCompact() ? !findWindow('browser') : !env.browser) this.toggle();
    open();
    // Cuando ya esté dentro, y tras volver a donde se iba.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const head = el.firstElementChild as HTMLElement;
      // En pantallas pequeñas los botones se quedan arriba, encima de lo que se desplaza.
      head.style.scrollMarginTop = isCompact() ? `${bar.offsetHeight}px` : '';
      head.scrollIntoView({ block: 'start' });
    }));
  }
  onLayout(arrange);
  arrange();
  refresh();

  return {
    refresh,
    songGone: () => mark('song'),
    showDemos() { show.call(this, demos); },
    showInstruments() { show.call(this, instruments); },
    toggle() {
      refresh();
      if (isCompact()) {
        openWindow({ id: 'browser', title: () => t('browser'), tabs: [{ id: 'browser', label: () => t('browser'), icon: '', createGui: () => el }] });
        // Cuando ya esté dentro, y antes de que se pinte.
        requestAnimationFrame(goBack);
        return;
      }
      env.browser = !env.browser;
      arrange();
      report(saveEnvironment(env));
    },
  };
}
