export interface ValueOptions {
  label: string;
  min: number;
  max: number;
  initial: number;
  /** Valor de fábrica, al que vuelve el doble clic. */
  reset: number;
  format(value: number): string;
  change(value: number): void;
  /** Pinta el valor en el control. `fraction` va de 0 a 1. */
  paint(el: HTMLElement, value: number, fraction: number): void;
  /** Muestra la pista de ayuda. */
  hint(text: string): void;
}

// Recorrido del ratón, en píxeles, para ir de un extremo al otro.
const TRAVEL = 160;

/** Control que se ajusta arrastrando en vertical, con la rueda o con las flechas. */
export function dragValue(el: HTMLElement, o: ValueOptions): void {
  const range = o.max - o.min;
  let value = o.initial;
  let exact = value;
  let last = 0;
  const show = () => {
    el.setAttribute('aria-valuenow', String(value));
    el.setAttribute('aria-valuetext', o.format(value));
    o.paint(el, value, (value - o.min) / range);
  };
  const help = () => o.hint(`${o.label}: ${o.format(value)}`);
  const set = (next: number) => {
    exact = Math.min(o.max, Math.max(o.min, next));
    if (Math.round(exact) !== value) {
      value = Math.round(exact);
      o.change(value);
      show();
    }
    help();
  };

  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', o.label);
  el.setAttribute('aria-valuemin', String(o.min));
  el.setAttribute('aria-valuemax', String(o.max));
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    last = e.clientY;
    exact = value;
  };
  el.onpointermove = (e) => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    // Con Ctrl, ajuste fino.
    set(exact + ((last - e.clientY) / TRAVEL) * range * (e.ctrlKey ? 0.2 : 1));
    last = e.clientY;
  };
  el.ondblclick = () => set(o.reset);
  el.onpointerenter = help;
  el.onpointerleave = () => o.hint('');
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    set(value - Math.sign(e.deltaY) * Math.max(1, Math.round(range / 50)));
  }, { passive: false });
  el.onkeydown = (e) => {
    const move = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!move) return;
    e.preventDefault();
    set(value + move);
  };
  show();
}

export function knob(o: Omit<ValueOptions, 'paint'>): HTMLElement {
  const el = document.createElement('div');
  el.className = 'knob';
  // 270 grados de giro, con el centro arriba.
  dragValue(el, { ...o, paint: (k, _, fraction) => k.style.setProperty('--turn', `${fraction * 270 - 135}deg`) });
  return el;
}
