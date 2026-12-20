import type { Envelope } from '../core/types.ts';
import { t } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';

// Los mandos de tiempo van de 0 a 1000, con más resolución en los tiempos cortos.
const MAX_SECONDS = 5;
export const toSeconds = (knob: number) => MAX_SECONDS * (knob / 1000) ** 2;
export const toKnob = (seconds: number) => Math.round(1000 * Math.sqrt(Math.min(1, seconds / MAX_SECONDS)));

/** Ancho mientras no está en pantalla. */
const WIDTH = 656;
const HEIGHT = 116;
const PAD = 8;
// Cada tramo ocupa como mucho un quinto del ancho, según lo girado que esté su mando.
const STAGES = ['delay', 'attack', 'hold', 'decay', 'release'] as const;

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
    return STAGES.map((stage) => {
      x += (toKnob(e[stage]) / 1000) * span();
      return { x, y: yOf(levels[stage]) };
    });
  }

  function refresh(): void {
    svg.classList.toggle('off', !source.on());
    const p = points();
    line.setAttribute('points', [{ x: PAD, y: yOf(0) }, ...p].map(({ x, y }) => `${x},${y}`).join(' '));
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
      const seconds = toSeconds(Math.round(turn * 1000));
      source.set({ [stage]: seconds, ...(stage === 'decay' && { sustain: level }) });
      hint(`${t(stage)}: ${seconds.toFixed(3)} s${stage === 'decay' ? `, ${t('sustain')}: ${Math.round(level * 100)} %` : ''}`);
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
