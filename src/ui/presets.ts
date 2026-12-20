import { sameValues, withoutPreset, withPreset, type UserPresets, type Values } from '../core/presets.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { openName } from './forms.ts';
import { openMenu, type MenuItem } from './popup.ts';

export interface PresetGroup {
  category?: Key;
  presets: readonly { name: Key; values: Values }[];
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
}

export interface PresetBar extends Control { destroy(): void }

interface Preset { id: string; label(): string; values: Values; own: boolean }

let store: { presets: UserPresets } = { presets: {} };
let save = () => {};
const bars = new Set<() => void>();
/** El último que se eligió para cada cosa, aunque después se hayan movido sus mandos. */
const chosen = new WeakMap<object, string>();

/** Dice dónde están los del usuario. Se lee cada vez, así que se pueden cambiar todos de golpe. */
export function usePresets(where: { presets: UserPresets }, changed: () => void): void {
  store = where;
  save = changed;
}

/** Vuelve a pintar las barras abiertas, si los del usuario han podido cambiar. */
export function refreshPresets(): void { for (const refresh of bars) refresh(); }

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
  const factory = host.factory.map(({ category, presets }) => ({
    category, presets: presets.map(({ name, values }): Preset => ({ id: name, label: () => t(name), values, own: false })),
  }));
  const own = () => (store.presets[kind] ?? []).map(({ name, values }): Preset => ({ id: `own:${name}`, label: () => name, values, own: true }));
  const all = () => [...factory.flatMap((g) => g.presets), ...own()];

  /** El puesto, y si desde entonces se ha movido algo. */
  function current(): { preset?: Preset; moved: boolean } {
    const values = host.get();
    const list = all();
    const last = list.find((p) => p.id === chosen.get(owner));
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
        chosen.set(owner, `own:${as}`);
        keep(withPreset(store.presets, kind, { name: as, values: host.get() }));
      });
      openMenu(left, bottom, t('presets'), [[
        ...factory.map((g) => ({ title: g.category && t(g.category), items: g.presets.map(item) })),
        ...(own().length > 0 ? [{ title: t('presets.own'), items: own().map(item) }] : []),
        [
          { label: t('presets.save'), run: saveAs },
          ...(preset?.own ? [{
            label: t('presets.remove', { name: preset.label() }), run: () => keep(withoutPreset(store.presets, kind, preset.label())),
          }] : []),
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
