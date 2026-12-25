import { t, tag, type Key } from '../i18n/index.ts';
import { knobMenu, typeValue } from './knob-menu.ts';
import { extend, moving, show, type Moving } from './knobs.ts';
import { isMod } from './keys.ts';
import { onMenu } from './long-press.ts';

/** Un control en pantalla que sabe volver a leer su valor. */
export interface Control {
  el: HTMLElement;
  refresh(): void;
}

export interface ValueOptions extends Moving {
  label: Key;
  min: number;
  max: number;
  /** Valor de fábrica, al que vuelve el doble clic. */
  reset: number;
  /** El que tiene en el preset elegido, si hay uno. */
  preset?(): number | undefined;
  /** Lo que mueven las flechas. */
  step?: number;
  /** El valor vive fuera: así dos controles del mismo parámetro no se contradicen. */
  get(): number;
  change(value: number): void;
  format(value: number): string;
  /** Muestra la pista de ayuda. */
  hint(text: string): void;
}

export interface PaintedOptions extends ValueOptions {
  /** Pinta el valor en el control. `fraction` va de 0 a 1. */
  paint(el: HTMLElement, value: number, fraction: number): void;
  /** Píxeles que hay que arrastrar para ir de un extremo al otro. */
  travel?(): number;
}

// Si no se dice otro, recorrido del ratón, en píxeles, para ir de un extremo al otro.
const TRAVEL = 160;
/** Lo que se espera, en ms, para dar por acabado un giro con la rueda o con las flechas. */
export const SETTLED = 500;

/** Control de valores enteros que se ajusta arrastrando en vertical, con la rueda o con las flechas. */
export function dragValue(el: HTMLElement, options: PaintedOptions): Control {
  const o = moving(options);
  const range = o.max - o.min;
  let exact = 0;
  let last = 0;
  /** Lo que había al pulsar. */
  let before = 0;
  let timer: ReturnType<typeof setTimeout>;
  const release = () => {
    clearTimeout(timer);
    o.release();
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(release, SETTLED);
  };
  /** Lo que hay pintado. */
  let painted = NaN;
  // Con lo que se mueve solo se llama en cada fotograma: si enseña lo mismo, no se toca.
  const follow = () => {
    show(el, o, follow);
    if (o.get() !== painted) refresh();
  };
  const refresh = () => {
    show(el, o, follow);
    const value = painted = o.get();
    el.setAttribute('aria-valuenow', String(value));
    el.setAttribute('aria-valuetext', o.format(value));
    o.paint(el, value, (value - o.min) / range);
  };
  const help = () => o.hint(`${t(o.label)}: ${o.format(o.get())}`);
  const set = (next: number) => {
    exact = Math.min(o.max, Math.max(o.min, next));
    if (Math.round(exact) !== o.get()) {
      o.change(Math.round(exact));
      refresh();
    }
    help();
  };

  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  tag(el, 'label', o.label);
  el.setAttribute('aria-valuemin', String(o.min));
  el.setAttribute('aria-valuemax', String(o.max));
  const put = (value: number) => {
    set(value);
    release();
  };
  let holding = false;
  onMenu(el, (x, y) => {
    // Con el dedo quieto se ha podido mover algo: abrir el menú no cambia nada.
    if (holding && o.get() !== before) set(before);
    holding = false;
    knobMenu(o, put, x, y);
  });
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    clearTimeout(timer);
    el.setPointerCapture(e.pointerId);
    holding = true;
    last = e.clientY;
    exact = before = o.get();
  };
  el.onpointermove = (e) => {
    if (!holding || !el.hasPointerCapture(e.pointerId)) return;
    // Con Ctrl, ajuste fino.
    set(exact + ((last - e.clientY) / (o.travel?.() ?? TRAVEL)) * range * (isMod(e) ? 0.2 : 1));
    last = e.clientY;
  };
  el.onlostpointercapture = () => {
    holding = false;
    release();
  };
  el.ondblclick = () => put(o.reset);
  el.onpointerenter = help;
  el.onpointerleave = () => o.hint('');
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    set(o.get() - Math.sign(e.deltaY) * Math.max(1, Math.round(range / 50)));
    later();
  }, { passive: false });
  el.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const { left, bottom } = el.getBoundingClientRect();
      return typeValue(o, put, left, bottom);
    }
    const move = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    // Con Ctrl, las flechas son de los atajos.
    if (!move || isMod(e)) return;
    e.preventDefault();
    set(o.get() + move * (o.step ?? 1));
    later();
  };
  refresh();
  return { el, refresh };
}

export function knob(o: ValueOptions, className = ''): Control {
  const el = document.createElement('div');
  el.className = `knob ${className}`;
  // 270 grados de giro, con el centro arriba.
  return dragValue(el, extend(o, {
    paint(k: HTMLElement, _: number, fraction: number) {
      k.style.setProperty('--angle', `${fraction * 270}deg`);
      k.style.setProperty('--at', String(fraction));
    },
  }));
}

/** Número en una pantalla LCD. */
export function lcd(o: ValueOptions & { short?(value: number): string }, className: string): Control {
  const el = document.createElement('div');
  el.className = className;
  return dragValue(el, extend(o, { paint: (t: HTMLElement, value: number) => { t.textContent = o.short?.(value) ?? String(value); } }));
}

/** Mando con su etiqueta debajo. */
export function labelled(text: Key, control: Control): Control {
  const el = document.createElement('div');
  el.className = 'control';
  const label = tag(document.createElement('span'), 'text', text);
  el.append(control.el, label);
  return { el, refresh: control.refresh };
}
