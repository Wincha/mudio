import type { Knobs } from '../core/knobs.ts';
import type { Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { follows } from './follows.ts';
import { createSelect, type Choice } from './select.ts';

/** Un control cuyos movimientos se pueden grabar. */
export interface Moving {
  min: number;
  max: number;
  get(): number;
  change(value: number): void;
  /** Identificador del mando, si ahora tiene. Ver `core/automation.ts`. */
  target?(): string | undefined;
}
export type Moved<T> = T & {
  /** Se ha soltado. */
  release(): void;
};

let board: Knobs | undefined;
const views = new WeakMap<Element, () => void>();
const viewsOf = (id: string) => document.querySelectorAll(`[data-target="${id}"]`);

/** A partir de aquí, los controles siguen a estos mandos. */
export function connectKnobs(knobs: Knobs): void {
  board = knobs;
  knobs.onShown = (ids) => {
    for (const id of ids) for (const el of viewsOf(id)) views.get(el)?.();
  };
}

/** Vuelve a pintar esos mandos. */
export function repaint(ids: Iterable<string>): void {
  for (const id of ids) for (const el of viewsOf(id)) views.get(el)?.();
}

/** El mismo objeto con algo más. Lo que cambie en el primero se sigue viendo. */
export const extend = <T extends object, U extends object>(o: T, more: U) => Object.assign(Object.create(o) as T, more);

/** Hace que un control enseñe por dónde va lo grabado, y que lo que se mueva se pueda grabar. */
export function moving<T extends Moving>(o: T): Moved<T> {
  if ('release' in o) return o as Moved<T>;
  const range = o.max - o.min;
  return extend(o, {
    get() {
      const id = o.target?.();
      const now = id === undefined ? undefined : board?.movingTo(id);
      return now === undefined ? o.get() : Math.round(o.min + now * range);
    },
    change(value: number) {
      const id = o.target?.();
      if (id === undefined || !board) o.change(value);
      else board.move(id, (value - o.min) / range, () => o.change(value));
    },
    release() {
      const id = o.target?.();
      if (id !== undefined) board?.release(id);
    },
  });
}

/** Apunta cómo se repinta un control, y qué mando es. Hay que repetirlo si puede haber cambiado. */
export function show(el: HTMLElement, o: Moving, refresh: () => void): void {
  const id = o.target?.();
  if (id === undefined) delete el.dataset.target;
  else if (el.dataset.target !== id) el.dataset.target = id;
  el.toggleAttribute('data-moves', id !== undefined && board?.moves(id) === true);
  el.toggleAttribute('data-follows', id !== undefined && follows(id));
  views.set(el, refresh);
}

/** Desplegable cuyos cambios se pueden grabar. Sus valores van de 0 en adelante. */
/** Con una lista que cambia (una función), `max` es el valor más alto que puede tener. */
export function movingSelect(label: Key, choices: Choice<number>[] | (() => Choice<number>[]), get: () => number, change: (value: number) => void,
  target?: () => string | undefined, max = Array.isArray(choices) ? choices.length - 1 : 0): Control {
  const o = moving({ min: 0, max, get, change, target });
  const { el, refresh: read } = createSelect(label, choices, o.get, (value) => {
    o.change(value);
    o.release();
  });
  const refresh = () => {
    show(el, o, refresh);
    read();
  };
  refresh();
  return { el, refresh };
}

/** Piloto que enciende y apaga algo. `muted` dice si está apagado; `lit`, si en su mando 1 es encendido, y no callado. */
export function movingLed(el: HTMLElement, muted: () => boolean, change: (muted: boolean) => void, target: () => string | undefined, lit = false): Control {
  const o = moving({ min: 0, max: 1, get: () => Number(muted() !== lit), change: (v) => change((v >= 0.5) !== lit), target });
  el.onclick = () => {
    o.change(1 - o.get());
    o.release();
  };
  const refresh = () => {
    show(el, o, refresh);
    el.setAttribute('aria-pressed', String(o.get() === Number(lit)));
  };
  refresh();
  return { el, refresh };
}
