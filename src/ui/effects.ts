import {
  EFFECT_GROUPS, EFFECTS, hasMeter, hasScope, nameOfParam, paramsOf, positionOf, positionsOf, readParams, SLOTS, valueAt,
  type Effect, type EffectId, type ParamSpec, type Spec, type Unit,
} from '../core/effects.ts';
import { analyzerView } from './analyzer.ts';
import { div } from './dom.ts';
import { createMover } from './mover.ts';
import { pickAny } from './files.ts';
import { followTuning, tunerScope, tuningKnob } from './tuner.ts';
import { formatPan } from './channel-controls.ts';
import { exactNote, hertzOf, noteName, pitchOf } from '../core/note-name.ts';
import { presetsOf } from '../core/effect-presets.ts';
import { toSteps } from '../core/envelope.ts';
import { presetTarget, type PresetFile } from '../core/preset-file.ts';
import type { Mixer } from '../core/mixer.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { effectTarget } from '../core/automation.ts';
import { knob, labelled, type Control, type ValueOptions } from './drag-value.ts';
import { moving, movingLed, movingSelect, show as showTarget } from './knobs.ts';
import { onMenu } from './long-press.ts';
import { trackName } from './names.ts';
import { parametricView } from './parametric.ts';
import { followList } from './follows.ts';
import { DYNAMIC_BANDS } from '../core/dynamic-eq.ts';
import { MULTIBAND_BANDS } from '../core/multiband.ts';
import { openMenu } from './popup.ts';
import { createPresetBar, markOpened, pickPreset, presetValue, type PresetGroup } from './presets.ts';
import { findWindow, openWindow } from './window.ts';
import { isMod } from './keys.ts';
import { plugins, type PluginInfo } from '../core/plugins.ts';
import { placePlugin, pluginMenu, pluginPanel } from './plugins.ts';
import { dropSound } from './sound-drag.ts';

type Hint = (text: string) => void;

/** Las pistas del mixer, para elegir la que escucha un efecto por la cadena lateral. */
export interface TrackNames {
  describe(track: number): string;
  /** Las que tienen algo: canales, nombre o envíos. */
  used(): Set<number>;
}

