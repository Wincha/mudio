import type { Channel } from '../core/channel.ts';
import { positionOf, positionsOf } from '../core/effects.ts';
import { SYNTHS } from '../core/synth.ts';
import { MOD_SOURCES, readMods, setMod, TARGETS, type ModSource } from '../core/wave.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { isMod } from './keys.ts';

type Hint = (text: string) => void;

/** Lo que se pone al soltar una fuente en un mando. */
const DROPPED = 0.25;
/** Píxeles que hay que arrastrar para ir de nada a todo el recorrido. */
const TRAVEL = 160;
/** Lo que hay que mover una fuente para que sea arrastrarla. */
const SLACK = 6;

/** Cómo se llama una fuente. Las numeradas se llaman igual en todos los idiomas. */
export const sourceName = (source: ModSource) => {
  const numbered = /^(env|lfo|macro)(\d)$/.exec(source);
  if (numbered) return `${{ env: 'ENV ', lfo: 'LFO ', macro: 'M' }[numbered[1]]}${numbered[2]}`;
  return t(source === 'none' ? 'synth.nothing' : `synth.${source as 'velocity' | 'note' | 'chance'}`);
};
export const showAmount = (amount: number, both: boolean) => `${both ? '±' : amount > 0 ? '+' : ''}${Math.round(amount * 100)} %`;

export interface Modulation {
  /** Las fuentes, para arrastrarlas a un mando o elegirlas. */
  bar(): HTMLElement;
  /** Prepara un mando para que reciba modulación y enseñe la que tiene. */
  attach(id: string, control: Control): Control;
  refresh(): void;
}

