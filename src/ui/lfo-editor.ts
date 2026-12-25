import type { Channel } from '../core/channel.ts';
import { lfoHeight, lfoShape, POINTS, readLfo, type LfoPoint } from '../core/wave.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { onMenu } from './long-press.ts';
import { openMenu } from './popup.ts';
import { isMod } from './keys.ts';

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 120;
const PAD = 9;
/** A menos de estos píxeles de una línea, un punto se pega a ella. */
const MAGNET = 5;
const COLUMNS = 16;
const ROWS = 4;

/** Formas con las que empezar a dibujar. */
const FIGURES: [Key, LfoPoint[]][] = [
  ['choice.triangle', [[0, 0], [0.5, 1], [1, 0]]],
  ['choice.sine', [[0, 0, 0.2], [0.25, 0.5, -0.2], [0.5, 1, 0.2], [0.75, 0.5, -0.2], [1, 0]]],
  ['choice.saw', [[0, 1], [1, 0]]],
  ['choice.ramp', [[0, 0], [1, 1]]],
  ['choice.square', [[0, 1], [0.5, 1], [0.5, 0], [1, 0]]],
  ['choice.stairs', [[0, 0], [0.25, 0], [0.25, 0.33], [0.5, 0.33], [0.5, 0.67], [0.75, 0.67], [0.75, 1], [1, 1]]],
  ['choice.pulses', [[0, 1, -0.4], [0.25, 0], [0.25, 1, -0.4], [0.5, 0], [0.5, 1, -0.4], [0.75, 0], [0.75, 1, -0.4], [1, 0]]],
];

const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

/** Un LFO que se dibuja. */
export function createLfoEditor(channel: Channel, lfo: () => number, hint: (text: string) => void): Control & { figures: HTMLElement } {
  return createCurveEditor({
    read: () => (channel.synth ? readLfo(lfo(), channel.synth.params) : undefined),
    write: (points) => channel.setSynth(lfoShape(lfo(), points)),
    label: () => t('synth.lfoN', { n: lfo() }), tip: 'synth.lfoTip', max: POINTS, columns: () => COLUMNS,
    tell: (x, y) => `${Math.round(x * 100)} %, ${Math.round(y * 100)} %`,
  }, hint);
}

export interface CurveHost {
  /** Los puntos, de 0 a 1 en los dos sentidos. Nada si ya no hay curva. */
  read(): LfoPoint[] | undefined;
  write(points: LfoPoint[]): void;
  label(): string;
  tip: Key;
  /** Los puntos que caben. */
  max: number;
  /** En cuántas partes se divide, para verlo y para que los puntos se peguen. */
  columns(): number;
  tell(x: number, y: number): string;
  /** Lo que se ve de arriba abajo, si no es todo. No cambia mientras se arrastra. */
  view?(points: readonly LfoPoint[]): readonly [low: number, high: number];
  /** Cómo se lee una altura: se escribe arriba y abajo. */
  scale?(y: number): string;
  /** Se ha tocado ese punto. */
  picked?(index: number): void;
}