const short = (n: number) => String(Number(n.toPrecision(3)));
export const FORMAT: Record<Unit, (value: number) => string> = {
  percent: (v) => `${Math.round(v * 100)} %`,
  seconds: (v) => (v < 1 ? `${v < 0.01 ? short(v * 1000) : Math.round(v * 1000)} ms` : `${short(v)} s`),
  hertz: (v) => (v < 1000 ? `${v < 10 ? short(v) : Math.round(v)} Hz` : `${short(v / 1000)} kHz`),
  // Lo que da una nota: con cuál es y lo que se aparta de ella.
  pitch: (v) => `${FORMAT.hertz(v)} · ${exactNote(pitchOf(v))}`,
  bpm: (v) => `${v} BPM`,
  decibels: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`,
  steps: (v) => t('unit.steps', { n: v }),
  grid: (v) => t('unit.steps', { n: v }),
  beats: (v) => t('unit.steps', { n: toSteps(v) }),
  // Abreviadas: van debajo de mandos que están muy juntos.
  semitones: (v) => `${v} st`,
  cents: (v) => `${v} ct`,
  octaves: (v) => `${v} oct`,
  pan: (v) => formatPan(Math.round(v * 100)),
  count: String,
  ratio: (v) => `${short(v)}:1`,
  track: (v) => (v === 0 ? t('sidechain.none') : String(v)),
  note: noteName,
};

/** Lo que es «ninguna pista» en cada parámetro de pista. */
const NONE: Partial<Record<string, Key>> = { carrier: 'carrier.none' };

function button(className: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  return b;
}

/** Encender, apagar y mezcla: lo común a todos, en la lista y en la ventana. `find` da el efecto o nada. */
function common(find: () => Effect | undefined, change: (to: { on?: boolean; mix?: number }) => void, hint: Hint, target: (param: 'on' | 'mix') => string | undefined, className = '') {
  const led = button('led');
  tag(tag(led, 'label', 'effect.on'), 'title', 'effect.on');
  const on = movingLed(led, () => !find()?.on, (off) => change({ on: !off }), () => target('on'), true);
  const mix: ValueOptions = {
    label: 'effect.mix', min: 0, max: 100, reset: 100, hint, format: (v) => `${v} %`,
    get: () => Math.round((find()?.mix ?? 1) * 100), change: (v) => change({ mix: v / 100 }), target: () => target('mix'),
  };
  const dial = knob(mix, className);
  return {
    led, dial, mix,
    refresh() {
      const effect = find();
      on.refresh();
      if (!effect) return;
      mix.reset = EFFECTS[effect.id].mix * 100;
      dial.refresh();
    },
  };
}

/** Cómo se llama un efecto: un plugin, por su nombre. */
export const effectName = ({ id, plugin }: Effect) => plugin?.name ?? t(`effect.${id}`);

// Un identificador por efecto y no por ranura: si se mueve, su ventana va con él.
const names = new WeakMap<Effect, string>();
let created = 0;

const factoryOf = (id: EffectId): PresetGroup[] => [
  { presets: [{ name: 'preset.default', values: readParams(id, {}) }] },
  ...presetsOf(id).map(({ category, presets }): PresetGroup => ({
    category: `presets.${category}`, presets: presets.map(({ name, params }) => ({ name: `preset.${name}` as const, values: readParams(id, params) })),
  })),
];

/** Pone en esa ranura un preset de archivo. Si es de otro efecto, la ranura pasa a tener ese, como nuevo. */
async function openPresetIn(mixer: Mixer, track: number, slot: number, preset: PresetFile, hint: Hint, tracks: TrackNames): Promise<void> {
  const target = presetTarget(preset.kind);
  if (target?.type !== 'effect') throw new Error(t('presets.forChannel', { name: preset.name }));
  const { effects } = mixer.tracks[track];
  if (effects[slot]?.id !== target.id) mixer.setEffect(track, slot, target.id);
  const params = readParams(target.id, preset.values);
  mixer.changeEffect(track, slot, { params });
  const effect = effects[slot]!;
  markOpened(effect, preset.kind, preset.name, params);
  openEffect(mixer, track, effect, hint, tracks);
}

/** Abre la ventana de un efecto o, si ya lo está, la trae. */
export function openEffect(mixer: Mixer, track: number, effect: Effect, hint: Hint, tracks: TrackNames): void {
  let id = names.get(effect);
  if (!id) names.set(effect, id = `effect-${++created}`);
  const opened = findWindow(id);
  if (opened) {
    opened.raise();
    return;
  }
  const slot = () => mixer.tracks[track].effects.indexOf(effect);
  let stop = () => {};
  let close = () => {};
  // El medidor escucha su ranura, y otra si el efecto cambia de sitio.
  let watched = -1;
  let unwatch = () => {};
  openWindow({
    id, over: 'mixer', keep: () => (slot() < 0 ? undefined : `effect:${track}:${slot()}`), title: () => effectName(effect), subtitle: () => trackName(track, mixer.tracks[track].name),
    presets: effect.plugin ? undefined : createPresetBar({
      kind: `effect.${effect.id}`, owner: effect, factory: factoryOf(effect.id), listed: true,
      title: () => t(`effect.${effect.id}`),
      // Se ha podido quitar mientras se elegía el archivo.
      async open(preset) { if (slot() >= 0) await openPresetIn(mixer, track, slot(), preset, hint, tracks); },
      get: () => readParams(effect.id, effect.params),
      set: (values) => mixer.changeEffect(track, slot(), { params: readParams(effect.id, values) }),
    }),
    tabs: [{
      id, label: () => effectName(effect), icon: '',
      createGui() {
        const target = (param: string) => () => (slot() < 0 ? undefined : effectTarget(track, slot(), param));
        const { led, mix, refresh } = common(() => effect, (to) => mixer.changeEffect(track, slot(), to), hint, (param) => target(param)());
        const { context } = mixer.node;
        const panel = effect.plugin && pluginPanel(() => effect.plugin, (knob) => target(String(knob))(), hint);
        const tuner = effect.id === 'tuner' ? tunerScope(effect, context.sampleRate) : undefined;
        const paramKnob = (p: ParamSpec) => paramControl(p, effect, (value) => mixer.changeEffect(track, slot(), { params: { [p.id]: value } }), hint, p.fixed ? () => undefined : target(p.id),
          { ...tracks, own: track });
        const parametric = effect.id === 'parametric' ? parametricView({
          effect, rate: context.sampleRate, hint, change: (params) => mixer.changeEffect(track, slot(), { params }),
          control: (id) => paramKnob(paramsOf(effect.id).find((p) => p.id === id)!),
        }) : undefined;
        const scope = tuner ?? parametric ?? (hasScope(effect.id) ? analyzerView(effect, context.sampleRate) : undefined);
        // El La del afinador es el del tono general de la consola: el mismo mando.
        const a4 = tuner ? withValue(tuningKnob(hint)) : undefined;
        const unfollow = a4 ? followTuning(a4.refresh) : () => {};
        close = () => {
          tuner?.close();
          panel?.destroy();
          unfollow();
        };
        const controls = [
          // Los del paramétrico, banda a banda, van en su dibujo.
          ...(parametric ? [] : paramsOf(effect.id).map(paramKnob)),
          ...(effect.id === 'convolver' ? [impulsePicker(effect, (file) => loadImpulse(mixer, track, effect, file), hint)] : []),
          // El analizador deja pasar todo: la mezcla no cambia nada.
          ...(scope || effect.id === 'controller' ? [] : [withValue(mix, 'big ring orange')]),
          ...(a4 ? [a4] : []),
          ...(effect.id === 'controller' ? [followList(mixer, track, effect)] : []),
          ...(panel ? [panel] : []),
        ];
        const meter = hasMeter(effect.id) ? reductionMeter() : undefined;
        const watch = () => {
          if ((!meter && !scope) || slot() === watched) return;
          unwatch();
          watched = slot();
          if (watched < 0) unwatch = () => {};
          else if (meter) unwatch = mixer.onMeter(track, watched, meter.show);
          else if (scope) unwatch = mixer.onScope(track, watched, scope.show);
        };
        watch();
        if (meter) controls.push(meter);
        if (scope) controls.push(scope);
        stop = mixer.onChange(() => {
          watch();
          if (slot() < 0) return findWindow(id)?.close();
          refresh();
          for (const c of controls) c.refresh();
          findWindow(id)?.refresh();
        });
        refresh();
        if (effect.id === 'dynamicEq') {
          const of = (n: number) => paramsOf(effect.id).flatMap((p, i) => (p.id.endsWith(String(n)) ? [controls[i].el] : []));
          const bands = DYNAMIC_BANDS.map((n) => {
            const box = div('box effect-band', tag(document.createElement('h3'), 'text', 'parametric.band', { n }), ...of(n));
            box.setAttribute('role', 'group');
            return tag(box, 'label', 'parametric.band', { n });
          });
          return div('effect', led, ...controls.map((c) => c.el).filter((el) => !bands.some((b) => b.contains(el))), div('effect-bands four', ...bands));
        }
        if (effect.id === 'multiband') {
          // Las de una banda acaban en su número.
          const of = (n: number) => paramsOf(effect.id).flatMap((p, i) => (p.id.endsWith(String(n)) ? [controls[i].el] : []));
          const bands = MULTIBAND_BANDS.map((n) => {
            const name = (['choice.lowBand', 'choice.midBand', 'choice.highBand'] as const)[n - 1];
            const box = div('box effect-band', tag(document.createElement('h3'), 'text', name), ...of(n));
            box.setAttribute('role', 'group');
            return tag(box, 'label', name);
          });
          return div('effect', led, ...controls.map((c) => c.el).filter((el) => !bands.some((b) => b.contains(el))), div('effect-bands', ...bands));
        }
        // El dibujo del analizador va arriba, a todo lo ancho.
        return div('effect', ...(scope ? [scope.el] : []), led, ...controls.filter((c) => c !== scope).map((c) => c.el));
      },
      destroyGui: () => {
        stop();
        close();
        unwatch();
        watched = -1;
      },
    }],
  });
}

/** Mete el archivo en la biblioteca de la canción y se lo pone a la reverb. */
async function loadImpulse(mixer: Mixer, track: number, effect: Effect, file: File): Promise<void> {
  const { id, seconds } = await mixer.addSample(file);
  const slot = mixer.tracks[track].effects.indexOf(effect);
  // Se ha podido quitar mientras se leía.
  if (slot >= 0) mixer.setImpulse(track, slot, { id, name: file.name, seconds });
}

/** El archivo de una reverb por convolución: cuál es, y elegir otro. También se puede soltar encima. */
function impulsePicker(effect: Effect, load: (file: File) => Promise<void>, hint: Hint): Control {
  const pick = button('key');
  tag(tag(pick, 'text', 'impulse.load'), 'title', 'impulse.tip');
  const name = div('effect-value impulse-name');
  const put = (file: File | undefined) => {
    if (file) load(file).catch((e: unknown) => {
      console.error(e);
      hint(t('impulse.failed', { file: file.name }));
    });
  };
  pick.onclick = () => {
    pick.blur();
    void pickAny('audio/*,.wav,.flac,.ogg,.mp3').then(put);
  };
  const el = div('control impulse', pick, name);
  el.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    put(file);
  });
  const refresh = () => { name.textContent = name.title = effect.impulse?.name ?? t('impulse.none'); };
  refresh();
  return { el, refresh };
}

/** Lo más que enseña el medidor de reducción, en dB. */
const REDUCTION = 24;
/** Lo que baja por mensaje (unos 60 por segundo): sin esto, los números cambiarían demasiado rápido para leerlos. */
const FALL = 0.4;

/** Cuánto baja la señal un efecto de dinámica: una barra que cae desde arriba, y el número. */
function reductionMeter(): Control & { show(db: number): void } {
  const fill = div('reduction-fill');
  const fall = createMover(fill, 'scaleY(0)', 'scaleY(1)');
  const bar = tag(div('reduction-bar', fill), 'label', 'effect.reduction');
  bar.setAttribute('role', 'meter');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', String(REDUCTION));
  const value = div('effect-value');
  const { el, refresh } = labelled('effect.reduction', { el: bar, refresh: () => {} });
  el.classList.add('reduction');
  el.append(value);
  let shown = -1;
  const show = (db: number) => {
    const next = Math.max(0, db, shown - FALL);
    if (next === shown) return;
    shown = next;
    fall.to(Math.min(1, shown / REDUCTION));
    bar.setAttribute('aria-valuenow', shown.toFixed(1));
    value.textContent = `${shown >= 0.05 ? '-' : ''}${shown.toFixed(1)} dB`;
  };
  show(0);
  return { el, refresh, show };
}

/** Mando grande con su valor siempre a la vista. */
function withValue(options: ValueOptions, className = 'big ring blue'): Control {
  const o = moving(options);
  const value = div('effect-value');
  const dial = knob(o, className);
  const { el, refresh } = labelled(o.label, dial);
  el.append(value);
  const show = () => {
    refresh();
    showTarget(dial.el, o, show);
    value.textContent = o.format(o.get());
  };
  show();
  return { el, refresh: show };
}

function paramControl(p: ParamSpec, effect: Effect, change: (value: number) => void, hint: Hint, target: () => string | undefined,
  tracks: TrackNames & { own: number }): Control {
  const now = () => effect.params[p.id] ?? p.reset;
  const label = `param.${nameOfParam(p.id)}` as const;
  if (p.unit === 'track') {
    // Ninguna, o una de las que tienen algo; la elegida, aunque ya no tenga nada.
    const choices = () => [
      { value: 0, label: NONE[p.id] ?? 'sidechain.none' },
      ...[...new Set([...tracks.used(), now()])].filter((i) => i > 0 && i !== tracks.own).sort((a, b) => a - b)
        .map((i) => ({ value: i, label: label, name: tracks.describe(i) })),
    ];
    return labelled(label, movingSelect(label, choices, now, change, target, p.max));
  }
  if (p.choices) {
    return labelled(label, movingSelect(label, p.choices.map((c, value) => ({
      value, label: `${p.id === 'scale' ? 'scale' : 'choice'}.${c}` as Key,
      // Las notas se llaman igual en todos los idiomas.
      ...(p.id === 'key' && { name: c }),
    })), now, change, target));
  }
  return specKnob(p, label, now, change, hint, undefined, target, () => presetValue(effect, p.id));
}

/** Mando de un parámetro descrito por su recorrido y su unidad. */
export function specKnob(p: Omit<Spec, 'id'>, label: Key, get: () => number, change: (value: number) => void, hint: Hint, className?: string, target?: () => string | undefined,
  preset?: () => number | undefined): Control {
  const last = positionsOf(p);
  // Un preset puede tener un valor entre dos posiciones, y una nota también: al llegar a la suya, es el justo.
  const at = (v: number) => {
    const value = valueAt(p, v);
    const near = [preset?.(), p.unit === 'pitch' ? hertzOf(Math.round(pitchOf(value))) : undefined];
    return near.find((x) => x !== undefined && positionOf(p, x) === v) ?? value;
  };
  return withValue({
    label, min: 0, max: last, reset: positionOf(p, p.reset), step: Math.max(1, Math.round(last / 200)), hint,
    get: () => positionOf(p, get()), change: (v) => change(at(v)), format: (v) => FORMAT[p.unit!](at(v)), target,
    preset() {
      const value = preset?.();
      return value === undefined ? undefined : positionOf(p, value);
    },
  }, className);
}

export interface EffectList extends Control {
  show(track: number): void;
}

/** Los efectos de una pista, en el orden en que se aplican. */
export function createEffectList(mixer: Mixer, hint: Hint, tracks: TrackNames): EffectList {
  let track = 0;
  /** El último clic lo dio el final de un arrastre. */
  let dragged = false;
  /** Arrastrar desde `el` lleva el efecto a la ranura que haya bajo el puntero. */
  const sortable = (el: HTMLElement, slot: number, accepts: (e: PointerEvent) => boolean) => {
    let at = -1;
    let startY = 0;
    const mark = (on: boolean) => rows.forEach((r, i) => r.el.classList.toggle('moving', on && i === at));
    el.addEventListener('pointerdown', (e) => {
      dragged = false;
      if (e.button !== 0 || !accepts(e) || !mixer.tracks[track].effects[slot]) return;
      at = slot;
      startY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (at < 0 || (!dragged && Math.abs(e.clientY - startY) < 5)) return;
      dragged = true;
      const to = rows.findIndex((r) => {
        const box = r.el.getBoundingClientRect();
        return e.clientY >= box.top && e.clientY < box.bottom;
      });
      if (to >= 0 && to !== at) {
        mixer.moveEffect(track, at, to);
        at = to;
      }
      mark(true);
    });
    const end = () => {
      at = -1;
      mark(false);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const rows = Array.from({ length: SLOTS }, (_, slot) => {
    const find = () => mixer.tracks[track].effects[slot];
    const { led, dial, refresh: refreshCommon } = common(find, (to) => mixer.changeEffect(track, slot, to), hint,
      (param) => (find() ? effectTarget(track, slot, param) : undefined));
    const name = button('slot-name');
    const grip = button('slot-grip');
    tag(tag(grip, 'label', 'effect.move'), 'title', 'effect.move');
    grip.innerHTML = '<svg viewBox="0 0 8 12"><path d="M2 2h0M6 2h0M2 6h0M6 6h0M2 10h0M6 10h0"/></svg>';
    const remove = button('slot-remove');
    tag(tag(remove, 'label', 'remove'), 'title', 'remove');
    remove.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
    const clear = () => { if (find()) mixer.setEffect(track, slot, undefined); };
    remove.onclick = clear;
    sortable(grip, slot, () => true);
    // Con el dedo, sobre el nombre se desplaza la lista.
    sortable(name, slot, (e) => e.pointerType === 'mouse');
    grip.onkeydown = (e) => {
      const to = slot + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0);
      if (to === slot || isMod(e)) return;
      e.preventDefault();
      if (to < 0 || to >= SLOTS) return;
      mixer.moveEffect(track, slot, to);
      // La fila de destino puede no verse hasta que se repinte.
      for (const row of rows) row.refresh();
      rows[to].grip.focus();
    };
    name.onkeydown = (e) => { if (e.key === 'Delete') clear(); };
    const put = (id: EffectId, plugin?: PluginInfo) => {
      mixer.setEffect(track, slot, id, plugin && placePlugin(plugin));
      openEffect(mixer, track, find()!, hint, tracks);
    };
    const menu = (x: number, y: number) => {
      const effect = find();
      const own = pluginMenu(false, (plugin) => put('plugin', plugin), effect?.plugin);
      openMenu(x, y, t('effects'), [[
        ...(Object.keys(EFFECT_GROUPS) as (keyof typeof EFFECT_GROUPS)[]).map((group) => ({ title: t(`effects.${group}`), items: EFFECT_GROUPS[group].map((id) => (
          { label: t(`effect.${id}`), checked: effect?.id === id, run: () => { if (effect?.id !== id) put(id); } })) })),
      ], ...(own.length > 0 ? [own] : []), [
        [{ label: t('presets.open'), run: () => { const to = track; pickPreset((preset) => openPresetIn(mixer, to, slot, preset, hint, tracks)); } }],
        ...(effect ? [[
          { label: t('effect.up'), disabled: slot === 0, run: () => mixer.moveEffect(track, slot, slot - 1) },
          { label: t('effect.down'), disabled: slot === SLOTS - 1, run: () => mixer.moveEffect(track, slot, slot + 1) },
        ], [{ label: t('remove'), run: clear }]] : []),
      ]]);
    };
    onMenu(name, menu);
    name.onclick = () => {
      if (dragged) {
        dragged = false;
        return;
      }
      const effect = find();
      if (effect) {
        // La que se quiere ver de un plugin es la suya.
        if (effect.plugin) plugins.show(effect.plugin.key);
        return openEffect(mixer, track, effect, hint, tracks);
      }
      const { left, bottom } = name.getBoundingClientRect();
      menu(left, bottom);
    };
    const el = div('slot', grip, led, name, dial.el, remove);
    el.setAttribute('role', 'group');
    dropSound(el, ({ plugin, name }) => {
      if (plugin && !plugin.instrument) put('plugin', plugin);
      else if (plugin) hint(t('presets.forChannel', { name }));
    }, undefined, (sound) => sound.plugin !== undefined);
    return {
      el, grip,
      refresh(): void {
        const effect = find();
        el.classList.toggle('empty', !effect);
        el.classList.toggle('off', effect?.on === false);
        el.setAttribute('aria-label', `${t('effects')} ${slot + 1}`);
        name.textContent = effect ? effectName(effect) : String(slot + 1);
        name.title = effect ? t('effect.tip', { name: name.textContent }) : t('effect.add');
        name.setAttribute('aria-label', name.title);
        refreshCommon();
      },
    };
  });
  const list = div('slots-list', ...rows.map((r) => r.el));
  const refresh = () => { for (const row of rows) row.refresh(); };
  return {
    el: list, refresh,
    show(next) {
      track = next;
      refresh();
    },
  };
}
