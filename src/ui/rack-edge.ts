import { RACK_BEAT, RACK_STEPS_MAX, RACK_STEPS_MIN, readRackSteps } from '../core/environment.ts';
import { t, tag } from '../i18n/index.ts';
import { isMod } from './keys.ts';

export interface RackEdge {
  hint(text: string): void;
  get(): number;
  set(steps: number): void;
  /** Se ha soltado: hay que guardarlo. */
  done(): void;
}

/** Lo que ocupa un tiempo en el rack, en píxeles, como en `rack.css`. */
const BEAT_PX = 104;

/** El borde derecho del rack: arrastrarlo enseña más pasos o menos, por tiempos enteros. */
export function createRackEdge({ hint, get, set, done }: RackEdge): HTMLElement {
  const el = document.createElement('div');
  el.className = 'rack-edge';
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-orientation', 'horizontal');
  el.setAttribute('aria-valuemin', String(RACK_STEPS_MIN));
  el.setAttribute('aria-valuemax', String(RACK_STEPS_MAX));
  tag(el, 'label', 'steps.view');
  const help = () => hint(t('steps.width', { n: get() }));
  const change = (steps: number) => {
    const next = readRackSteps(steps);
    if (next !== get()) set(next);
    el.setAttribute('aria-valuenow', String(next));
    help();
  };
  el.setAttribute('aria-valuenow', String(get()));

  let grab: { x: number; steps: number } | undefined;
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    grab = { x: e.clientX, steps: get() };
  };
  el.onpointermove = (e) => { if (grab) change(grab.steps + ((e.clientX - grab.x) / BEAT_PX) * RACK_BEAT); };
  el.addEventListener('lostpointercapture', () => {
    if (grab && grab.steps !== get()) done();
    grab = undefined;
  });
  el.ondblclick = () => {
    change(RACK_STEPS_MIN);
    done();
  };
  el.onkeydown = (e) => {
    const by = { ArrowLeft: -RACK_BEAT, ArrowRight: RACK_BEAT, PageDown: -RACK_STEPS_MIN, PageUp: RACK_STEPS_MIN, Home: -RACK_STEPS_MAX, End: RACK_STEPS_MAX }[e.key];
    if (!by || isMod(e)) return;
    e.preventDefault();
    change(get() + by);
    done();
  };
  el.onpointerenter = help;
  el.onpointerleave = () => { if (!grab) hint(''); };
  return el;
}
