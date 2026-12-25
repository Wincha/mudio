import type { Compression } from '../core/codecs.ts';
import { decodePreset, encodePreset, PRESET_EXTENSION, PRESET_TYPE, presetTarget, type PresetFile, type PresetSample } from '../core/preset-file.ts';
import { sameValues, withoutPreset, withPreset, type UserPresets, type Values } from '../core/presets.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { explain, pickFile, saveAs, type FileKind } from './files.ts';
import { openConfirm, openName } from './forms.ts';
import { showError, showHint as hint } from './hint.ts';
import { openMenu, type MenuGroup, type MenuItem } from './popup.ts';

export interface PresetGroup {
  category?: Key;
  /** Una familia de presets numerados, y cómo se llama. */
  family?(): string;
  /** `label`, si va numerado: entonces `name` solo lo distingue. */
  presets: readonly ({ name: Key; label?: undefined; values: Values } | { name: string; label(): string; values: Values })[];
}

/** Lo que pone de su parte quien tiene presets: un efecto, un instrumento o un plugin. */
export interface PresetHost {
  /** De qué son, para guardar los del usuario: `effect.reverb`. */
  kind: string;
  /** De quién son los ajustes: se recuerda su último preset mientras exista. */
  owner: object;
  factory: readonly PresetGroup[];
  /** Si se pueden ver en un menú, por nombres y categorías. Si no, solo se recorren con las flechas. */
  listed: boolean;
  get(): Values;
  set(values: Values): void;
  /** Completa los de un preset guardado antes de que tuviera más ajustes. */
  complete?(values: Values): Values;
  /** Cómo se llama en un archivo mientras sea el de fábrica. */
  title(): string;
  /** El sonido que va dentro del archivo, si lo hay. */
  sample?(): PresetSample | undefined;
  /** Pone el de un archivo, que puede ser de otra cosa. Rechaza con un mensaje legible. */
  open(preset: PresetFile): Promise<void>;
}

export interface PresetBar extends Control { destroy(): void }

interface Preset { id: string; label(): string; values: Values; own: boolean }

interface Store { presets: UserPresets; compression: Compression }
let store: Store = { presets: {}, compression: 'deflate' };
let save = () => {};
const bars = new Set<() => void>();
/** El último que se eligió para cada cosa, aunque después se hayan movido sus mandos. */
const chosen = new WeakMap<object, string>();
/** El que se abrió de un archivo. No está en ninguna lista, pero se sabe cuál es. */
const opened = new WeakMap<object, Preset & { kind: string }>();

const FILE: FileKind = { name: () => t('presets.kind'), extension: PRESET_EXTENSION, type: PRESET_TYPE };

/** Dice dónde están los del usuario. Se lee cada vez, así que se pueden cambiar todos de golpe. */
export function usePresets(where: Store, changed: () => void): void {
  store = where;
  save = changed;
}

/** Vuelve a pintar las barras abiertas, si los del usuario han podido cambiar. */
export function refreshPresets(): void { for (const refresh of bars) refresh(); }

/** Apunta que los ajustes de `owner` son los de ese archivo, que tienen que ser ya los puestos. */
export function markOpened(owner: object, kind: string, name: string, values: Values): void {
  const preset = { id: `file:${name}`, label: () => name, values, own: false, kind };
  opened.set(owner, preset);
  chosen.set(owner, preset.id);
  refreshPresets();
}

/** Lee un archivo de preset de algo que aquí se conozca. Rechaza con un mensaje legible. */
export async function readPresetFile(file: File): Promise<PresetFile> {
  let content;
  try {
    content = await decodePreset(await file.arrayBuffer());
  } catch (e) {
    console.error(e);
    throw new Error(explain(e, file.name, 'presets.bad'));
  }
  if (!presetTarget(content.preset.kind)) throw new Error(t('presets.unknown', { file: file.name }));
  if (content.newer) hint(t('env.newer', { file: file.name, version: content.app ?? '?' }));
  return content.preset;
}

const report = (work: Promise<unknown>) => void work.catch((e: Error) => { if (e.name !== 'AbortError') showError(e.message); });

/** Para un menú: elegir un archivo de preset y ponerlo. Hay que llamarlo desde un gesto del usuario. */
export function pickPreset(put: (preset: PresetFile) => Promise<void>): void {
  report(pickFile(FILE).then(async (picked) => { if (picked) await put(await readPresetFile(picked.file)); }));
}

function button(className: string, icon = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.innerHTML = icon;
  return b;
}

