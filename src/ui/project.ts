import { History } from '../core/history.ts';
import { decodeProject, encodeProject, EXTENSION, FILE_TYPE } from '../core/project-file.ts';
import { defaultProject, readProject, type ProjectState } from '../core/project-state.ts';
import type { SampleLibrary } from '../core/sample-library.ts';
import { loadSession, saveSession } from '../core/session-store.ts';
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
  isTyping(e: KeyboardEvent): boolean;
  hint(text: string): void;
}

/** Los selectores de archivos de Chromium, que TypeScript no conoce. Permiten guardar encima. */
type Picker<T> = (options: {
  suggestedName?: string;
  excludeAcceptAllOption: boolean;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<T>;
const pickers = () => window as unknown as {
  showSaveFilePicker?: Picker<FileSystemFileHandle>;
  showOpenFilePicker?: Picker<FileSystemFileHandle[]>;
};
const types = [{ description: 'Proyecto de web-studio', accept: { [FILE_TYPE]: [EXTENSION] } }];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const withoutExtension = (file: string) => file.replace(/\.[^.]+$/, '');

/** Historial, guardado, apertura y sesión del proyecto. */
export function createProject(host: ProjectHost, library: SampleLibrary) {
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
  let warned = false;

  const unsaved = () => history.state !== saved;
  const samplesOf = (state: string) =>
    library.filesOf((JSON.parse(state) as ProjectState).channels.map((c) => c.sample));

  function show(): void {
    undoButton.disabled = !history.canUndo;
    redoButton.disabled = !history.canRedo;
    document.title = `${unsaved() ? '• ' : ''}${name || 'Sin título'} · web-studio`;
  }

  function store(): void {
    const { state } = history;
    const session = { state, name, unsaved: unsaved(), pattern: host.pattern(), handle };
    storing = storing.then(() => saveSession(session, samplesOf(state))).then(() => {
      if (!dirty) document.documentElement.dataset.session = 'guardada';
    }, (e: Error) => {
      console.error(e);
      // Una vez basta: sin sitio o sin permiso, fallaría con cada cambio.
      if (!warned) host.hint('El navegador no deja guardar la sesión. Guarda el proyecto en un archivo.');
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
    openConfirm('Hay cambios sin guardar.', 'Descartar', ...place(), () => enqueue(work));
  }

  const create = () => discard(async () => {
    await replace(defaultProject(), { name: '' });
    store();
  });

  async function read(file: File, from?: FileSystemFileHandle): Promise<void> {
    let content;
    try {
      content = decodeProject(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(`No se pudo abrir ${file.name}: no es un proyecto o está dañado.`);
    }
    discard(async () => {
      library.store(content.samples);
      try {
        await replace(content.project, { name: withoutExtension(file.name), handle: from });
      } catch (e) {
        console.error(e);
        throw new Error(`No se pudo abrir ${file.name}: falta algún sample o no se puede leer.`);
      }
      store();
    });
  }

  function open(): void {
    const { showOpenFilePicker, showSaveFilePicker } = pickers();
    if (showOpenFilePicker && showSaveFilePicker) {
      const picked = showOpenFilePicker.call(window, { types, excludeAcceptAllOption: true });
      return enqueue(async () => {
        const [from] = await picked;
        await read(await from.getFile(), from);
      });
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = EXTENSION;
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) enqueue(() => read(file));
    };
    input.click();
  }

  function markSaved(state: string, as: string): void {
    saved = state;
    name = as;
    show();
    store();
    host.hint(`Guardado: ${as}${EXTENSION}`);
  }

  /** Guarda. Con `as`, siempre pregunta dónde. */
  function save(as = false): void {
    flush();
    const { state } = history;
    const blob = () => encodeProject(JSON.parse(state) as ProjectState, samplesOf(state));
    const { showSaveFilePicker } = pickers();
    if (showSaveFilePicker) {
      // El selector se abre ya: el navegador solo lo permite justo después del gesto.
      const picked = !as && handle ? handle
        : showSaveFilePicker.call(window, {
          suggestedName: `${name || 'Sin título'}${EXTENSION}`, types, excludeAcceptAllOption: true,
        });
      return enqueue(async () => {
        const to = await picked;
        try {
          const file = await to.createWritable();
          await file.write(blob());
          await file.close();
        } catch (e) {
          console.error(e);
          throw new Error(`No se pudo guardar ${to.name}. Prueba con Guardar como…`);
        }
        handle = to;
        markSaved(state, withoutExtension(to.name));
      });
    }
    const download = (as: string) => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob());
      link.download = `${as}${EXTENSION}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      markSaved(state, as);
    };
    if (name && !as) download(name);
    else openName(name || 'Sin título', 'Guardar', ...place(), download);
  }

  undoButton.onclick = () => travel('undo');
  redoButton.onclick = () => travel('redo');
  fileButton.onclick = () => openMenu(...place(), 'Archivo', [[
    [{ label: 'Nuevo', run: create }, { label: 'Abrir…', shortcut: 'Ctrl+O', run: open }],
    [
      { label: 'Guardar', shortcut: 'Ctrl+S', run: () => save() },
      { label: 'Guardar como…', shortcut: 'Ctrl+Mayús+S', run: () => save(true) },
    ],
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
    /** Sigue donde se dejó o, si no hay nada guardado, empieza un proyecto nuevo. */
    async start(): Promise<void> {
      try {
        const last = await loadSession();
        if (last) {
          const { state, ...from } = last.session;
          library.store(last.samples);
          return await replace(readProject(JSON.parse(state)), from);
        }
      } catch (e) {
        console.error(e);
        host.hint('No se pudo recuperar la última sesión.');
      }
      await replace(defaultProject(), { name: '' });
    },
  };
}
