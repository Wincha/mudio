/** Lo que hace falta para usar mudio sin ratón y con un lector de pantalla. */

let keys = false;
addEventListener('keydown', () => { keys = true; }, true);
addEventListener('pointerdown', () => { keys = false; }, true);
/** Si lo último que se ha usado es el teclado: entonces lo que se abre se lleva el foco. Con el ratón, molestaría. */
export const byKeyboard = (): boolean => keys;

let line: HTMLElement | undefined;
/** Lo dice el lector de pantalla, sin verse: lo que en la rejilla o en la ayuda solo se ve. */
export function say(text: string): void {
  if (!line) {
    line = document.createElement('div');
    line.id = 'said';
    line.setAttribute('aria-live', 'polite');
    document.body.append(line);
  }
  line.textContent = text;
}

/** Abre el menú de lo que tiene el foco, como el botón derecho. */
export function menuOfFocused(): void {
  const el = document.activeElement;
  // En una rejilla, el botón derecho borra lo que haya debajo.
  if (!el || el === document.body || el.matches('.lanes')) return;
  const { left, bottom, width } = el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left + Math.min(width / 2, 24), clientY: bottom }));
}

/** El tabulador para una sola vez en el grupo: en `now`, o en el primero. */
export function oneStop(items: readonly HTMLElement[], now: HTMLElement | undefined): void {
  const stop = now && items.includes(now) ? now : items[0];
  for (const item of items) item.tabIndex = item === stop ? 0 : -1;
}

/** A dónde llevan las flechas (`before` y `after`), Inicio y Fin, sin salirse. Nada si la tecla es otra. */
export function moveIn(e: KeyboardEvent, at: number, count: number, before: string, after: string): number | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return undefined;
  const to = { [before]: at - 1, [after]: at + 1, Home: 0, End: count - 1 }[e.key];
  return to === undefined ? undefined : Math.max(0, Math.min(count - 1, to));
}
