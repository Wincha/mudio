import { channelTarget, effectTarget } from '../core/automation.ts';
import type { Channel } from '../core/channel.ts';
import type { Environment } from '../core/environment.ts';
import { matcher } from '../core/folders.ts';
import type { Knobs } from '../core/knobs.ts';
import type { Mixer } from '../core/mixer.ts';
import { copyPlugin, groupPlugins, newPlugin, plugins, type PluginInfo, type PluginKnob, type PluginState } from '../core/plugins.ts';
import { shell } from '../core/shell.ts';
import { t, tag } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { knob, type Control, type ValueOptions } from './drag-value.ts';
import { runJob } from './jobs.ts';
import { moving, show as showTarget } from './knobs.ts';
import type { MenuGroup } from './popup.ts';
import type { WindowTab } from './window.ts';

type Hint = (text: string) => void;

/** Los que se acaban de poner a mano: en cuanto puedan, enseñan su ventana. */
const fresh = new Set<string>();
/** Uno nuevo, que se abrirá solo. */
export function placePlugin(info: PluginInfo): PluginState {
  const plugin = newPlugin(info);
  fresh.add(plugin.key);
  return plugin;
}

/** Enseña la configuración, por donde se buscan. */
let find = () => {};

/** Los que suenan o los que son efectos, por clases, para un menú. Donde no puede haberlos, nada. */
export function pluginMenu(instrument: boolean, run: (plugin: PluginInfo) => void, current?: PluginState): MenuGroup[] {
  if (!plugins.available) return [];
  const groups = groupPlugins(plugins.list, instrument).map(({ category, plugins: all }): MenuGroup => ({
    title: `${t('plugins')} · ${t(`plugins.${category}`)}`, items: all.map((p) => ({ label: p.name, ...(!instrument && { checked: current?.id === p.id }), run: () => run(p) })),
  }));
  return groups.length > 0 ? groups : [{ title: t('plugins'), items: [{ label: t('plugins.find'), run: find }] }];
}

/** Lo que pasa con uno, si no está sonando. */
export function pluginTrouble({ key, name }: PluginState): string | undefined {
  const status = plugins.status(key);
  return status === 'ready' ? undefined : t(`plugin.${status}`, { name, why: plugins.why(key) });
}

export interface PluginsHost {
  mixer: Mixer;
  knobs: Knobs;
  channels(): { id: number; channel: Channel }[];
  /** Algo ha cambiado en la canción. */
  touch(): void;
  /** Enseña la configuración. */
  settings(): void;
  hint: Hint;
  sampleRate: number;
}

/** Une los plugins con la canción. Devuelve cómo avisar de que han podido cambiar los que hay puestos. */
export function connectPlugins({ mixer, knobs, channels, touch, settings, hint, sampleRate }: PluginsHost): () => void {
  find = settings;
  plugins.rate = sampleRate;
  /** Dónde está cada uno: cómo cambiarlo y cómo se llaman sus mandos. */
  interface Place { plugin: PluginState; set(plugin: PluginState): void; target(knob: number): string }
  function* places(): Generator<Place> {
    for (const { id, channel } of channels()) {
      if (channel.synth?.plugin) yield { plugin: channel.synth.plugin, set: (p) => channel.setPlugin(p), target: (knob) => channelTarget(id, `synth.${knob}`) };
    }
    for (const [track, { effects }] of mixer.tracks.entries()) {
      for (const [slot, effect] of effects.entries()) {
        if (effect?.plugin) yield { plugin: effect.plugin, set: (plugin) => mixer.changeEffect(track, slot, { plugin }), target: (knob) => effectTarget(track, slot, String(knob)) };
      }
    }
  }
  const placeOf = (key: string) => [...places()].find((p) => p.plugin.key === key);

  let waiting = false;
  function sync(): void {
    waiting = false;
    const found = new Map<string, PluginState>();
    for (const { plugin, set } of [...places()]) {
      // Un canal clonado o una pista copiada: suena igual, pero es otro.
      const own = found.has(plugin.key) ? copyPlugin(plugin) : plugin;
      found.set(own.key, own);
      if (own !== plugin) set(own);
    }
    plugins.sync([...found.values()]);
  }
  plugins.onState = (key, state) => {
    const place = placeOf(key);
    if (!place) return;
    place.set({ ...place.plugin, state });
    touch();
  };
  plugins.onReady = (key) => {
    const place = placeOf(key);
    // Lo mismo otra vez: ahora hay alguien con ese número.
    place?.set(place.plugin);
    if (fresh.delete(key)) plugins.show(key);
  };
  plugins.onKnob = (key, id, value) => {
    const target = plugins.knob(key, id)?.moves ? placeOf(key)?.target(id) : undefined;
    if (!target) return;
    if (value === undefined) knobs.release(target);
    // En su ventana ya está movido.
    else knobs.move(target, value, () => {});
  };
  const told = new Set<string>();
  plugins.onChange(() => {
    for (const { plugin } of places()) {
      const status = plugins.status(plugin.key);
      if (status !== 'failed' && status !== 'gone') told.delete(plugin.key);
      else if (!told.has(plugin.key)) {
        told.add(plugin.key);
        hint(pluginTrouble(plugin)!);
      }
    }
  });
  return () => {
    if (waiting) return;
    waiting = true;
    // Al abrir una canción cambian muchos a la vez.
    queueMicrotask(sync);
  };
}

