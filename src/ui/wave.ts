import type { Channel } from '../core/channel.ts';
import { LFOS, MACROS, MOD_SOURCES, OSCILLATORS, ROWS, TARGETS } from '../core/wave.ts';
import { SYNTHS, tablesOf } from '../core/synth.ts';
import { FRAME } from '../core/wave-tables.ts';
import { t, tag, type Args, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { specKnob } from './effects.ts';
import { createLfoEditor } from './lfo-editor.ts';
import { createModulation, sourceName } from './modulation.ts';
import { openMenu } from './popup.ts';
import { createTableEditor } from './table-editor.ts';
import { createSelect } from './select.ts';
import type { WindowTab } from './window.ts';

/** Lo que pone la ventana del sintetizador, común a todos los instrumentos. */
export interface SynthParts {
  channel: Channel;
  hint(text: string): void;
  /** El mando o la lista de un parámetro. */
  control(id: string, small?: boolean): Control;
  nameOf(id: string): Key;
  /** Apunta un control para que se ponga al día con los demás, y devuelve lo que se ve. */
  use(control: Control): HTMLElement;
  /** Una pestaña, con el teclado debajo. */
  page(...rows: Node[]): HTMLElement;
}

const ICONS = {
  oscillators: '<svg viewBox="0 0 24 24"><path d="M2 12c2-8 5-8 7 0s5 8 7 0M16 12l3-6v12l3-6"/></svg>',
  filters: '<svg viewBox="0 0 24 24"><path d="M2 8h8c4 0 4 12 8 12h4"/><path d="M2 20l5-5"/><circle cx="11" cy="8" r="2"/></svg>',
  lfos: '<svg viewBox="0 0 24 24"><path d="M2 18L8 6l5 10 4-7 5 5"/><circle cx="8" cy="6" r="1.6"/><circle cx="13" cy="16" r="1.6"/></svg>',
  tables: '<svg viewBox="0 0 24 24"><path d="M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4"/></svg>',
  matrix: '<svg viewBox="0 0 24 24"><path d="M3 6h7M14 6h7M3 12h7M14 12h7M3 18h7M14 18h7"/><path d="M10 6l4 6M10 12l4 6M10 18l4-12"/></svg>',
};

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}

/** Las ondas de una tabla, una detrás de otra, con la que suena resaltada. */
function createTableView(channel: Channel, n: number): Control {
  const canvas = document.createElement('canvas');
  canvas.className = 'wave-view';
  canvas.setAttribute('aria-hidden', 'true');
  let drawn = '';
  const refresh = () => {
    const { synth } = channel;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (synth?.id !== 'wave' || w === 0) return;
    const table = tablesOf(synth)[n - 1];
    const style = getComputedStyle(canvas);
    const key = [synth.params[`table${n}`], synth.params[`own${n}`], synth.params[`position${n}`], w, h, style.color, style.accentColor].join();
    if (key === drawn) return;
    drawn = key;
    const scale = devicePixelRatio;
    canvas.width = w * scale;
    canvas.height = h * scale;
    const g = canvas.getContext('2d')!;
    g.scale(scale, scale);
    g.lineJoin = 'round';
    const count = table.length / FRAME;
    const last = Math.max(1, count - 1);
    // Cada onda, un poco más arriba y a la derecha que la de delante.
    const [shiftX, shiftY, size] = [w * 0.22, h * 0.45, h * 0.2];
    const wave = (position: number) => {
      const i = Math.min(Math.floor(position * last), count - 1);
      const t = position * last - i;
      const next = Math.min(i + 1, count - 1);
      g.beginPath();
      for (let x = 0; x <= 96; x++) {
        const at = Math.round((x / 96) * (FRAME - 1));
        const y = table[i * FRAME + at] * (1 - t) + table[next * FRAME + at] * t;
        g.lineTo(4 + position * shiftX + (x / 96) * (w - 8 - shiftX), h - size - 6 - position * shiftY - y * size * 0.75);
      }
      g.stroke();
    };
    g.strokeStyle = style.color;
    g.globalAlpha = 0.35;
    const shown = Math.min(count, 16);
    for (let i = shown - 1; i >= 0; i--) wave(i / Math.max(1, shown - 1));
    g.globalAlpha = 1;
    g.lineWidth = 2;
    g.strokeStyle = style.accentColor;
    wave(synth.params[`position${n}`]);
  };
  new ResizeObserver(refresh).observe(canvas);
  return { el: canvas, refresh };
}

