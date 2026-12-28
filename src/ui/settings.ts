import {
  decodeEnvironment, encodeEnvironment, ENVIRONMENT_EXTENSION, ENVIRONMENT_TYPE, isReadable, OLD_ENVIRONMENT_EXTENSION, saveEnvironment,
  type Environment, type FolderKind, type UserFolder,
} from '../core/environment.ts';
import { repository } from './agreement.ts';
import type { Midi } from '../core/midi/midi.ts';
import { createAudioSettings, type AudioState } from './audio-settings.ts';
import type { Linking } from './linking.ts';
import { createMidiSettings } from './midi-settings.ts';
import { createPluginSettings } from './plugins.ts';
import { createAssistantSettings, type Assistant } from './assistant.ts';
import { LANGUAGES, setLanguage, t, tag, type Args, type Key, type Language } from '../i18n/index.ts';
import type { Compression } from '../core/codecs.ts';
import {
  BUILTIN, decodeTheme, encodeTheme, findTheme, idOf, ImageError, isBuiltin, KNOBS, OLD_THEME_EXTENSION, THEME_EXTENSION, THEME_TYPE, type BuiltinId, type Knobs,
} from '../core/theme.ts';
import { VERSION } from '../core/version.ts';
import { explain, pickFile, pickFolder, saveAs, type FileKind } from './files.ts';
import { mergePresets } from '../core/presets.ts';
import type { Control } from './drag-value.ts';
import { createSelect, type Choice } from './select.ts';
import { CLOCK_MODES, VISUALIZERS, type ClockMode, type Visualizer } from '../core/console.ts';
import { showTheme } from './theme.ts';
import { findWindow, openWindow } from './window.ts';
import { showError } from './hint.ts';
import { openConfirm } from './forms.ts';
import { toggleShortcuts } from './welcome.ts';
import { forgets, install, installable, onInstallable } from './install.ts';

const KIND: FileKind = { name: () => t('env.kind'), extension: ENVIRONMENT_EXTENSION, also: [OLD_ENVIRONMENT_EXTENSION], type: ENVIRONMENT_TYPE };
const THEME: FileKind = { name: () => t('theme.kind'), extension: THEME_EXTENSION, also: [OLD_THEME_EXTENSION], type: THEME_TYPE };

export interface Settings {
  /** Abre la ventana de configuración o, si ya estaba abierta, la cierra. */
  toggle(): void;
  /** Pide una carpeta y la añade al entorno. Nada si se cancela. */
  addFolder(kind: FolderKind): Promise<UserFolder | undefined>;
  /** Pide permiso para leer una carpeta que lo tiene pendiente. */
  allow(kind: FolderKind, folder: UserFolder): Promise<void>;
  /** Enseña lo que haya cambiado por otro lado. */
  refresh(): void;
  /** Un entorno soltado: como «Cargar entorno…». */
  openEnvironment(file: File): void;
  /** Un tema soltado: como «Importar tema…». */
  openTheme(file: File): void;
}

export function make<K extends keyof HTMLElementTagNameMap>(tagName: K, className: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tagName);
  el.className = className;
  el.append(...children);
  return el;
}
export const text = (key: Key, className = '', args?: Args) => tag(make('span', className), 'text', key, args);

export function button(label: Key, onclick: () => void): HTMLButtonElement {
  const b = tag(make('button', 'key'), 'text', label);
  b.type = 'button';
  b.onclick = onclick;
  return b;
}

/** Desplegable de idiomas. Cambia `env`; lo demás es cosa de `change`. */
export function languageSelect(env: Environment, change: (code: Language | undefined) => void): Control {
  const languages: Choice<Language | undefined>[] = [
    { value: undefined, label: 'language.auto' },
    ...Object.entries(LANGUAGES).map(([code, name]) => ({ value: code as Language, label: 'language' as const, name })),
  ];
  return createSelect('language', languages, () => env.language, (code) => {
    env.language = code;
    change(code);
  });
}

export interface SettingsHost {
  hint(text: string): void;
  /** Las carpetas han podido cambiar. */
  onChange(): void;
  audio: AudioState;
  midi: Midi;
  /** Para enlazar los mandos de los equipos con los de aquí. */
  linking: Linking;
  assistant: Assistant;
  /** Abre la bienvenida. */
  welcome(): void;
}