/** Los mandos que se enseñan de una vez: los hay con miles. */
const MOST = 24;
const RANGE = 1000;

/** Lo de un plugin en la ventana de su canal o de su ranura: abrir la suya, y sus mandos para grabarlos o enlazarlos. */
export function pluginPanel(find: () => PluginState | undefined, target: (knob: number) => string | undefined, hint: Hint): Control & { destroy(): void } {
  const first = find()!;
  const { key } = first;
  const about = div('plugin-about');
  about.textContent = [first.name, first.vendor].filter(Boolean).join(' · ');
  const open = keyButton('plugin.window', () => plugins.show(key));
  const trouble = div('plugin-trouble');
  trouble.setAttribute('role', 'status');
  const retry = keyButton('plugin.retry', () => plugins.retry(key));
  const query = document.createElement('input');
  query.type = 'search';
  query.className = 'plugin-query';
  tag(query, 'label', 'plugin.search');
  const grid = div('plugin-knobs');
  const more = div('dim');
  /** Los últimos que se han movido, primero: así lo que se toca en su ventana queda a mano aquí. */
  let recent: number[] = [];
  let shown = '';
  let controls: { id: number; control: Control }[] = [];

  function knobOf({ id, name, steps, default: reset }: PluginKnob): Control {
    const max = steps > 0 ? steps : RANGE;
    const value = div('effect-value');
    const o = moving<ValueOptions>({
      label: 'effect.plugin', name: () => name, min: 0, max, reset: Math.round(reset * max), step: steps > 0 ? 1 : max / 200, hint,
      get: () => Math.round((plugins.valueOf(key, id) ?? 0) * max), change: (v) => plugins.set(key, id, v / max),
      format: (v) => `${Math.round((v / max) * 1000) / 10} %`, target: () => target(id),
    });
    const dial = knob(o, 'ring blue');
    const label = div('plugin-name');
    label.textContent = label.title = name;
    let written = NaN;
    const refresh = () => {
      dial.refresh();
      showTarget(dial.el, o, refresh);
      const now = o.get();
      if (now === written) return;
      written = now;
      // Lo que significa lo sabe él, y tarda un poco en decirlo.
      void plugins.text(key, id, now / max).then((text) => { if (now === written) value.textContent = text || o.format(now); }, () => {});
    };
    refresh();
    return { el: div('control', dial.el, label, value), refresh };
  }
  function list(): void {
    const fits = matcher(query.value.trim());
    const all = plugins.knobs(key).filter((k) => k.moves && fits(k.name));
    const at = (k: PluginKnob) => { const i = recent.indexOf(k.id); return i < 0 ? recent.length : i; };
    const some = all.toSorted((a, b) => at(a) - at(b)).slice(0, MOST);
    const now = some.map((k) => k.id).join();
    more.textContent = all.length > some.length ? t('plugin.more', { n: all.length - some.length }) : '';
    if (now !== shown) {
      shown = now;
      controls = some.map((k) => ({ id: k.id, control: knobOf(k) }));
      grid.replaceChildren(...controls.map(({ control }) => control.el));
    } else {
      for (const { control } of controls) control.refresh();
    }
  }
  function refresh(): void {
    const plugin = find();
    if (!plugin) return;
    const text = pluginTrouble(plugin);
    const status = plugins.status(key);
    trouble.textContent = text ?? '';
    trouble.hidden = !text;
    // Con el sitio de sus mandos ya guardado: la ventana se coloca al abrirse, y después no debe crecer.
    grid.classList.toggle('opening', status === 'opening');
    retry.hidden = status !== 'failed' && status !== 'gone';
    open.disabled = !plugins.hasWindow(key);
    query.placeholder = t('plugin.search');
    query.hidden = plugins.knobs(key).length <= MOST;
    list();
  }
  query.oninput = list;
  const stop = [plugins.onChange(refresh), plugins.onMoved((moved, id) => {
    if (moved !== key) return;
    // Los que ya se ven no cambian de sitio.
    if (!controls.some((c) => c.id === id)) {
      recent = [id, ...recent.filter((x) => x !== id)].slice(0, MOST);
      if (!query.value) list();
    } else {
      controls.find((c) => c.id === id)!.control.refresh();
    }
  })];
  refresh();
  return { el: div('plugin', div('line', about, open, retry), trouble, query, grid, more), refresh, destroy: () => stop.forEach((s) => s()) };
}