/** Barra para el título de una ventana: anterior, el puesto y siguiente. */
export function createPresetBar(host: PresetHost): PresetBar {
  const { kind, owner } = host;
  const factory = host.factory.map(({ category, family, presets }) => ({
    family, title: category && (() => t(category)), presets: presets.map(({ name, label, values }): Preset => ({ id: name, label: label ?? (() => t(name as Key)), values, own: false })),
  }));
  const own = () => (store.presets[kind] ?? []).map(({ name, values }): Preset =>
    ({ id: `own:${name}`, label: () => name, values: host.complete?.(values) ?? values, own: true }));
  const all = () => [...factory.flatMap((g) => g.presets), ...own()];

  /** El puesto, y si desde entonces se ha movido algo. */
  function current(): { preset?: Preset; moved: boolean } {
    const values = host.get();
    const list = all();
    const file = opened.get(owner);
    const last = [...list, ...(file?.kind === kind ? [file] : [])].find((p) => p.id === chosen.get(owner));
    const exact = last && sameValues(last.values, values) ? last : list.find((p) => sameValues(p.values, values));
    if (exact) chosen.set(owner, exact.id);
    return { preset: exact ?? last, moved: !exact };
  }
  function put(preset: Preset): void {
    chosen.set(owner, preset.id);
    host.set(preset.values);
    refreshPresets();
  }
  function step(by: number): void {
    const list = all();
    const at = list.findIndex((p) => p.id === current().preset?.id);
    put(list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]);
  }
  function keep(presets: UserPresets): void {
    store.presets = presets;
    save();
    refreshPresets();
  }

  /** Lo que hay puesto, también lo que se haya movido. */
  function exportFile(): void {
    const { preset } = current();
    const name = preset && preset.id !== 'preset.default' ? preset.label() : host.title();
    const content = encodePreset({ kind, name, values: host.get(), sample: host.sample?.() }, store.compression);
    report(saveAs(FILE, name, content).then((file) => hint(t('file.saved', { file }))));
  }

  const previous = button('preset-step', '<svg viewBox="0 0 12 12"><path d="M7.5 2.5 4 6l3.5 3.5"/></svg>');
  const next = button('preset-step', '<svg viewBox="0 0 12 12"><path d="M4.5 2.5 8 6 4.5 9.5"/></svg>');
  tag(tag(previous, 'label', 'presets.previous'), 'title', 'presets.previous');
  tag(tag(next, 'label', 'presets.next'), 'title', 'presets.next');
  previous.onclick = () => step(-1);
  next.onclick = () => step(1);

  const name: HTMLElement = host.listed ? button('preset-name') : document.createElement('span');
  name.className = 'preset-name';
  if (host.listed) {
    name.setAttribute('aria-haspopup', 'menu');
    name.onclick = () => {
      const { left, bottom } = name.getBoundingClientRect();
      const { preset, moved } = current();
      const item = (p: Preset): MenuItem => ({ label: p.label(), checked: !moved && preset?.id === p.id, run: () => put(p) });
      const saveAs = () => openName(preset?.label() ?? '', t('file.save'), left, bottom, (as) => {
        if (!as) return;
        const save = () => {
          chosen.set(owner, `own:${as}`);
          keep(withPreset(store.presets, kind, { name: as, values: host.get() }));
        };
        if (own().some((p) => p.label() === as)) openConfirm(t('presets.replace', { name: as }), t('browser.overwrite'), left, bottom, save);
        else save();
      });
      openMenu(left, bottom, t('presets'), [[
        ...factory.map((g): MenuGroup => (g.family ? { title: g.family(), numbered: true, items: g.presets.map(item) } : { title: g.title?.(), items: g.presets.map(item) })),
        ...(own().length > 0 ? [{ title: t('presets.own'), items: own().map(item) }] : []),
        [
          { label: t('presets.save'), run: saveAs },
          ...(preset?.own ? [{
            label: t('presets.remove', { name: preset.label() }), run: () => openConfirm(t('presets.sure', { name: preset.label() }), t('remove'), left, bottom, () => keep(withoutPreset(store.presets, kind, preset.label()))),
          }] : []),
        ],
        [
          { label: t('presets.open'), run: () => pickPreset(host.open) },
          { label: t('presets.export'), run: exportFile },
        ],
      ]]);
    };
  }

  const el = document.createElement('div');
  el.className = 'presets';
  el.setAttribute('role', 'group');
  tag(el, 'label', 'presets');
  el.append(previous, name, next);
  const refresh = () => {
    const { preset, moved } = current();
    name.textContent = preset ? `${preset.label()}${moved ? ' *' : ''}` : t('presets.none');
    name.title = t(moved && preset ? 'presets.moved' : host.listed ? 'presets.tip' : 'presets');
  };
  bars.add(refresh);
  refresh();
  return { el, refresh, destroy: () => void bars.delete(refresh) };
}
