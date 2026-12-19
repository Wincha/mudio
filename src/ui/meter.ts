import { FLOOR, MeterChannel, toDb } from '../core/meter.ts';

// Por encima de 0 dB queda sitio para ver cuánto se pasa.
const TOP = 6;
const place = (db: number) => (Math.min(TOP, db) - FLOOR) / (TOP - FLOOR);

function div(className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

const format = (db: number) => (db <= FLOOR ? '−∞' : `${db > 0 ? '+' : '−'}${Math.abs(db).toFixed(1)}`);

/**
 * Medidor de la salida general, con los picos que manda su procesador: `[instante, izquierdo, derecho]`.
 * Solo gasta mientras hay algo que mover.
 */
export function createMeter(ctx: AudioContext, port: MessagePort, hint: (text: string) => void): HTMLElement {
  const el = div('meter');
  const scale = div('meter-scale');
  scale.setAttribute('role', 'meter');
  scale.setAttribute('aria-label', 'Nivel general');
  scale.setAttribute('aria-valuemin', String(FLOOR));
  scale.setAttribute('aria-valuemax', String(TOP));
  const sides = [0, 1].map(() => {
    const bar = div('meter-bar');
    const cover = div('meter-cover');
    const mark = div('meter-mark');
    bar.append(cover, mark);
    scale.append(bar);
    return { cover, mark, state: new MeterChannel() };
  });
  for (const db of [-48, -36, -24, -12, -6, 0]) {
    const tick = div('meter-tick');
    tick.textContent = String(Math.abs(db));
    tick.style.left = `${place(db) * 100}%`;
    scale.append(tick);
  }
  const max = document.createElement('button');
  max.type = 'button';
  max.className = 'meter-max';
  el.append(scale, max);

  let highest = FLOOR;
  let queue: [time: number, ...peaks: number[]][] = [];
  let frame = 0;
  function showMax(): void {
    max.textContent = format(highest);
    max.setAttribute('aria-label', `Pico máximo: ${format(highest)} dB`);
    max.classList.toggle('over', highest > 0);
  }
  function draw(): void {
    frame = 0;
    const now = performance.now() / 1000;
    // Cada pico se enseña cuando se oye, no cuando se calcula.
    const heard = ctx.currentTime - (ctx.outputLatency || 0);
    const ready = queue.filter(([time]) => time <= heard);
    queue = queue.slice(ready.length);
    const before = highest;
    for (const [, ...peaks] of ready) {
      peaks.forEach((peak, i) => sides[i].state.feed(peak, now));
      highest = Math.max(highest, ...peaks.map(toDb));
    }
    if (highest !== before) showMax();
    let moving = false;
    for (const { cover, mark, state } of sides) {
      const hold = state.hold(now);
      cover.style.transform = `scaleX(${1 - place(state.level(now))})`;
      mark.style.left = `${place(hold) * 100}%`;
      mark.hidden = hold <= FLOOR;
      moving ||= hold > FLOOR;
    }
    const level = String(Math.round(Math.max(...sides.map(({ state }) => state.level(now)))));
    if (scale.getAttribute('aria-valuenow') !== level) scale.setAttribute('aria-valuenow', level);
    if (moving || (queue.length > 0 && ctx.state === 'running')) frame = requestAnimationFrame(draw);
  }
  port.onmessage = ({ data }) => {
    queue.push(data);
    // Con la página oculta no se dibuja: que no se acumulen.
    if (queue.length > 200) queue.shift();
    frame ||= requestAnimationFrame(draw);
  };

  max.onclick = () => {
    highest = FLOOR;
    showMax();
  };
  el.onpointerenter = () => hint('Nivel general antes del limitador, en dB. Pasado el 0, el limitador lo baja. Clic en el número: olvidar el máximo');
  el.onpointerleave = () => hint('');
  showMax();
  draw();
  return el;
}
