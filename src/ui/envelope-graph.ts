import { curve, STAGES, TENSIONS, toSteps } from '../core/envelope.ts';
import type { Envelope } from '../core/types.ts';
import { t } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';

// Los mandos de tiempo van de 0 a 1000, con más resolución en los tiempos cortos.
const MAX_SECONDS = 5;
/** Cinco compases. */
const MAX_BEATS = 20;
const longest = (tempo: number) => (tempo ? MAX_BEATS : MAX_SECONDS);
/** De la posición de un mando a su tiempo, en segundos o, al compás, en negras. */
export const toTime = (knob: number, tempo = 0) => longest(tempo) * (knob / 1000) ** 2;
export const toKnob = (time: number, tempo = 0) => Math.round(1000 * Math.sqrt(Math.min(1, time / longest(tempo))));
export const timeText = (time: number, tempo: number) => (tempo ? t('unit.steps', { n: toSteps(time) }) : `${time.toFixed(3)} s`);

/** Ancho mientras no está en pantalla. */
const WIDTH = 656;
const HEIGHT = 116;
const PAD = 8;
/** Rectas con que se dibuja un tramo curvo. */
const BENDS = 16;

const NS = 'http://www.w3.org/2000/svg';

/** De quién es la envolvente que se dibuja. */
export interface EnvelopeSource {
  get(): Envelope;
  set(changes: Partial<Envelope>): void;
  reset: Envelope;
  on(): boolean;
}

/** Envolvente dibujada, con un nodo arrastrable al final de cada tramo. */
export function createEnvelopeGraph(source: EnvelopeSource, hint: (text: string) => void): Control {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'envelope');
  let width = WIDTH;
  const span = () => (width - 2 * PAD) / STAGES.length;
  // Todo lo que hace se puede hacer también con los mandos, que sí son accesibles.
  svg.setAttribute('aria-hidden', 'true');
  const line = svg.appendChild(document.createElementNS(NS, 'polyline'));
  const nodes = STAGES.map(() => {
    const c = svg.appendChild(document.createElementNS(NS, 'circle'));
    c.setAttribute('r', '5');
    return c;
  });
  const yOf = (level: number) => HEIGHT - PAD - level * (HEIGHT - 2 * PAD);

  function points(): { x: number; y: number }[] {
    const e = source.get();
    const levels = { delay: 0, attack: 1, hold: 1, decay: e.sustain, release: 0 };
    let x = PAD;
    // Cada tramo ocupa como mucho un quinto del ancho, según lo girado que esté su mando.
    return STAGES.map((stage) => {
      x += (toKnob(e[stage], e.tempo) / 1000) * span();
      return { x, y: yOf(levels[stage]) };
    });
  }

  function refresh(): void {
    svg.classList.toggle('off', !source.on());
    const p = points();
    const e = source.get();
    let from = { x: PAD, y: yOf(0) };
    const path = [from];
    p.forEach((to, i) => {
      const stage = STAGES[i];
      const tension = stage in TENSIONS ? e[TENSIONS[stage as keyof typeof TENSIONS]] : 0;
      const { x, y } = from;
      for (let k = 1; tension !== 0 && k < BENDS; k++) path.push({ x: x + (to.x - x) * k / BENDS, y: y + (to.y - y) * curve(k / BENDS, tension) });
      path.push(to);
      from = to;
    });
    line.setAttribute('points', path.map(({ x, y }) => `${x},${y}`).join(' '));
    p.forEach(({ x, y }, i) => {
      nodes[i].setAttribute('cx', String(x));
      nodes[i].setAttribute('cy', String(y));
    });
  }

  nodes.forEach((node, i) => {
    const stage = STAGES[i];
    node.onpointerdown = (e) => {
      if (e.button === 0) node.setPointerCapture(e.pointerId);
      const { [stage]: seconds, sustain } = source.reset;
      if (e.button === 2) source.set({ [stage]: seconds, ...(stage === 'decay' && { sustain }) });
    };
    node.onpointermove = (e) => {
      if (!node.hasPointerCapture(e.pointerId)) return;
      const box = svg.getBoundingClientRect();
      const before = i === 0 ? PAD : points()[i - 1].x;
      const turn = Math.min(1, Math.max(0, (e.clientX - box.left - before) / span()));
      const level = 1 - Math.min(1, Math.max(0, (e.clientY - box.top - PAD) / (HEIGHT - 2 * PAD)));
      const { tempo } = source.get();
      const time = toTime(Math.round(turn * 1000), tempo);
      source.set({ [stage]: time, ...(stage === 'decay' && { sustain: level }) });
      hint(`${t(stage)}: ${timeText(time, tempo)}${stage === 'decay' ? `, ${t('sustain')}: ${Math.round(level * 100)} %` : ''}`);
    };
    node.onpointerup = () => hint('');
  });

  svg.oncontextmenu = (e) => e.preventDefault();

  const el = document.createElement('div');
  el.className = 'envelope-box';
  el.append(svg);
  // En una pantalla estrecha ocupa menos.
  new ResizeObserver(() => {
    if (svg.clientWidth === 0 || svg.clientWidth === width) return;
    width = svg.clientWidth;
    refresh();
  }).observe(svg);
  refresh();
  return { el, refresh };
}
