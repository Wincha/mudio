import { History } from '../core/history.ts';
import { isCurrent } from '../core/agreement.ts';
import { decodeProject, encodeProject, EXTENSION, FILE_TYPE } from '../core/project-file.ts';
import { defaultProject, readProject, type ProjectState } from '../core/project-state.ts';
import type { SampleLibrary } from '../core/sample-library.ts';
import { loadSession, saveSession } from '../core/session-store.ts';
import type { Environment } from '../core/environment.ts';
import { shortcut, t } from '../i18n/index.ts';
import { canSave, download, explain, pickDestination, pickFile, writeFile, type FileKind } from './files.ts';
import { openConfirm, openName } from './forms.ts';
import { openMenu } from './popup.ts';

/** Sin cambios durante este tiempo, se anota el paso en el historial y se guarda la sesión. */
const REST = 500;

/** Lo que la aplicación pone de su parte. */
export interface ProjectHost {
  capture(): ProjectState;
  /**
   * Deja la aplicación en ese estado, con ese patrón elegido si existe. Si `fresh`, es otro
   * proyecto y no se aprovecha nada del anterior. Si falla, no ha tocado nada.
   */
  apply(state: ProjectState, pattern: number, fresh: boolean): Promise<void>;
  /** Identificador del patrón elegido. */
  pattern(): number;
  /** Se ha abierto un proyecto de un archivo. */
  opened(): void;
  /** Enseña los samples que faltan. */
  showMissing(): void;
  exportAudio(): void;
  isTyping(e: KeyboardEvent): boolean;
  hint(text: string): void;
}

const KIND: FileKind = { name: () => t('file.kind'), extension: EXTENSION, type: FILE_TYPE };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const withoutExtension = (file: string) => file.replace(/\.[^.]+$/, '');

