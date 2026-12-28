import type { AudioOutput } from '../engines/audio-system.ts';
import { t, tag } from '../i18n/index.ts';
import type { Levels, Mixer } from '../core/mixer.ts';
import { FLOOR, MeterChannel, toDb } from '../core/meter.ts';
import { div } from './dom.ts';
import { dropFrame, nextFrame } from './frames.ts';
import { createMover } from './mover.ts';

// Por encima de 0 dB queda sitio para ver cuánto se pasa.
const TOP = 6;
/** Altura en el medidor, de 0 a 1. */
export const place = (db: number) => (Math.min(TOP, db) - FLOOR) / (TOP - FLOOR);

export const formatDb = (db: number) => (db <= FLOOR ? '−∞' : `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1)}`);

/** Entrega cada nivel cuando se oye, no cuando se calcula, y llama a `draw` mientras conteste que algo se mueve. */
export function followLevels(
  ctx: AudioOutput, mixer: Mixer, feed: (levels: Levels, now: number) => void, draw: (now: number) => boolean,
): () => void {
  let queue: Levels[] = [];
  let frame = 0;
  function step(): void {
    frame = 0;
    const now = performance.now() / 1000;
    const heard = ctx.currentTime - (ctx.outputLatency || 0);
    const ready = queue.filter(([time]) => time <= heard);
    queue = queue.slice(ready.length);
    for (const levels of ready) feed(levels, now);
    if (draw(now) || (queue.length > 0 && ctx.state === 'running')) frame = nextFrame(step);
  }
  const stop = mixer.onLevels((levels) => {
    queue.push(levels);
    // Con la página oculta no se dibuja: que no se acumulen.
    if (queue.length > 200) queue.shift();
    frame ||= nextFrame(step);
  });
  step();
  return () => {
    stop();
    dropFrame(frame);
  };
}

/**
 * Medidor de la salida general.
 * Solo gasta mientras hay algo que mover.
 */
export function createMeter(ctx: AudioOutput, mixer: Mixer, hint: (text: string) => void): HTMLElement {
  const el = div('meter');
  const scale = div('meter-scale');
  scale.setAttribute('role', 'meter');
  tag(scale, 'label', 'meter');
  scale.setAttribute('aria-valuemin', String(FLOOR));
  scale.setAttribute('aria-valuemax', String(TOP));
  const sides = [0, 1].map(() => {
    const bar = div('meter-bar');
    const cover = div('meter-cover');
    const mark = div('meter-mark');
    bar.append(cover, mark);
    scale.append(bar);
    return { cover: createMover(cover, 'scaleX(0)', 'scaleX(1)'), slide: createMover(mark, 'translateX(-100%)', 'translateX(0%)'), mark, state: new MeterChannel() };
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
  function showMax(): void {
    max.textContent = formatDb(highest);
    tag(max, 'label', 'meter.max', { n: formatDb(highest) });
    max.classList.toggle('over', highest > 0);
  }
  function feed([, ...levels]: Levels, now: number): void {
    const before = highest;
    sides.forEach(({ state }, i) => {
      state.feed(levels[i], now);
      highest = Math.max(highest, toDb(levels[i]));
    });
    if (highest !== before) showMax();
  }
  function draw(now: number): boolean {
    let moving = false;
    for (const { cover, slide, mark, state } of sides) {
      const hold = state.hold(now);
      cover.to(1 - place(state.level(now)));
      slide.to(place(hold));
      mark.hidden = hold <= FLOOR;
      moving ||= hold > FLOOR;
    }
    const level = String(Math.round(Math.max(...sides.map(({ state }) => state.level(now)))));
    if (scale.getAttribute('aria-valuenow') !== level) scale.setAttribute('aria-valuenow', level);
    return moving;
  }

  max.onclick = () => {
    highest = FLOOR;
    showMax();
  };
  el.onpointerenter = () => hint(t('meter.tip'));
  el.onpointerleave = () => hint('');
  showMax();
  followLevels(ctx, mixer, feed, draw);
  return el;
}