/** La pestaña de un canal que toca un plugin. */
export function createPluginTab(channel: Channel, hint: Hint, put: (c: Control) => HTMLElement): WindowTab {
  let panel: ReturnType<typeof pluginPanel> | undefined;
  return {
    id: 'plugin', label: () => channel.synth?.plugin?.name ?? t('synth.plugin'),
    icon: '<svg viewBox="0 0 24 24"><path d="M8 3v5M16 3v5M5 8h14v4a7 7 0 0 1-14 0zM12 19v3"/></svg>',
    createGui() {
      panel = pluginPanel(() => channel.synth?.plugin, (knob) => channel.target(`synth.${knob}`), hint);
      return div('plugin-page', put(panel));
    },
    destroyGui: () => panel?.destroy(),
  };
}

/** Los plugins en la configuración: dónde se buscan, buscarlos y los que no se han podido abrir. */
export function createPluginSettings(env: Environment, changed: () => void, report: (work: Promise<unknown>) => void): Control & { destroy(): void } {
  const folders = document.createElement('ul');
  folders.className = 'folder-list';
  const count = div('dim');
  const failed = document.createElement('ul');
  failed.className = 'folder-list';
  const trouble = div('', tag(div('dim'), 'text', 'plugins.failed'), failed);
  const scan = (all = false) => report(runJob(t('plugins.scanning'), (signal, progress) => plugins.scan(env.pluginFolders, progress, signal, all)));
  const add = keyButton('folders.add', () => report(shell!.invoke<string | null>('plugin_pick_folder').then((path) => {
    if (!path || env.pluginFolders.includes(path)) return;
    env.pluginFolders = [...env.pluginFolders, path];
    changed();
    scan();
  })));
  const row = (name: string, ...more: Node[]) => {
    const text = div('folder-name');
    text.textContent = text.title = name;
    return line(text, ...more);
  };
  const line = (...parts: Node[]) => {
    const li = document.createElement('li');
    li.append(...parts);
    return li;
  };
  const box = document.createElement('section');
  box.className = 'box plugins';
  box.append(tag(document.createElement('h3'), 'text', 'plugins'), tag(div('dim'), 'text', 'plugins.tip'), folders,
    div('line', add, keyButton('plugins.scan', () => scan()), keyButton('plugins.again', () => scan(true))), count, trouble);
  box.hidden = !plugins.available;
  function refresh(): void {
    folders.replaceChildren(line(tag(tag(div('folder-name'), 'text', 'plugins.usual'), 'title', 'plugins.usual')), ...env.pluginFolders.map((path) => {
      const forget = document.createElement('button');
      forget.type = 'button';
      forget.className = 'window-button';
      forget.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
      tag(tag(forget, 'label', 'folders.forget', { name: path }), 'title', 'remove');
      forget.onclick = () => {
        env.pluginFolders = env.pluginFolders.filter((x) => x !== path);
        changed();
        report(plugins.load(env.pluginFolders));
      };
      return row(path, forget);
    }));
    const instruments = plugins.list.filter((p) => p.instrument).length;
    const said = () => document.createElement('span');
    count.replaceChildren(
      plugins.list.length > 0 ? tag(said(), 'text', 'plugins.count', { instruments, effects: plugins.list.length - instruments }) : tag(said(), 'text', 'plugins.none'),
      ...(plugins.unknown > 0 ? [' ', tag(said(), 'text', 'plugins.unknown', { n: plugins.unknown })] : []),
    );
    trouble.hidden = plugins.failed.length === 0;
    failed.replaceChildren(...plugins.failed.map(({ path, why }) => row(`${path.split(/[\\/]/).at(-1)}: ${why}`)));
  }
  return { el: box, refresh, destroy: plugins.onChange(refresh) };
}
