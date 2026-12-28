import { nextFrame } from './frames.ts';

/** Lo que tarda en apagarse, en ms, y en cuántos escalones. */
const LASTS = 200;
const LEVELS = 5;
/** Un pelo menos de encendida del todo: al pasar por 1, el navegador reparte otra vez la página en capas. */
const FULL = 0.99;
/** Los que se están apagando, y desde cuándo. */
const lit = new Map<HTMLElement, number>();
let frame = 0;

/**
 * Enciende una luz, que se apaga sola. Se apagan todas en los mismos fotogramas y a escalones: con una animación del navegador
 * cada una, la pantalla no paraba de pintarse, y era la mitad de lo que se gastaba al reproducir.
 */
export function flash(light: HTMLElement): void {
  lit.set(light, performance.now());
  light.style.opacity = String(FULL);
  frame ||= nextFrame(fade);
}

function fade(): void {
  const now = performance.now();
  for (const [light, since] of lit) {
    const gone = Math.min(1, (now - since) / LASTS);
    const level = String(Math.min(FULL, Math.ceil((1 - gone * gone) * LEVELS) / LEVELS));
    if (light.style.opacity !== level) light.style.opacity = level;
    if (gone === 1) lit.delete(light);
  }
  frame = lit.size > 0 ? nextFrame(fade) : 0;
}