/** Ventana de la tuerca: todo lo que es del programa y no de una canción. Cambia y guarda `env`. */
export function createSettings(env: Environment, { hint, onChange, audio, midi, linking, assistant, welcome }: SettingsHost): Settings {
  let refresh = () => {};
  let destroy = () => {};
  const report = (work: Promise<unknown>) => void work.catch((e: Error) => {
    if (e.name === 'AbortError') return;
    console.error(e);
    showError(e.message);
  });
  const changed = () => {
    refresh();
    onChange();
    report(saveEnvironment(env));
  };

  /** Ocupa el sitio de `instead` o de la que estuviera pendiente con el mismo nombre. */
  async function addFolder(kind: FolderKind, instead?: UserFolder): Promise<UserFolder | undefined> {
    const picked = await pickFolder(kind);
    if (!picked) return undefined;
    const all = env[kind];
    for (const f of all) {
      if (f.handle && picked.handle && await f.handle.isSameEntry(picked.handle)) return f;
    }
    const target = instead ?? all.find((f) => f.name === picked.name && !f.handle && !f.files);
    if (target) {
      delete target.handle;
      delete target.files;
      Object.assign(target, picked);
    } else {
      all.push(picked);
    }
    changed();
    return target ?? picked;
  }

  async function allow(kind: FolderKind, folder: UserFolder): Promise<void> {
    // Si ya se conoce la carpeta, basta con volver a dar permiso.
    if (folder.handle) await isReadable(folder, true);
    else await addFolder(kind, folder);
    refresh();
    onChange();
  }

  function save(kind: FileKind, name: string, content: Promise<Blob>): void {
    report(saveAs(kind, name, content).then((file) => hint(t('file.saved', { file }))));
  }

  async function load(): Promise<void> {
    const picked = await pickFile(KIND);
    if (picked) await loadEnvironment(picked.file);
  }
  async function loadEnvironment(file: File): Promise<void> {
    const { name } = file;
    let content;
    try {
      content = await decodeEnvironment(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(explain(e, name, 'env.bad'));
    }
    const next = content.environment;
    // Las carpetas ya autorizadas en este navegador no hay que volver a elegirlas.
    for (const kind of ['folders', 'songFolders'] as const) {
      next[kind] = next[kind].map((f) => env[kind].find((known) => known.name === f.name) ?? f);
    }
    // Los presets se suman: los de aquí pueden no estar en ningún otro sitio.
    next.presets = mergePresets(env.presets, next.presets);
    // La tarjeta de otro ordenador no sirve aquí.
    if (env.audio.output) next.audio.output = env.audio.output;
    // El acuerdo del archivo es constancia de quien lo guardó. Aquí vale el que se aceptó aquí.
    next.agreement = env.agreement;
    Object.assign(env, next);
    showTheme(env);
    await setLanguage(env.language);
    changed();
    if (content.newer) hint(t('env.newer', { file: name, version: content.app ?? '?' }));
  }

  const themeChanged = () => {
    showTheme(env);
    changed();
  };
  const themeName = (id: string) => (isBuiltin(id) ? t(`theme.${id}`) : findTheme(id, env.themes).name);

  function saveTheme(): void {
    const name = themeName(env.theme);
    save(THEME, name, encodeTheme({ ...findTheme(env.theme, env.themes), name }, env.compression));
  }

  async function loadTheme(): Promise<void> {
    const picked = await pickFile(THEME);
    if (picked) await openTheme(picked.file);
  }
  async function openTheme(file: File): Promise<void> {
    const { name } = file;
    let content;
    try {
      content = await decodeTheme(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(e instanceof ImageError ? t('theme.image', { file: name, image: e.image }) : explain(e, name, 'theme.bad'));
    }
    const { theme, newer, app } = content;
    // Importar otra vez el mismo lo actualiza, para poder ir probando mientras se hace.
    const id = idOf(theme);
    const at = env.themes.findIndex((x) => idOf(x) === id);
    env.themes = at < 0 ? [...env.themes, theme] : env.themes.with(at, theme);
    env.theme = id;
    themeChanged();
    if (newer) hint(t('env.newer', { file: name, version: app ?? '?' }));
  }

  function folderBox(kind: FolderKind): Control {
    const list = make('ul', 'folder-list');
    let turn = 0;
    return {
      el: make('section', 'box', make('h3', '', text(kind)), text(`${kind}.tip`, 'dim'), list,
        button('folders.add', () => report(addFolder(kind)))),
      refresh() {
        const mine = ++turn;
        void Promise.all(env[kind].map((f) => isReadable(f))).then((readable) => {
          if (mine !== turn) return;
          const rows = env[kind].map((folder, i) => {
            const name = make('span', 'folder-name');
            name.textContent = folder.name;
            const forget = make('button', 'window-button');
            forget.type = 'button';
            forget.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
            tag(tag(forget, 'label', 'folders.forget', { name: folder.name }), 'title', 'remove');
            forget.onclick = () => {
              env[kind] = env[kind].filter((f) => f !== folder);
              changed();
            };
            return make('li', '', name,
              ...(readable[i] ? [] : [text('folders.pending', 'warning'), button('folders.allow', () => report(allow(kind, folder)))]), forget);
          });
          list.replaceChildren(...(rows.length > 0 ? rows : [make('li', '', text('folders.none', 'dim'))]));
        });
      },
    };
  }

  function createGui(): HTMLElement {
    const themes: Choice<string>[] = [];
    const theme = createSelect('theme', themes, () => env.theme, (id) => {
      env.theme = id;
      themeChanged();
    });
    const knobs = createSelect('knobs', KNOBS.map((value): Choice<Knobs> => ({ value, label: `knobs.${value}` })), () => env.knobs, (value) => {
      env.knobs = value;
      themeChanged();
    });
    const clock = createSelect('clock', CLOCK_MODES.map((value): Choice<ClockMode> => ({ value, label: `clock.${value}` })), () => env.console.clock, (value) => {
      env.console.clock = value;
      changed();
    });
    const visualizer = createSelect('visualizer', VISUALIZERS.map((value): Choice<Visualizer> => ({ value, label: `visualizer.${value}` })), () => env.console.visualizer, (value) => {
      env.console.visualizer = value;
      changed();
    });
    const removeTheme = button('remove', () => {
      const { left, bottom } = removeTheme.getBoundingClientRect();
      const gone = env.themes.find((x) => idOf(x) === env.theme);
      if (gone) openConfirm(t('presets.sure', { name: gone.name }), t('remove'), left, bottom, () => {
        env.themes = env.themes.filter((x) => x !== gone);
        env.theme = 'plum';
        themeChanged();
      });
    });
    const language = languageSelect(env, (code) => {
      changed();
      report(setLanguage(code));
    });
    const overflow = make('input', '');
    overflow.type = 'checkbox';
    overflow.onchange = () => {
      env.overflow = overflow.checked;
      changed();
    };
    const installer = make('div', 'line', button('install', install), text('install.tip', 'dim'));
    const offer = () => { installer.hidden = !installable(); };
    onInstallable(offer);
    offer();
    const embed = make('input', '');
    embed.type = 'checkbox';
    embed.onchange = () => {
      env.embedSamples = embed.checked;
      changed();
    };
    const compressions = (['deflate', 'zstd', 'store'] as const)
      .map((value): Choice<Compression> => ({ value, label: `compression.${value}` }));
    const compression = createSelect('compression', compressions, () => env.compression, (value) => {
      env.compression = value;
      changed();
    });
    const version = make('strong', '');
    version.textContent = `mudio ${VERSION}`;
    const sound = createAudioSettings(env, audio, changed, report);
    const devices = createMidiSettings(env, midi, linking, changed, report);
    const ai = createAssistantSettings(env, assistant, changed);
    const plugins = createPluginSettings(env, changed, report);
    const folders = folderBox('folders');
    const songFolders = folderBox('songFolders');
    destroy = plugins.destroy;
    refresh = () => {
      themes.splice(0, Infinity,
        ...(Object.keys(BUILTIN) as BuiltinId[]).map((id): Choice<string> => ({ value: id, label: `theme.${id}` })),
        ...env.themes.map((x): Choice<string> => ({ value: idOf(x), label: 'theme', name: x.name })));
      theme.refresh();
      knobs.refresh();
      clock.refresh();
      visualizer.refresh();
      removeTheme.disabled = isBuiltin(env.theme);
      language.refresh();
      embed.checked = env.embedSamples;
      overflow.checked = env.overflow;
      compression.refresh();
      sound.refresh();
      devices.refresh();
      ai.refresh();
      plugins.refresh();
      folders.refresh();
      songFolders.refresh();
    };
    refresh();
    return make('div', 'settings',
      make('section', 'box', make('h3', '', text('language')), language.el),
      make('section', 'box', make('h3', '', text('theme')),
        make('div', 'line', theme.el, button('theme.save', saveTheme), button('theme.load', () => report(loadTheme())), removeTheme),
        text('theme.tip', 'dim'), make('div', 'line', text('knobs'), knobs.el),
        make('label', 'line', overflow, text('overflow')), text('overflow.tip', 'dim')),
      make('section', 'box', make('h3', '', text('console')),
        make('div', 'line', text('clock'), clock.el), make('div', 'line', text('visualizer'), visualizer.el)),
      sound.el, devices.el, ai.el, folders.el, songFolders.el, plugins.el,
      make('section', 'box', make('h3', '', text('project')), make('label', 'line', embed, text('embed')), text('embed.tip', 'dim'),
        make('div', 'line', text('compression'), compression.el), text('compression.tip', 'dim')),
      make('section', 'box', make('h3', '', text('env')), text('env.tip', 'dim'),
        make('div', 'line', button('env.save', () => save(KIND, 'mudio', encodeEnvironment(env))), button('env.load', () => report(load())))),
      make('section', 'box', make('h3', '', text('help.title')), text('help', 'dim'), make('div', 'line', button('shortcuts', () => toggleShortcuts()), button('welcome', welcome))),
      make('section', 'box', make('h3', '', text('about')), version, text('about.tip', 'dim'), installer, ...(forgets() ? [text('install.forgets', 'dim')] : []), repository(),
        text('agreement.warranty', 'dim'),
        ...(env.agreement ? [text('about.accepted', 'dim', { date: new Date(env.agreement.date).toLocaleDateString('sv') })] : [])));
  }

  return {
    addFolder: (kind) => addFolder(kind),
    allow,
    refresh: () => refresh(),
    openEnvironment: (file) => report(loadEnvironment(file)),
    openTheme: (file) => report(openTheme(file)),
    toggle() {
      const opened = findWindow('settings');
      if (opened) {
        if (!opened.rescue()) opened.close();
        return;
      }
      openWindow({
        id: 'settings', title: () => t('settings'),
        tabs: [{ id: 'settings', label: () => t('settings'), icon: '', createGui, destroyGui: () => { destroy(); refresh = destroy = () => {}; } }],
      });
    },
  };
}
