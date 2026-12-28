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
  /** Cómo se llama, si no es un texto de mudio. */
  name?(): string;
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

/** Con el dedo, lo que hay que esperar sin moverse, en ms, para girar un mando en vez de desplazar. */
const WAIT = 150;
/** Si está dentro de algo que se puede desplazar de arriba abajo. */
const scrolls = (el: Element | null): boolean => el !== null
  && ((el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) || scrolls(el.parentElement));

/** El nombre de un control. */
export const titleOf = (o: Pick<ValueOptions, 'label' | 'name'>): string => o.name?.() ?? t(o.label);

/** Control de valores enteros que se ajusta arrastrando en vertical, con la rueda o con las flechas. */
export function dragValue(el: HTMLElement, options: PaintedOptions): Control {
  const o = moving(options);
  const range = o.max - o.min;
  let exact = 0;
  let last = 0;
  let across = 0;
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
  let told: string | undefined;
  // Con lo que se mueve solo se llama en cada fotograma: si enseña lo mismo, no se toca.
  const follow = () => {
    show(el, o, follow);
    if (o.get() !== painted) refresh();
  };
  const refresh = () => {
    show(el, o, follow);
    const value = o.get();
    const text = o.format(value);
    // El mixer repasa los de sus 126 pistas: lo que ya está escrito, no se escribe.
    if (value !== painted) el.setAttribute('aria-valuenow', String(value));
    if (text !== told) el.setAttribute('aria-valuetext', told = text);
    painted = value;
    o.paint(el, value, (value - o.min) / range);
  };
  const help = () => o.hint(`${titleOf(o)}: ${o.format(o.get())}`);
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
  if (o.name) el.setAttribute('aria-label', o.name());
  else tag(el, 'label', o.label);
  el.setAttribute('aria-valuemin', String(o.min));
  el.setAttribute('aria-valuemax', String(o.max));
  const put = (value: number) => {
    set(value);
    release();
  };
  let holding = false;
  // Con el dedo, un mando está en medio de lo que se desplaza: deslizar deprisa hacia arriba o abajo desplaza, y de lado o tras
  // esperar un poco, lo gira.
  let touch: { x: number; y: number; time: number; scrolls: boolean; axis?: 'x' | 'y' | 'none' } | undefined;
  const axisOf = (e: { timeStamp: number }, x: number, y: number) => {
    if (!touch) return 'y';
    const [dx, dy] = [Math.abs(x - touch.x), Math.abs(y - touch.y)];
    if (!touch.axis && dx + dy > 0) touch.axis = dx > dy ? 'x' : touch.scrolls && e.timeStamp - touch.time < WAIT ? 'none' : 'y';
    return touch.axis ?? 'none';
  };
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
    touch = e.pointerType === 'touch' && !o.travel ? { x: e.clientX, y: e.clientY, time: e.timeStamp, scrolls: scrolls(el) } : undefined;
    [last, across] = [e.clientY, e.clientX];
    exact = before = o.get();
  };
  el.onpointermove = (e) => {
    if (!holding || !el.hasPointerCapture(e.pointerId)) return;
    // Con Ctrl, ajuste fino.
    const axis = axisOf(e, e.clientX, e.clientY);
    if (axis === 'none') return;
    const moved = axis === 'x' ? e.clientX - across : last - e.clientY;
    set(exact + (moved / (o.travel?.() ?? TRAVEL)) * range * (isMod(e) ? 0.2 : 1));
    [last, across] = [e.clientY, e.clientX];
  };
  // Sin esto, el navegador se llevaría el gesto para desplazar.
  el.addEventListener('touchmove', (e) => {
    const { clientX, clientY } = e.changedTouches[0];
    if (touch && e.cancelable && axisOf(e, clientX, clientY) !== 'none') e.preventDefault();
  }, { passive: false });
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
    const step = o.step ?? 1;
    const far = { PageUp: 1, PageDown: -1 }[e.key];
    const end = { Home: o.min, End: o.max }[e.key];
    // Con Ctrl, las flechas son de los atajos.
    if ((!move && !far && end === undefined) || isMod(e)) return;
    e.preventDefault();
    set(end ?? o.get() + (far ? far * Math.max(step, Math.round(range / 10)) : move! * step));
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