/** Las pestañas del sintetizador de tablas de ondas. */
export function createWaveTabs({ channel, hint, control, nameOf, use, page }: SynthParts): WindowTab[] {
  /** El oscilador que enseña el editor de tablas. */
  const shown = { osc: 1 };
  /** La tabla de un oscilador, que se pulsa para editarla. */
  function tableView(n: number): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wave-open';
    tag(tag(b, 'label', 'synth.editTable'), 'title', 'synth.editTable');
    b.innerHTML = ICONS.tables;
    b.prepend(use(createTableView(channel, n)));
    b.onclick = () => {
      shown.osc = n;
      b.closest('.window')?.querySelector<HTMLElement>('.window-tab[data-tab=tables]')?.click();
      channel.setSynth({});
    };
    return b;
  }
  const modulation = createModulation(channel, hint);
  const params = () => channel.synth?.params ?? {};
  const get = (id: string) => params()[id] ?? 0;
  const set = (id: string, value: number) => channel.setSynth({ [id]: value });
  const knob = (id: string) => use(modulation.attach(id, control(id, true)));

  const box = (title: Key, args: Args | undefined, ...content: Node[]) => {
    const heading = tag(document.createElement('h3'), 'text', title, args);
    const el = div('box synth-group', heading, ...content);
    el.setAttribute('role', 'group');
    return tag(el, 'label', title, args);
  };
  const knobs = (...ids: string[]) => div('synth-controls', ...ids.map(knob));
  const group = (title: Key, ids: string[], args?: Args) => box(title, args, knobs(...ids));
  const sheet = (...rows: Node[]) => {
    const bar = modulation.bar();
    use({ el: bar, refresh: modulation.refresh });
    const el = page(bar, ...rows);
    el.classList.add('wave-page');
    return el;
  };

  const oscillator = (n: number) => box('synth.oscillator', { n },
    div('wave-head', tableView(n), div('wave-lists', ...['table', 'warp', 'route'].map((id) => knob(id + n)))),
    knobs(...['level', 'position', 'warpAmount', 'coarse', 'fine', 'pan', 'voices', 'detune', 'spread', 'blend', 'phase', 'random'].map((id) => id + n)));

  /** A quién llega una modulación: con el nombre de su grupo, que hay varios mandos que se llaman igual. */
  const targetName = (index: number) => {
    const id = TARGETS[index];
    if (!id) return t('synth.nothing');
    const n = id.at(-1)!;
    const place = /^(cutoff|resonance|drive|mix)/.test(id) ? t('synth.filterN', { n }) : id.startsWith('lfo') ? t('synth.lfoN', { n })
      : id.startsWith('sub') ? t('synth.subOsc') : id.startsWith('noise') ? t('choice.noise') : /\d$/.test(id) ? `Osc ${n}` : '';
    return place ? `${place} · ${t(nameOf(id))}` : t(nameOf(id));
  };

  function row(i: number): Control {
    const el = div('mod-row');
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', `${t('synth.modulation')} ${i + 1}`);
    const source = createSelect('synth.source', MOD_SOURCES.map((id, value) => ({ value, label: 'synth.source' as Key, name: sourceName(id) })),
      () => get(`modSource${i}`), (value) => set(`modSource${i}`, value));
    const target = document.createElement('button');
    target.type = 'button';
    target.className = 'select-box';
    target.setAttribute('aria-haspopup', 'menu');
    tag(target, 'label', 'synth.target');
    const text = target.appendChild(document.createElement('span'));
    target.onclick = () => {
      const { left, bottom } = target.getBoundingClientRect();
      const item = (index: number) => ({ label: targetName(index), checked: get(`modTarget${i}`) === index, run: () => set(`modTarget${i}`, index) });
      const all = TARGETS.map((_, index) => item(index));
      const second = TARGETS.indexOf('subLevel');
      openMenu(left, bottom, t('synth.target'), [[all.slice(0, 1), all.slice(1, 10), all.slice(10, second)], [all.slice(second)]]);
    };
    const p = SYNTHS.wave.params.find((x) => x.id === `modAmount${i}`)!;
    const amount = specKnob(p, 'synth.modAmount', () => get(p.id), (value) => set(p.id, value), hint, 'orange', () => channel.target(`synth.${p.id}`));
    const both = document.createElement('button');
    both.type = 'button';
    both.className = 'key mod-both';
    both.textContent = '±';
    tag(both, 'label', 'synth.both');
    tag(both, 'title', 'synth.both');
    both.onclick = () => set(`modBoth${i}`, 1 - get(`modBoth${i}`));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'key mod-remove';
    remove.textContent = '×';
    tag(remove, 'label', 'remove');
    tag(remove, 'title', 'remove');
    remove.onclick = () => channel.setSynth(Object.fromEntries(['Source', 'Target', 'Amount', 'Both'].map((x) => [`mod${x}${i}`, 0])));
    el.append(source.el, target, amount.el, both, remove);
    const refresh = () => {
      source.refresh();
      amount.refresh();
      text.textContent = targetName(get(`modTarget${i}`));
      both.setAttribute('aria-pressed', String(get(`modBoth${i}`) === 1));
      remove.disabled = !used(i);
    };
    return { el, refresh };
  }
  const used = (i: number) => ['Source', 'Target', 'Amount'].some((x) => get(`mod${x}${i}`) !== 0);

  function matrix(): HTMLElement {
    const rows = Array.from({ length: ROWS }, (_, i) => row(i));
    const el = div('box mod-rows', ...rows.map((r) => r.el));
    el.setAttribute('role', 'group');
    tag(el, 'label', 'synth.matrix');
    const refresh = () => {
      // Las que hacen algo y una más, para añadir.
      const free = rows.findIndex((_, i) => !used(i));
      rows.forEach((r, i) => {
        r.el.hidden = i !== free && !used(i);
        if (!r.el.hidden) r.refresh();
      });
    };
    refresh();
    use({ el, refresh });
    return div('tab-synth wave-page', el);
  }

  function lfos(): HTMLElement {
    let shown = 1;
    const editor = createLfoEditor(channel, () => shown, hint);
    const tabs = LFOS.map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      b.textContent = t('synth.lfoN', { n });
      b.onclick = () => {
        shown = n;
        show();
      };
      return b;
    });
    const sheets = LFOS.map((n) => knobs(...['lfoRate', 'lfoBeat', 'lfoMode', 'lfoFade'].map((id) => id + n)));
    const show = () => {
      tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === shown)));
      sheets.forEach((s, i) => { s.hidden = i + 1 !== shown; });
      editor.refresh();
    };
    use({ el: editor.el, refresh: show });
    show();
    const el = div('box synth-group', div('lfo-head', ...tabs, editor.figures), editor.el, ...sheets);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'LFO');
    return el;
  }

  return [{
    id: 'oscillators', label: () => t('synth.oscillators'), icon: ICONS.oscillators,
    createGui: () => sheet(
      div('synth-row', ...OSCILLATORS.map(oscillator)),
      div('synth-row', group('synth.subOsc', ['subLevel', 'subShape', 'subCoarse', 'subRoute']),
        group('choice.noise', ['noiseLevel', 'noiseTone', 'noisePan', 'noiseRoute']))),
  }, {
    id: 'filters', label: () => t('synth.waveFilters'), icon: ICONS.filters,
    createGui: () => sheet(
      div('synth-row', ...[1, 2].map((n) => group('synth.filterN', [
        ...['filter', 'cutoff', 'resonance', 'drive', 'mix', 'tracking'].map((id) => id + n), ...(n === 2 ? ['series'] : []),
      ], { n }))),
      div('synth-row', ...['amp', 'env2', 'env3'].map((prefix, i) =>
        group(i === 0 ? 'envelope.volume' : 'synth.envelopeN', ['Attack', 'Decay', 'Sustain', 'Release'].map((stage) => prefix + stage), { n: i + 1 })))),
  }, {
    id: 'lfos', label: () => t('synth.waveLfos'), icon: ICONS.lfos,
    createGui: () => sheet(lfos(), div('synth-row',
      box('synth.macros', undefined, div('synth-controls', ...MACROS.map((n) => {
        const el = knob(`macro${n}`);
        // Todos se llaman igual: el número los distingue.
        const label = el.querySelector(':scope > span');
        if (label) {
          label.removeAttribute('data-t');
          label.textContent = `M${n}`;
        }
        const dial = el.querySelector('.knob');
        dial?.removeAttribute('data-t-label');
        dial?.setAttribute('aria-label', `M${n}`);
        return el;
      }))),
      group('synth.notes', ['mono', 'glide', 'pitch', 'output']))),
  }, {
    id: 'matrix', label: () => t('synth.matrix'), icon: ICONS.matrix, createGui: matrix,
  }, {
    id: 'tables', label: () => t('synth.tables'), icon: ICONS.tables,
    createGui: () => {
      const el = page(use(createTableEditor(channel, shown, hint)));
      el.classList.add('wave-page');
      return el;
    },
  }];
}