/** La modulación de una ventana. Con una fuente elegida, mover un mando cambia cuánto le llega, y no su valor. */
export function createModulation(channel: Channel, hint: Hint): Modulation {
  const params = () => channel.synth?.params ?? {};
  let chosen: ModSource | undefined;
  const chips = new Set<{ el: HTMLElement; source: ModSource }>();
  const knobs = new Map<HTMLElement, () => void>();

  function refresh(): void {
    for (const { el, source } of chips) {
      el.setAttribute('aria-pressed', String(source === chosen));
      el.classList.toggle('used', readMods(params()).some((m) => m.source === source));
    }
    for (const show of knobs.values()) show();
  }
  function choose(source: ModSource | undefined): void {
    chosen = source;
    hint(source ? t('synth.modOn', { name: sourceName(source) }) : '');
    refresh();
  }
  const amountOf = (source: ModSource, id: string) => readMods(params()).find((m) => m.source === source && m.target === id);
  /** Dice cuánto llega a un mando, y lo cuenta. */
  function assign(source: ModSource, id: string, name: string, amount: number): void {
    const changes = setMod(params(), source, id, amount);
    if (!changes) return hint(t('synth.modFull'));
    channel.setSynth(changes);
    const now = amountOf(source, id);
    hint(`${sourceName(source)} → ${name}: ${showAmount(now?.amount ?? 0, now?.both ?? false)}`);
  }

  function chip(source: ModSource): HTMLElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'mod-source';
    el.dataset.source = source;
    el.textContent = sourceName(source);
    const tip = () => t('synth.modTip', { name: sourceName(source) });
    el.onpointerenter = () => { if (!chosen) hint(tip()); };
    el.onpointerleave = () => { if (!chosen) hint(''); };
    let from: { x: number; y: number } | undefined;
    let ghost: HTMLElement | undefined;
    let over: HTMLElement | undefined;
    const aim = (next?: HTMLElement) => {
      over?.classList.remove('mod-over');
      over = next;
      over?.classList.add('mod-over');
    };
    const end = () => {
      ghost?.remove();
      ghost = undefined;
      from = undefined;
      aim();
    };
    el.onpointerdown = (e) => {
      if (e.button !== 0) return;
      from = { x: e.clientX, y: e.clientY };
      el.setPointerCapture(e.pointerId);
    };
    el.onpointermove = (e) => {
      if (!from || (!ghost && Math.hypot(e.clientX - from.x, e.clientY - from.y) < SLACK)) return;
      if (!ghost) {
        ghost = document.body.appendChild(el.cloneNode(true) as HTMLElement);
        ghost.classList.add('mod-ghost');
        ghost.setAttribute('aria-hidden', 'true');
      }
      ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -120%)`;
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-mod]') ?? undefined;
      aim(under && knobs.has(under) ? under : undefined);
    };
    el.onpointerup = () => {
      const [target, dragged] = [over, ghost];
      end();
      if (!dragged) return choose(chosen === source ? undefined : source);
      const id = target?.dataset.mod;
      if (id) assign(source, id, target.dataset.name!, amountOf(source, id)?.amount || DROPPED);
    };
    el.onpointercancel = end;
    // Con el teclado. El clic del ratón ya lo ha contado `pointerup`.
    el.onclick = (e) => { if (e.detail === 0) choose(chosen === source ? undefined : source); };
    chips.add({ el, source });
    return el;
  }

  return {
    refresh,
    bar() {
      const el = document.createElement('div');
      el.className = 'mod-bar';
      el.setAttribute('role', 'group');
      tag(el, 'label', 'synth.modulation' satisfies Key);
      el.append(...MOD_SOURCES.slice(1).map(chip));
      refresh();
      return el;
    },
    attach(id, control) {
      const { el } = control;
      const p = SYNTHS.wave.params.find((x) => x.id === id)!;
      const knob = el.querySelector<HTMLElement>('.knob');
      if (!knob) return control;
      const name = () => knob.getAttribute('aria-label') ?? '';
      const moves = TARGETS.includes(id);
      let exact = 0;
      let last = 0;
      const nudge = (source: ModSource, by: number) => {
        exact = Math.min(1, Math.max(-1, exact + by));
        assign(source, id, name(), Math.round(exact * 100) / 100);
      };
      // Antes que el mando: con una fuente elegida, estos gestos son para la modulación.
      const take = <K extends 'pointerdown' | 'pointermove' | 'dblclick' | 'wheel' | 'keydown'>(type: K, run: (e: HTMLElementEventMap[K], source: ModSource) => void) =>
        el.addEventListener(type, (e) => {
          if (!chosen) return;
          if (type !== 'pointermove') exact = amountOf(chosen, id)?.amount ?? 0;
          run(e, chosen);
        }, { capture: true, passive: false });
      const stop = (e: Event) => {
        e.stopPropagation();
        e.preventDefault();
      };
      take('pointerdown', (e, source) => {
        stop(e);
        if (!moves) return hint(t('synth.modFixed', { name: name() }));
        if (e.button === 2) return assign(source, id, name(), 0);
        el.setPointerCapture(e.pointerId);
        last = e.clientY;
      });
      take('pointermove', (e, source) => {
        if (!el.hasPointerCapture(e.pointerId)) return;
        stop(e);
        nudge(source, ((last - e.clientY) / TRAVEL) * (isMod(e) ? 0.2 : 1));
        last = e.clientY;
      });
      take('dblclick', (e, source) => {
        stop(e);
        if (moves) assign(source, id, name(), 0);
      });
      take('wheel', (e, source) => {
        stop(e);
        if (moves) nudge(source, -Math.sign(e.deltaY) * 0.02);
      });
      take('keydown', (e, source) => {
        const by = { ArrowUp: 0.01, ArrowRight: 0.01, ArrowDown: -0.01, ArrowLeft: -0.01 }[e.key];
        if (!by || e.ctrlKey || !moves) return;
        stop(e);
        nudge(source, by);
      });
      if (!moves) return control;

      el.dataset.mod = id;
      const arc = knob.appendChild(document.createElement('i'));
      arc.className = 'mod-arc';
      const show = () => {
        // Puede haber cambiado el idioma.
        el.dataset.name = name();
        const mods = readMods(params()).filter((m) => m.target === id && (!chosen || m.source === chosen));
        arc.hidden = mods.length === 0;
        if (arc.hidden) return;
        const at = positionOf(p, params()[id] ?? p.reset) / positionsOf(p);
        // Hasta dónde puede llegar con todo lo que le llega a la vez.
        const down = mods.reduce((sum, m) => sum + (m.both ? -Math.abs(m.amount) : Math.min(0, m.amount)), 0);
        const up = mods.reduce((sum, m) => sum + (m.both ? Math.abs(m.amount) : Math.max(0, m.amount)), 0);
        const [from, to] = [Math.max(0, at + down), Math.min(1, at + up)];
        arc.style.setProperty('--from', `${from * 270}deg`);
        arc.style.setProperty('--span', `${Math.max(0.02, to - from) * 270}deg`);
      };
      knobs.set(el, show);
      show();
      return { el, refresh() { control.refresh(); show(); } };
    },
  };
}