/** Historial, guardado, apertura y sesión del proyecto. */
export function createProject(host: ProjectHost, library: SampleLibrary, env: Environment) {
  const undoButton = $<HTMLButtonElement>('undo');
  const redoButton = $<HTMLButtonElement>('redo');
  const fileButton = $('file');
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
  let queue = Promise.resolve();
  let storing = Promise.resolve();
  let lastStore = 0;
  let warned = false;

  const unsaved = () => history.state !== saved;
  const idsOf = (state: string) => (JSON.parse(state) as ProjectState).channels.map((c) => c.sample);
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
    const session = { state, name, unsaved: unsaved(), pattern: host.pattern(), handle, missing: missingOf(state) };
    storing = storing.then(() => saveSession(session, samplesOf(state))).then(() => {
      // Si hay otro guardado en cola, todavía falta lo último.
      if (!dirty && mine === lastStore) document.documentElement.dataset.session = 'guardada';
    }, (e: Error) => {
      console.error(e);
      // Una vez basta: sin sitio o sin permiso, fallaría con cada cambio.
      if (!warned) host.hint(t('session.failed'));
      warned = true;
    });
  }

  /** Algo ha podido cambiar. Se puede llamar muchas veces por gesto. */
  function touch(): void {
    if (applying) return;
    dirty = true;
    delete document.documentElement.dataset.session;
    clearTimeout(timer);
    timer = window.setTimeout(flush, REST);
  }

  /** Cierra el paso en curso: lo que cambie después se deshará aparte. */
  function flush(): void {
    clearTimeout(timer);
    if (!dirty || applying) return;
    // Un arrastre es un solo paso, aunque el ratón se pare a medias.
    if (pointerDown) {
      timer = window.setTimeout(flush, REST);
      return;
    }
    dirty = false;
    history.push(JSON.stringify(host.capture()), host.pattern());
    show();
    store();
  }

  /** De una en una: aplicar un estado puede tener que esperar a que se decodifique un sample. */
  function enqueue(work: () => Promise<void>): void {
    queue = queue.then(work).catch((e: Error) => {
      if (e.name === 'AbortError') return;
      console.error(e);
      host.hint(e.message);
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

  const travel = (way: 'undo' | 'redo') => enqueue(async () => {
    if (pointerDown) return;
    flush();
    const entry = history[way]();
    if (!entry) return;
    await apply(JSON.parse(entry.state) as ProjectState, entry.pattern, false);
    show();
    store();
  });

  /** Empieza con otro proyecto, sin historial. */
  async function replace(
    state: ProjectState,
    from: { name: string; pattern?: number; unsaved?: boolean; handle?: FileSystemFileHandle },
  ): Promise<void> {
    await apply(state, from.pattern ?? state.patterns[0].id, true);
    history = new History(JSON.stringify(host.capture()));
    saved = from.unsaved ? undefined : history.state;
    ({ name, handle } = from);
    show();
  }

  const place = () => {
    const { left, bottom } = fileButton.getBoundingClientRect();
    return [left, bottom] as const;
  };

  /** Hace `work`, preguntando antes si se perdería algo. */
  function discard(work: () => Promise<void>): void {
    flush();
    if (!unsaved()) return enqueue(work);
    openConfirm(t('file.unsaved'), t('file.discard'), ...place(), () => enqueue(work));
  }

  const create = () => discard(async () => {
    await replace(defaultProject(), { name: '' });
    store();
  });

  async function read(file: File, from?: FileSystemFileHandle): Promise<void> {
    let content;
    try {
      content = await decodeProject(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(explain(e, file.name, 'file.bad'));
    }
    discard(async () => {
      library.store(content.samples, content.external);
      await replace(content.project, { name: withoutExtension(file.name), handle: content.newer ? undefined : from });
      store();
      host.opened();
      // Sin `handle`, guardar pregunta dónde: no se pisa el original con una copia incompleta.
      if (content.newer) host.hint(t('file.newer', { file: file.name, version: content.app ?? '?' }));
    });
  }

  function open(): void {
    // Fuera de la cola: mientras el usuario elige, se tiene que poder seguir deshaciendo.
    pickFile(KIND).then((picked) => {
      if (picked) enqueue(() => read(picked.file, picked.handle));
    }, (e: Error) => host.hint(e.message));
  }

  function markSaved(state: string, as: string): void {
    saved = state;
    name = as;
    show();
    store();
    host.hint(t('file.saved', { file: as + EXTENSION }));
  }

  async function encode(state: string): Promise<Blob> {
    if (!isCurrent(env.agreement)) throw new Error(t('agreement.needed'));
    const project = JSON.parse(state) as ProjectState;
    const samples = samplesOf(state);
    const missing = missingOf(state);
    if (env.embedSamples) return encodeProject(project, samples, missing, env);
    const refs = samples.map(({ id, name, bytes }) => ({ id, name, size: bytes.byteLength }));
    return encodeProject(project, [], [...refs, ...missing], env);
  }

  /** Guarda. Con `as`, siempre pregunta dónde. */
  function save(as = false): void {
    flush();
    const { state } = history;
    const proposed = name || t('file.untitled');
    if (canSave()) {
      // El selector se abre ya: el navegador solo lo permite justo después del gesto.
      const picked = !as && handle ? handle : pickDestination(KIND, proposed);
      return enqueue(async () => {
        const to = await picked;
        try {
          await writeFile(to, await encode(state));
        } catch (e) {
          console.error(e);
          throw new Error(t('file.saveFailed', { file: to.name }));
        }
        handle = to;
        markSaved(state, withoutExtension(to.name));
      });
    }
    const done = (as: string) => enqueue(async () => {
      download(await encode(state), as + EXTENSION);
      markSaved(state, as);
    });
    if (name && !as) done(name);
    else openName(proposed, t('file.save'), ...place(), done);
  }

  undoButton.onclick = () => travel('undo');
  redoButton.onclick = () => travel('redo');
  fileButton.onclick = () => openMenu(...place(), t('file'), [[
    [{ label: t('file.new'), run: create }, { label: t('file.open'), shortcut: 'Ctrl+O', run: open }],
    [
      { label: t('file.save'), shortcut: 'Ctrl+S', run: () => save() },
      { label: t('file.saveAs'), shortcut: shortcut('Ctrl+Shift+S'), run: () => save(true) },
    ],
    [{ label: t('export.menu'), run: host.exportAudio }],
    [{ label: t('missing.menu'), disabled: missingOf(history.state).length === 0, run: host.showMissing }],
  ]]);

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
  addEventListener('visibilitychange', () => { if (document.hidden) flush(); }, true);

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
    touch,
    /** Nombre del archivo, sin extensión. Vacío si no tiene. */
    get name() { return name; },
    /** Vuelve a escribir el título de la página. */
    refresh: show,
    /** Pone en los canales los samples que hayan aparecido. No es un cambio del proyecto. */
    relink: () => enqueue(async () => {
      flush();
      await apply(JSON.parse(history.state) as ProjectState, host.pattern(), false);
      store();
    }),
    /** Sigue donde se dejó o, si no hay nada guardado, empieza un proyecto nuevo. */
    async start(): Promise<void> {
      try {
        const last = await loadSession();
        if (last) {
          const { state, ...from } = last.session;
          library.store(last.samples, last.session.missing);
          return await replace(readProject(JSON.parse(state)), from);
        }
      } catch (e) {
        console.error(e);
        host.hint(t('session.lost'));
      }
      await replace(defaultProject(), { name: '' });
    },
  };
}