/** Una curva que se dibuja: puntos que se arrastran y, entre cada dos, otro que curva la línea. */
export function createCurveEditor(host: CurveHost, hint: (text: string) => void): Control & { figures: HTMLElement } {
  const { write, max } = host;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'lfo-editor');
  svg.setAttribute('role', 'img');
  const grid = svg.appendChild(document.createElementNS(NS, 'path'));
  grid.setAttribute('class', 'lfo-grid');
  const area = svg.appendChild(document.createElementNS(NS, 'path'));
  area.setAttribute('class', 'lfo-area');
  const line = svg.appendChild(document.createElementNS(NS, 'path'));
  line.setAttribute('class', 'lfo-line');
  const circles = (className: string, r: number) => Array.from({ length: max }, () => {
    const c = svg.appendChild(document.createElementNS(NS, 'circle'));
    c.setAttribute('class', className);
    c.setAttribute('r', String(r));
    return c;
  });
  const bends = circles('lfo-bend', 4);
  const nodes = circles('lfo-point', 6);

  let width = 320;
  /** Lo que se está arrastrando. */
  let moving: { index: number; bend: boolean; y: number } | undefined;
  const read = () => host.read() ?? [];
  const toX = (x: number) => PAD + x * (width - 2 * PAD);
  let [low, high] = [0, 1];
  const toY = (y: number) => HEIGHT - PAD - ((y - low) / (high - low)) * (HEIGHT - 2 * PAD);
  const marks = host.scale ? [PAD + 11, HEIGHT - PAD - 4].map((y) => {
    const mark = svg.appendChild(document.createElementNS(NS, 'text'));
    mark.setAttribute('class', 'lfo-mark');
    mark.setAttribute('x', String(PAD + 4));
    mark.setAttribute('y', String(y));
    return mark;
  }) : [];
  const place = (c: SVGCircleElement, x: number, y: number) => {
    c.setAttribute('cx', String(x));
    c.setAttribute('cy', String(y));
  };

  function refresh(): void {
    const points = read();
    if (points.length < 2) return;
    svg.setAttribute('aria-label', host.label());
    if (!moving && host.view) [low, high] = host.view(points);
    marks.forEach((mark, i) => { mark.textContent = host.scale!(i ? low : high); });
    const columns = host.columns();
    const lines = [...Array.from({ length: columns + 1 }, (_, i) => `M${toX(i / columns)} ${PAD}V${HEIGHT - PAD}`),
      ...Array.from({ length: ROWS + 1 }, (_, i) => `M${PAD} ${toY(low + ((high - low) * i) / ROWS)}H${width - PAD}`)];
    grid.setAttribute('d', lines.join(''));
    const path = points.slice(1).map((to, i) => {
      const from = points[i];
      // Recta, o a trozos si se curva.
      const parts = from[2] ? 12 : 1;
      return Array.from({ length: parts }, (_, k) => {
        const x = from[0] + ((to[0] - from[0]) * (k + 1)) / parts;
        return `L${toX(x)} ${toY(to[0] === from[0] ? to[1] : lfoHeight(from, to, x))}`;
      }).join('');
    }).join('');
    const start = `M${toX(points[0][0])} ${toY(points[0][1])}`;
    line.setAttribute('d', start + path);
    area.setAttribute('d', `${start}${path}V${HEIGHT - PAD}H${toX(points[0][0])}Z`);
    nodes.forEach((c, i) => {
      c.toggleAttribute('hidden', i >= points.length);
      if (i < points.length) place(c, toX(points[i][0]), toY(points[i][1]));
    });
    bends.forEach((c, i) => {
      const [from, to] = [points[i], points[i + 1]];
      const shown = to && toX(to[0]) - toX(from[0]) > 22 && from[1] !== to[1];
      c.toggleAttribute('hidden', !shown);
      if (!shown) return;
      const x = (from[0] + to[0]) / 2;
      place(c, toX(x), toY(lfoHeight(from, to, x)));
    });
  }

  const at = (e: PointerEvent) => {
    const box = svg.getBoundingClientRect();
    const near = (value: number, parts: number, size: number) => {
      const on = Math.round(value * parts) / parts;
      return Math.abs(on - value) * size < MAGNET && !isMod(e) ? on : value;
    };
    const [w, h] = [box.width - 2 * PAD, HEIGHT - 2 * PAD];
    return [
      near(clamp((e.clientX - box.left - PAD) / w, 0, 1), host.columns(), w), low + near(clamp(1 - (e.clientY - box.top - PAD) / h, 0, 1), ROWS, h) * (high - low),
    ] as const;
  };
  const tell = (x: number, y: number) => hint(host.tell(x, y));

  svg.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const points = read();
    const node = nodes.indexOf(e.target as SVGCircleElement);
    const bend = bends.indexOf(e.target as SVGCircleElement);
    if (node >= 0) moving = { index: node, bend: false, y: e.clientY };
    else if (bend >= 0) moving = { index: bend, bend: true, y: e.clientY };
    else if (points.length < max) {
      const [x, y] = at(e);
      const found = points.findIndex((p) => p[0] > x);
      const index = found < 1 ? points.length - 1 : found;
      moving = { index, bend: false, y: e.clientY };
      write([...points.slice(0, index), [x, y, 0], ...points.slice(index)]);
      tell(x, y);
    }
    if (!moving) return;
    svg.setPointerCapture(e.pointerId);
    if (!moving.bend) host.picked?.(moving.index);
  };
  svg.onpointermove = (e) => {
    if (!moving || !svg.hasPointerCapture(e.pointerId)) return;
    const points = read();
    const { index } = moving;
    const point = points[index];
    if (!point) return;
    if (moving.bend) {
      // Hacia donde se arrastra va la línea, suba o baje.
      const down = points[index + 1][1] < point[1] ? -1 : 1;
      const curve = clamp((point[2] ?? 0) + ((e.clientY - moving.y) / 60) * down, -1, 1);
      moving.y = e.clientY;
      points[index] = [point[0], point[1], Math.abs(curve) < 0.01 ? 0 : curve];
    } else {
      const [x, y] = at(e);
      // Los de los extremos solo suben y bajan; los demás no se adelantan.
      const fixed = index === 0 ? 0 : index === points.length - 1 ? 1 : clamp(x, points[index - 1][0], points[index + 1][0]);
      points[index] = [fixed, y, point[2]];
      tell(fixed, y);
    }
    write(points);
  };
  svg.onpointerup = svg.onpointercancel = () => {
    moving = undefined;
    hint('');
    if (host.view) refresh();
  };
  const remove = (target: Element) => {
    moving = undefined;
    const points = read();
    const node = nodes.indexOf(target as SVGCircleElement);
    const bend = bends.indexOf(target as SVGCircleElement);
    if (node > 0 && node < points.length - 1) write(points.filter((_, i) => i !== node));
    if (bend >= 0) write(points.map((p, i) => (i === bend ? [p[0], p[1], 0] : p)));
  };
  // El primer clic en vacío pone un punto: el doble clic no puede quitar ese mismo.
  svg.ondblclick = (e) => {
    const { target } = e;
    if (nodes.includes(target as SVGCircleElement) || bends.includes(target as SVGCircleElement)) remove(target as Element);
  };
  onMenu(svg as unknown as HTMLElement, (_x, _y, target) => remove(target));
  svg.onpointerenter = () => hint(t(host.tip));
  svg.onpointerleave = () => hint('');
  new ResizeObserver(() => {
    if (svg.clientWidth === 0 || svg.clientWidth === width) return;
    width = svg.clientWidth;
    refresh();
  }).observe(svg);

  const figures = document.createElement('button');
  figures.type = 'button';
  figures.className = 'key';
  tag(figures, 'text', 'param.shape');
  figures.onclick = () => {
    const { left, bottom } = figures.getBoundingClientRect();
    openMenu(left, bottom, t('param.shape'), [[FIGURES.map(([name, points]) => ({ label: t(name), run: () => write(points) }))]]);
  };
  refresh();
  return { el: svg as unknown as HTMLElement, figures, refresh };
}
