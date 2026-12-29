import { describeChange, type ChangeName } from '../core/change-names.ts';
import { History } from '../core/history.ts';
import { isBankFile } from '../core/bank.ts';
import { forgetRecent, loadRecent, rememberRecent, type Recent } from '../core/recent.ts';
import { keepTables } from '../core/own-tables.ts';
import { hasNotes, isScore, MIDI_EXTENSIONS, SCORE_EXTENSIONS } from '../core/folders.ts';
import { readNotesFile } from '../core/score-read.ts';
import { midiToProject } from '../core/midi/song.ts';
import { isCurrent } from '../core/agreement.ts';
import { decodeProject, encodeProject, EXTENSION, FILE_TYPE, OLD_EXTENSION, tablesIn, type ProjectFile } from '../core/project-file.ts';
import { defaultProject, readProject, type ProjectState } from '../core/project-state.ts';
import { impulsesOf } from '../core/mixer.ts';
import type { SampleLibrary } from '../core/sample-library.ts';
import { adoptTabs, claimSession, keepCopy, listCopies, loadSession, saveSession, setAside, type Copy, type Session } from '../core/session-store.ts';
import type { Environment } from '../core/environment.ts';
import { language, t, type Key } from '../i18n/index.ts';
import { say } from './keyboard.ts';
import { canSave, download, explain, pickDestination, pickFile, pickFiles, writeFile, type FileKind } from './files.ts';
import { openChoice, openName } from './forms.ts';
import { onMenu } from './long-press.ts';
import { patternName, trackName } from './names.ts';
import { openMenu } from './popup.ts';
import { showError } from './hint.ts';

/** Sin cambios durante este tiempo, se anota el paso en el historial y se guarda la sesión. */
const REST = 500;
/** Cada cuánto se guarda sola una copia, si se está cambiando algo. */
const COPY_EVERY = 10 * 60_000;

/** Lo que dice la lista del historial de un paso. */
const stepName = ({ kind, channel = '', pattern, track }: ChangeName) => t(`history.${kind}`, {
  channel, pattern: pattern ? patternName(pattern) : '', track: track ? trackName(track.id, track.name) : '',
});
const clockTime = (time: number) => {
  const at = new Date(time);
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
};

/** Algo que se hace con el archivo del proyecto. */
export interface FileAction {
  label: Key;
  /** SVG en línea. */
  icon: string;
  /** Atajo, como `Ctrl+Shift+S`. */
  keys?: string;
  /** Si ahora no viene al caso. */
  disabled?(): boolean;
  /** `from`, el botón, para abrir un menú debajo. */
  run(from: HTMLElement): void;
}

/** Lo que la aplicación pone de su parte. */
export interface ProjectHost {
  capture(): ProjectState;
  /** Pone al día lo que se guarda y no avisa al cambiar: el estado de los plugins. */
  beforeSave(): Promise<void>;
  /**
   * Deja la aplicación en ese estado, con ese patrón elegido si existe. Si `fresh`, es otro
   * proyecto y no se aprovecha nada del anterior. Si falla, no ha tocado nada.
   */
  apply(state: ProjectState, pattern: number, fresh: boolean): Promise<void>;
  /** Identificador del patrón elegido. */
  pattern(): number;
  /** Se ha apuntado un cambio: nadie está tocando nada. */
  rested(): void;
  /** Deja de grabar, si se estaba grabando. */
  settle(): void;
  /** Se ha abierto un proyecto de un archivo. */
  opened(): void;
  /** Si cerrar la página cortaría algo: una grabación, que se perdería, o un directo. */
  busy(): boolean;
  /** Cuántos samples faltan en lo que hay abierto. */
  missing(): number;
  /** Enseña los samples que faltan. */
  showMissing(): void;
  /** Las plantillas para empezar otro proyecto, por su nombre. */
  templates(): { label: string; run(): void }[];
  exportAudio(): void;
  /** Abre la información del proyecto: título, autor, género… */
  editInfo(): void;
  /** Se ha abierto algo hecho para oírse entero: en modo canción y con el playlist a la vista. */
  arranged(): void;
  /** Ha cambiado algo de lo que dice si se ve una acción de archivo. */
  filesChanged(): void;
  /** Dónde están las ventanas y el rack. Va en el archivo y en la sesión, pero no en el historial. */
  layout(): Pick<ProjectState, 'windows' | 'open' | 'mode'>;
  isTyping(e: KeyboardEvent): boolean;
  hint(text: string): void;
}

