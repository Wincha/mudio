import {
  EFFECT_IDS, EFFECTS, paramsOf, positionOf, positionsOf, SLOTS, valueAt,
  type Effect, type EffectId, type ParamSpec, type Unit,
} from '../core/effects.ts';
import type { Mixer } from '../core/mixer.ts';
import { t, tag } from '../i18n/index.ts';
import { knob, labelled, type Control, type ValueOptions } from './drag-value.ts';
import { onMenu } from './long-press.ts';
import { trackName } from './names.ts';
import { openMenu } from './popup.ts';
import { createSelect } from './select.ts';
import { findWindow, openWindow } from './window.ts';

type Hint = (text: string) => void;

const short = (n: number) => String(Number(n.toPrecision(3)));
const FORMAT: Record<Unit, (value: number) => string> = {
  percent: (v) => `${Math.round(v * 100)} %`,
  seconds: (v) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${short(v)} s`),
  hertz: (v) => (v < 1000 ? `${Math.round(v)} Hz` : `${short(v / 1000)} kHz`),
  decibels: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`,
  steps: (v) => t('unit.steps', { n: v }),
};

function button(className: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  return b;
}

function div(className: string, ...children: Node[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...children);
  return el;
}

/** Encender, apagar y mezcla: lo común a todos, en la lista y en la ventana. `find` da el efecto o nada. */
function common(find: () => Effect | undefined, change: (to: { on?: boolean; mix?: number }) => void, hint: Hint, className = '') {
  const led = button('led');
  tag(tag(led, 'label', 'effect.on'), 'title', 'effect.on');
  led.onclick = () => change({ on: !find()?.on });
  const mix: ValueOptions = {
    label: 'effect.mix', min: 0, max: 100, reset: 100, hint, format: (v) => `${v} %`,
    get: () => Math.round((find()?.mix ?? 1) * 100), change: (v) => change({ mix: v / 100 }),
  };
  const dial = knob(mix, className);
  return {
    led, dial, mix,
    refresh() {
      const effect = find();
      led.setAttribute('aria-pressed', String(effect?.on ?? false));
      if (!effect) return;
      mix.reset = EFFECTS[effect.id].mix * 100;
      dial.refresh();
    },
  };
}

// Un identificador por efecto y no por ranura: si se mueve, su ventana va con él.
const names = new WeakMap<Effect, string>();
let created = 0;

/** Abre la ventana de un efecto o, si ya lo está, la trae. */
export function openEffect(mixer: Mixer, track: number, effect: Effect, hint: Hint): void {
  let id = names.get(effect);
  if (!id) names.set(effect, id = `effect-${++created}`);
  const opened = findWindow(id);
  if (opened) {
    opened.raise();
    return;
  }
  const slot = () => mixer.tracks[track].effects.indexOf(effect);
  let stop = () => {};
  openWindow({
    id, over: 'mixer', title: () => t(`effect.${effect.id}`), subtitle: () => trackName(track, mixer.tracks[track].name),
    tabs: [{
      id, label: () => t(`effect.${effect.id}`), icon: '',
      createGui() {
        const { led, mix, refresh } = common(() => effect, (to) => mixer.changeEffect(track, slot(), to), hint);
        const controls = [
          ...paramsOf(effect.id).map((p) => paramControl(p, effect, (value) => mixer.changeEffect(track, slot(), { params: { [p.id]: value } }), hint)),
          withValue(mix, 'big ring orange'),
        ];
        stop = mixer.onChange(() => {
          if (slot() < 0) return findWindow(id)?.close();
          refresh();
          for (const c of controls) c.refresh();
          findWindow(id)?.refresh();
        });
        refresh();
        return div('effect', led, ...controls.map((c) => c.el));
      },
      destroyGui: () => stop(),
    }],
  });
}

/** Mando grande con su valor siempre a la vista. */
function withValue(o: ValueOptions, className = 'big ring blue'): Control {
  const value = div('effect-value');
  const { el, refresh } = labelled(o.label, knob(o, className));
  el.append(value);
  const show = () => {
    refresh();
    value.textContent = o.format(o.get());
  };
  show();
  return { el, refresh: show };
}

function paramControl(p: ParamSpec, effect: Effect, change: (value: number) => void, hint: Hint): Control {
  const now = () => effect.params[p.id] ?? p.reset;
  const label = `param.${p.id}` as const;
  if (p.choices) {
    return labelled(label, createSelect(label, p.choices.map((c, value) => ({ value, label: `choice.${c}` as const })), now, change));
  }
  const last = positionsOf(p);
  return withValue({
    label, min: 0, max: last, reset: positionOf(p, p.reset), step: Math.max(1, Math.round(last / 200)), hint,
    get: () => positionOf(p, now()), change: (v) => change(valueAt(p, v)), format: (v) => FORMAT[p.unit!](valueAt(p, v)),
  });
}

export interface EffectList extends Control {
  show(track: number): void;
}

/** Los efectos de una pista, en el orden en que se aplican. */
export function createEffectList(mixer: Mixer, hint: Hint): EffectList {
  let track = 0;
  const title = div('slots-title');
  const rows = Array.from({ length: SLOTS }, (_, slot) => {
    const find = () => mixer.tracks[track].effects[slot];
    const { led, dial, refresh: refreshCommon } = common(find, (to) => mixer.changeEffect(track, slot, to), hint);
    const name = button('slot-name');
    const put = (id: EffectId) => {
      mixer.setEffect(track, slot, id);
      openEffect(mixer, track, find()!, hint);
    };
    const menu = (x: number, y: number) => {
      const effect = find();
      openMenu(x, y, t('effects'), [[
        EFFECT_IDS.map((id) => ({ label: t(`effect.${id}`), checked: effect?.id === id, run: () => { if (effect?.id !== id) put(id); } })),
        ...(effect ? [[
          { label: t('effect.up'), disabled: slot === 0, run: () => mixer.swapEffects(track, slot, slot - 1) },
          { label: t('effect.down'), disabled: slot === SLOTS - 1, run: () => mixer.swapEffects(track, slot, slot + 1) },
        ], [{ label: t('remove'), run: () => mixer.setEffect(track, slot, undefined) }]] : []),
      ]]);
    };
    onMenu(name, menu);
    name.onclick = () => {
      const effect = find();
      if (effect) return openEffect(mixer, track, effect, hint);
      const { left, bottom } = name.getBoundingClientRect();
      menu(left, bottom);
    };
    const el = div('slot', led, name, dial.el);
    el.setAttribute('role', 'group');
    return {
      el,
      refresh() {
        const effect = find();
        el.classList.toggle('empty', !effect);
        el.classList.toggle('off', effect?.on === false);
        el.setAttribute('aria-label', `${t('effects')} ${slot + 1}`);
        name.textContent = effect ? t(`effect.${effect.id}`) : String(slot + 1);
        name.title = effect ? t('effect.tip', { name: name.textContent }) : t('effect.add');
        name.setAttribute('aria-label', name.title);
        refreshCommon();
      },
    };
  });
  const list = div('slots-list', ...rows.map((r) => r.el));
  const refresh = () => {
    title.textContent = `${t('effects')}: ${trackName(track, mixer.tracks[track].name)}`;
    for (const row of rows) row.refresh();
  };
  return {
    el: div('slots', title, list), refresh,
    show(next) {
      track = next;
      refresh();
    },
  };
}