const KIND: FileKind = { name: () => t('file.kind'), extension: EXTENSION, also: [OLD_EXTENSION, ...MIDI_EXTENSIONS, ...SCORE_EXTENSIONS], type: FILE_TYPE };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const withoutExtension = (file: string) => file.replace(/\.[^.]+$/, '');

/** Historial, guardado, apertura y sesión del proyecto. */
export function createProject(host: ProjectHost, library: SampleLibrary, env: Environment) {
  const undoButton = $<HTMLButtonElement>('undo');
  const redoButton = $<HTMLButtonElement>('redo');
  let history = new History('');
  /** Estado que hay en el archivo. `undefined` si lo abierto no está en ninguno tal cual. */
  let saved: string | undefined;
  let name = '';
  let handle: FileSystemFileHandle | undefined;
  let dirty = false;
  let timer = 0;
  let pointerDown = false;
  /** Mientras se aplica un estado, sus avisos de cambio no son cambios del usuario. */
  let applying = false;
  /** Cuántos han pedido que todo sea el mismo paso, y si ese paso ya está en el historial. */
  let held = 0;
  let started = false;
  let queue = Promise.resolve();
  /** Proyectos abiertos o guardados hace poco, el último primero. */
  let recent: Recent[] = [];
  let storing = Promise.resolve();
  let layoutTimer = 0;
  let lastStore = 0;
  /** Si lo último no se pudo guardar en el navegador. */
  let failing = false;
  /** Dónde guarda esta pestaña. */
  let slot: string | undefined;
  let copies: Copy[] = [];
  let copied = Date.now();

  const unsaved = () => history.state !== saved;
  const idsOf = (text: string) => {
    const state = JSON.parse(text) as ProjectState;
    return [...state.channels.flatMap((c) => [c.sample, ...(c.visual?.media ? [c.visual.media.id] : [])]), ...impulsesOf(state.mixer).map((i) => i.id)];
  };
  const samplesOf = (state: string) => library.filesOf(idsOf(state));
  const missingOf = (state: string) => library.missingOf(idsOf(state));

  function show(): void {
    undoButton.disabled = !history.canUndo;
    redoButton.disabled = !history.canRedo;
    document.title = `${unsaved() ? '• ' : ''}mudio${name && ` · ${name}`}`;
  }

  function store(): void {
    const { state } = history;
    const mine = ++lastStore;
    // Las ventanas van también en este.
    clearTimeout(layoutTimer);
    delete document.documentElement.dataset.session;
    const session = sessionOf(state);
    const samples = samplesOf(state);
    storing = storing.then(async () => {
      const lost = await saveSession(slot!, session, samples);
      if (session.unsaved && Date.now() - copied > COPY_EVERY) await copy(session, samples);
      return lost;
    }).then((lost) => {
      failing = lost.length > 0;
      if (failing) return showError(t('session.full', { files: lost.map((s) => s.name).join(', ') }));
      // Si hay otro guardado en cola, todavía falta lo último.
      if (!dirty && mine === lastStore) document.documentElement.dataset.session = 'guardada';
    }, (e: Error) => {
      console.error(e);
      // Una vez basta: sin sitio o sin permiso, fallaría con cada cambio.
      if (!failing) showError(t('session.failed'));
      failing = true;
    });
  }

  const sessionOf = (state: string): Session => (
    { state: withLayout(state), tables: tablesIn(JSON.parse(state) as ProjectState), name, unsaved: unsaved(), pattern: host.pattern(), handle, missing: missingOf(state) });
  async function copy(session: Session, samples: ReturnType<typeof samplesOf>): Promise<void> {
    copied = Date.now();
    await keepCopy(session, samples);
    await listed();
  }
  async function listed(): Promise<void> {
    copies = await listCopies();
    host.filesChanged();
  }

  const withLayout = (state: string) => JSON.stringify({ ...(JSON.parse(state) as ProjectState), ...host.layout() });
  /** Se ha movido una ventana: la sesión lo guarda, sin que sea un cambio que deshacer. */
  function keepLayout(): void {
    // Hasta entonces, lo guardado no está al día.
    delete document.documentElement.dataset.session;
    clearTimeout(layoutTimer);
    layoutTimer = window.setTimeout(() => { if (!dirty) store(); }, REST);
  }

  /** Algo ha podido cambiar. Se puede llamar muchas veces por gesto. */
  function touch(): void {
    if (applying) return;
    dirty = true;
    delete document.documentElement.dataset.session;
    clearTimeout(timer);
    timer = window.setTimeout(rest, REST);
  }
  /** Lleva un rato sin cambiar nada. */
  function rest(): void {
    // Un arrastre es un solo paso, aunque el ratón se pare a medias.
    if (pointerDown) timer = window.setTimeout(rest, REST);
    else commit();
  }

  /** Cierra el paso en curso: lo que cambie después se deshará aparte. */
  function flush(): void {
    // Con todo en el mismo paso no hay ninguno que cerrar: basta con apuntarlo cuando se esté quieto.
    if (dirty && !held) rest();
  }

  /** Apunta en el historial y en el navegador lo que haya cambiado. Si todo es el mismo paso, lo pone al día. */
  function commit(): void {
    clearTimeout(timer);
    if (!dirty || applying) return;
    dirty = false;
    const next = JSON.stringify(host.capture());
    if (next !== history.state) {
      const same = held > 0 && started && history.before !== undefined;
      const from = same ? history.before! : history.state;
      const name = next === from ? undefined : describeChange(JSON.parse(from), JSON.parse(next));
      if (same) history.amend(next, host.pattern(), name);
      else history.push(next, host.pattern(), name);
      started = held > 0 && name !== undefined;
      host.rested();
    }
    show();
    store();
  }

  /** De una en una: aplicar un estado puede tener que esperar a que se decodifique un sample. */
  function enqueue(work: () => Promise<void>): void {
    queue = queue.then(work).catch((e: Error) => {
      if (e.name === 'AbortError') return;
      console.error(e);
      showError(e.message);
    });
  }

  async function apply(state: ProjectState, pattern: number, fresh: boolean): Promise<void> {
    applying = true;
    try {
      await host.apply(state, pattern, fresh);
      dirty = false;
    } finally {
      applying = false;
    }
  }

  /** Va a otro paso del historial: `'undo'`, `'redo'` o su número. */
  const travel = (way: 'undo' | 'redo' | number) => enqueue(async () => {
    host.settle();
    if (pointerDown) return;
    commit();
    // Lo que se siga cambiando será otro paso.
    started = false;
    const was = history.position;
    const entry = typeof way === 'number' ? history.goTo(way) : history[way]();
    if (!entry) return;
    await apply(JSON.parse(entry.state) as ProjectState, entry.pattern, false);
    show();
    const back = history.position < was;
    say(`${t(back ? 'undo' : 'redo')}: ${stepName(history.steps[back ? was : history.position].name)}`);
    store();
  });

  /** Empieza con otro proyecto, sin historial. */
  async function replace(
    state: ProjectState,
    from: { name: string; pattern?: number; unsaved?: boolean; handle?: FileSystemFileHandle },
  ): Promise<void> {
    await apply(state, from.pattern ?? state.patterns[0].id, true);
    started = false;
    copied = Date.now();
    history = new History(JSON.stringify(host.capture()));
    saved = from.unsaved ? undefined : history.state;
    ({ name, handle } = from);
    show();
  }

  /** Dónde preguntar: bajo los botones de archivo si están a la vista; si no, donde empieza el espacio de trabajo. */
  const place = () => {
    const bar = document.querySelector('.file-bar');
    const { left, bottom } = (bar?.checkVisibility() ? bar : $('console')).getBoundingClientRect();
    return [left + 8, bottom] as const;
  };

  /** Hace `work`, preguntando antes si se perdería algo. */
  function discard(work: () => Promise<void>): void {
    host.settle();
    commit();
    if (!unsaved()) return enqueue(work);
    openChoice(t('file.unsaved'), [
      { label: t('file.saveFirst'), run: () => save(false, work) },
      {
        label: t('file.discard'), run: () => enqueue(async () => {
          // Por si acaso: está en «Recientes».
          await copy(sessionOf(history.state), samplesOf(history.state)).catch(console.error);
          await work();
        }),
      },
    ], ...place());
  }

  const create = () => discard(async () => {
    await replace(defaultProject(), { name: '' });
    store();
  });

  /** Lo que hay en un archivo de canción, sin abrirla. */
  async function decode(file: File): Promise<ProjectFile> {
    const notes = hasNotes(file.name);
    try {
      const bytes = await file.arrayBuffer();
      return notes ? { project: midiToProject(await readNotesFile(file.name, new Uint8Array(bytes)), withoutExtension(file.name), language()), samples: [], external: [], newer: false } : await decodeProject(bytes);
    } catch (e) {
      console.error(e);
      throw new Error(explain(e, file.name, isScore(file.name) ? 'file.badScore' : notes ? 'file.badMidi' : 'file.bad'));
    }
  }

  /** Lo leído de un archivo, en lugar de lo que haya. */
  async function put(file: File, content: ProjectFile, from?: FileSystemFileHandle): Promise<void> {
    library.store(content.samples, content.external);
    await replace(content.project, { name: withoutExtension(file.name), handle: content.newer || hasNotes(file.name) ? undefined : from });
    store();
    host.opened();
  }

  async function read(file: File, from?: FileSystemFileHandle, after?: () => void): Promise<void> {
    const notes = hasNotes(file.name);
    const content = await decode(file);
    discard(async () => {
      await put(file, content, from);
      if (from && !content.newer) remember(from);
      if (notes) host.arranged();
      // Sin `handle`, guardar pregunta dónde: no se pisa el original con una copia incompleta.
      if (content.newer) host.hint(t('file.newer', { file: file.name, version: content.app ?? '?' }));
      after?.();
    });
  }

  function open(): void {
    // Fuera de la cola: mientras el usuario elige, se tiene que poder seguir deshaciendo.
    pickFile(KIND).then((picked) => {
      if (picked) enqueue(() => read(picked.file, picked.handle));
    }, (e: Error) => showError(e.message));
  }

  function markSaved(state: string, file: string): void {
    saved = state;
    name = withoutExtension(file);
    show();
    store();
    host.hint(t('file.saved', { file }));
  }

  async function encode(state: string): Promise<Blob> {
    if (!isCurrent(env.agreement)) throw new Error(t('agreement.needed'));
    const project = JSON.parse(withLayout(state)) as ProjectState;
    const samples = samplesOf(state);
    const missing = missingOf(state);
    if (env.embedSamples) return encodeProject(project, samples, missing, env);
    // Los de un instrumento no son un archivo que tenga el usuario: van siempre dentro.
    const inside = samples.filter(({ name }) => isBankFile(name));
    const refs = samples.filter((s) => !inside.includes(s)).map(({ id, name, bytes }) => ({ id, name, size: bytes.byteLength }));
    return encodeProject(project, inside, [...refs, ...missing], env);
  }

  /** Guarda. Con `as`, siempre pregunta dónde. `then`, lo que se hace si se ha guardado. */
  function save(as = false, then?: () => Promise<void>): void {
    host.settle();
    /** Lo que hay que guardar, con lo último de los plugins. */
    const latest = async () => {
      await host.beforeSave();
      commit();
      return history.state;
    };
    const proposed = name || t('file.untitled');
    if (canSave()) {
      // El selector se abre ya: el navegador solo lo permite justo después del gesto.
      const picked = !as && handle ? handle : pickDestination(KIND, proposed);
      return enqueue(async () => {
        const to = await picked;
        const state = await latest();
        try {
          await writeFile(to, await encode(state));
        } catch (e) {
          console.error(e);
          throw new Error(t('file.saveFailed', { file: to.name }));
        }
        handle = to;
        markSaved(state, to.name);
        remember(to);
        await then?.();
      });
    }
    const done = (as: string) => enqueue(async () => {
      const state = await latest();
      await download(await encode(state), as + EXTENSION);
      markSaved(state, as + EXTENSION);
      await then?.();
    });
    if (name && !as) done(name);
    else openName(proposed, t('file.save'), ...place(), done);
  }

  /** Lo último que se ha apuntado: la lista no está al día hasta que acaba. */
  let remembering: Promise<void> = Promise.resolve();
  function remember(file: FileSystemFileHandle): void {
    remembering = rememberRecent(recent, file).then((next) => {
      recent = next;
      host.filesChanged();
    }, (e: Error) => console.error(e));
  }

  /** Vuelve a abrir uno de los recientes. El permiso hay que pedirlo antes de nada más, aún dentro del gesto. */
  async function reopen({ name, handle: file }: Recent): Promise<void> {
    const asked = file as FileSystemFileHandle & {
      queryPermission?(options: object): Promise<PermissionState>;
      requestPermission?(options: object): Promise<PermissionState>;
    };
    if (asked.requestPermission && await asked.queryPermission!({ mode: 'read' }) !== 'granted'
      && await asked.requestPermission({ mode: 'read' }) !== 'granted') return;
    let content: File;
    try {
      content = await file.getFile();
    } catch (e) {
      console.error(e);
      recent = await forgetRecent(recent, file);
      host.filesChanged();
      throw new Error(t('file.gone', { file: withoutExtension(name) }));
    }
    enqueue(() => read(content, file));
  }
  async function openRecent(from: HTMLElement): Promise<void> {
    // Recién abierto uno, tiene que salir el primero.
    await remembering;
    const { left, bottom } = from.getBoundingClientRect();
    openMenu(left, bottom, t('file.recent'), [[
      ...(recent.length > 0 ? [recent.map((r) => ({
        label: withoutExtension(r.name),
        run: () => void reopen(r).catch((e: Error) => showError(e.message)),
      }))] : []),
      ...(copies.length > 0 ? [{
        title: t('file.copies'), items: copies.map((c) => ({
          label: c.name || t('file.untitled'), shortcut: new Date(c.time).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' }), run: () => discard(async () => void await restore(c.key)),
        })),
      }] : []),
    ]]);
  }
  /** Sigue con lo que hay guardado ahí. Contesta si había algo. */
  async function restore(key: string): Promise<boolean> {
    const last = await loadSession(key);
    if (!last) return false;
    const { state, tables, ...from } = last.session;
    const project = readProject(JSON.parse(state));
    keepTables(tables);
    library.store(last.samples, last.session.missing);
    await replace(project, from);
    if (key !== slot) {
      store();
      host.opened();
    }
    return true;
  }

  undoButton.onclick = () => travel('undo');
  redoButton.onclick = () => travel('redo');
  /** Todos los pasos, el último arriba; el que se ve, marcado. */
  function openHistory(x: number, y: number): void {
    host.settle();
    commit();
    const items = history.steps.map(({ name, time }, i) => ({
      label: stepName(name), shortcut: clockTime(time), checked: i === history.position, run: () => travel(i),
    }));
    openMenu(x, y, t('history'), [[items.reverse()]]);
  }
  onMenu(undoButton, openHistory);
  onMenu(redoButton, openHistory);
  const files: FileAction[] = [
    { label: 'file.new', run: create, icon: '<svg viewBox="0 0 24 24"><path d="M6 3h8l5 5v13H6zM14 3v5h5"/></svg>' },
    {
      label: 'file.template', icon: '<svg viewBox="0 0 24 24"><path d="M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h7"/></svg>',
      run(from) {
        const { left, bottom } = from.getBoundingClientRect();
        openMenu(left, bottom, t('file.template'), [[host.templates()]], true);
      },
    },
    { label: 'file.open', keys: 'Ctrl+O', run: open, icon: '<svg viewBox="0 0 24 24"><path d="M3 19V5h6l2 2.5h8V10M3 19l3-9h16l-3 9z"/></svg>' },
    {
      label: 'file.recent', run: (from) => void openRecent(from), disabled: () => recent.length + copies.length === 0,
      icon: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5M4 4v4.5h4.5M12 7.5V12l3 2"/></svg>',
    },
    { label: 'file.save', keys: 'Ctrl+S', run: () => save(), icon: '<svg viewBox="0 0 24 24"><path d="M4 4h13l3 3v13H4zM8 4v5h7V4M8 20v-6h8v6"/></svg>' },
    { label: 'file.saveAs', keys: 'Ctrl+Shift+S', run: () => save(true), icon: '<svg viewBox="0 0 24 24"><path d="M20 10V7l-3-3H4v16h6M8 4v5h7V4M13 20l1-3.5 6-6 2.5 2.5-6 6z"/></svg>' },
    { label: 'export.menu', keys: 'Ctrl+E', run: host.exportAudio, icon: '<svg viewBox="0 0 24 24"><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5M4 15v5h16v-5"/></svg>' },
    { label: 'info.menu', run: host.editInfo, icon: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 10.5V17M12 7v.1"/></svg>' },
    {
      label: 'missing.menu', disabled: () => host.missing() === 0, run: host.showMissing,
      icon: '<svg viewBox="0 0 24 24"><path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M15.5 15.5 21 21M10.5 7.5v3.5M10.5 13.4v.1"/></svg>',
    },
  ];

  // Cada gesto empieza cerrando el anterior. En captura, antes de que cambie nada.
  addEventListener('pointerdown', () => {
    pointerDown = false;
    flush();
    pointerDown = true;
  }, true);
  const release = () => { pointerDown = false; };
  addEventListener('pointerup', release, true);
  addEventListener('pointercancel', release, true);
  // Sin captura: solo cuando la ventana pierde el foco, no cada vez que cambia de control.
  addEventListener('blur', release);
  let wheel = { target: null as EventTarget | null, time: -Infinity };
  addEventListener('wheel', (e) => {
    if (e.target !== wheel.target || e.timeStamp - wheel.time > REST) flush();
    wheel = { target: e.target, time: e.timeStamp };
  }, { capture: true, passive: true });
  addEventListener('keydown', (e) => { if (!e.repeat && !host.isTyping(e)) flush(); }, true);
  addEventListener('visibilitychange', () => { if (document.hidden) commit(); }, true);
  addEventListener('beforeunload', (e) => {
    commit();
    // Solo si se perdería: lo demás está en el navegador.
    if ((failing && unsaved()) || host.busy()) e.preventDefault();
  });

  addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 's') {
      e.preventDefault();
      if (!e.repeat) save(e.shiftKey);
    } else if (key === 'o' && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) open();
    } else if ((key === 'z' || (key === 'y' && !e.shiftKey)) && !host.isTyping(e)) {
      // Al escribir texto, deshace el propio campo.
      e.preventDefault();
      travel(key === 'y' || e.shiftKey ? 'redo' : 'undo');
    }
  });

  return {
    touch, files, keepLayout,
    /** Con `true`, lo que cambie desde ahora es un solo paso del historial, hasta que se llame con `false`. */
    hold(on: boolean): void {
      // Lo de antes y lo de dentro, cada uno en su paso. Si otro ya lo ha pedido, va en el suyo.
      if (on ? held === 0 : held === 1) {
        commit();
        started = false;
      }
      held = Math.max(0, held + (on ? 1 : -1));
    },
    /** Abre ese archivo. Con `from`, se podrá guardar encima. */
    openFile: (file: () => Promise<File>, from?: FileSystemFileHandle, after?: () => void) => enqueue(async () => read(await file(), from, after)),
    /** Abre un proyecto ya hecho, como una canción de fábrica: como un archivo, pero guardar pregunta dónde. */
    openState: (state: ProjectState, title: string, after?: () => void) => discard(async () => {
      await replace(state, { name: title });
      store();
      host.opened();
      after?.();
    }),
    decode,
    /** Lee un archivo entero, con su audio, para abrirlo después sin espera. Hay que guardar lo que da: sin nadie que lo tenga, se olvida. */
    async readAhead(file: File) {
      const content = await decode(file);
      library.store(content.samples, content.external);
      const audio = await Promise.all(idsOf(JSON.stringify(content.project)).map((id) => library.get(id)));
      return { file, content, audio };
    },
    /** Lo abre sin preguntar, para no parar un concierto: si había algo sin guardar, queda en «Recientes». Rechaza si no se puede. */
    openNow: (file: File, from?: FileSystemFileHandle, read?: ProjectFile) => new Promise<void>((resolve, reject) => enqueue(async () => {
      try {
        host.settle();
        commit();
        const content = read ?? await decode(file);
        if (unsaved()) await copy(sessionOf(history.state), samplesOf(history.state)).catch(console.error);
        await put(file, content, from);
        resolve();
      } catch (e) {
        reject(e as Error);
      }
    })),
    /** Pide archivos de canciones, sin abrirlas. */
    pickSeveral: () => pickFiles(KIND),
    /** Lo que hay abierto, para volver a abrirlo: su archivo o, si no tiene, una copia. */
    async source(): Promise<{ name: string; source: FileSystemFileHandle | File }> {
      host.settle();
      await host.beforeSave();
      commit();
      const title = name || t('file.untitled');
      return { name: title, source: handle ?? new File([await encode(history.state)], title + EXTENSION) };
    },
    /** Pide el archivo de una canción, sin abrirla. */
    pick: async () => (await pickFile(KIND))?.file,
    /** Nombre del archivo, sin extensión. Vacío si no tiene. */
    get name() { return name; },
    /** Espera a que todo lo hecho esté guardado en el navegador, para poder recargar la página. */
    async settle(): Promise<void> {
      host.settle();
      await host.beforeSave();
      commit();
      await storing;
    },
    /** Vuelve a escribir el título de la página. */
    refresh: show,
    /** Deja el proyecto así, como un paso del historial: lo que cambia desde fuera, como un asistente de IA. */
    change: (state: ProjectState, pattern: number) => new Promise<void>((resolve, reject) => enqueue(async () => {
      host.settle();
      commit();
      try {
        await apply(state, pattern, false);
      } catch (e) {
        reject(e as Error);
        return;
      }
      dirty = true;
      commit();
      resolve();
    })),
    /** Como Ctrl+Z. Acaba cuando está deshecho. */
    undo: () => new Promise<void>((resolve) => {
      travel('undo');
      enqueue(async () => resolve());
    }),
    /** Pone en los canales los samples que hayan aparecido. No es un cambio del proyecto. */
    relink: () => enqueue(async () => {
      commit();
      await apply(JSON.parse(history.state) as ProjectState, host.pattern(), false);
      store();
    }),
    /** Sigue donde se dejó o, si no hay nada guardado, empieza un proyecto nuevo. */
    async start(): Promise<void> {
      loadRecent().then((list) => {
        recent = list;
        host.filesChanged();
      }, (e: Error) => console.error(e));
      slot = await claimSession();
      // Que el navegador no lo tire si le falta sitio. Firefox preguntaría, sin que se haya pedido nada.
      if (!navigator.userAgent.includes('Firefox')) void navigator.storage?.persist?.().catch(() => {});
      const main = slot === 'current';
      void (main ? adoptTabs() : Promise.resolve()).then(listed).catch(console.error);
      try {
        if (await restore(slot)) return;
      } catch (e) {
        console.error(e);
        // Lo primero que se guarde se pondría encima.
        await setAside(slot).then(listed).catch(console.error);
        showError(t('session.lost'));
      }
      await replace(defaultProject(), { name: '' });
      if (!main) host.hint(t('session.other'));
    },
  };
}
