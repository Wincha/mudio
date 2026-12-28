/** Lo que se quedan los botones a la vista sin que nadie toque nada, en ms. */
const REST = 2500;

const covering = () => document.querySelector<HTMLElement>('[popover]:popover-open');
export const hasFullScreen = () => covering() !== null || document.fullscreenElement !== null;
/** Quita lo que esté a pantalla completa. Dice si había algo. */
export function leaveFullScreen(): boolean {
  const was = hasFullScreen();
  covering()?.hidePopover();
  if (document.fullscreenElement) void document.exitFullscreen();
  return was;
}

export interface FullScreen {
  readonly on: boolean;
  toggle(): void;
  destroy(): void;
}

/**
 * Pone un elemento a pantalla completa y, donde el navegador no deja (en el iPhone, solo a los vídeos), por encima de toda la página.
 * Mientras, le quita y le pone `idle`: nadie ha tocado nada en un rato.
 */
export function createFullScreen(el: HTMLElement, changed: () => void): FullScreen {
  let resting = 0;
  const over = () => el.popover !== null;
  const isOn = () => document.fullscreenElement === el || over();
  const wake = () => {
    clearTimeout(resting);
    el.classList.remove('idle');
    if (isOn()) resting = window.setTimeout(() => el.classList.add('idle'), REST);
  };
  const update = () => {
    wake();
    changed();
  };
  const listening = new AbortController();
  const options = { signal: listening.signal, capture: true };
  for (const type of ['pointermove', 'keydown']) addEventListener(type, wake, options);
  // Con los botones escondidos, el primer toque solo los trae: lo que haya debajo no se pulsa.
  let waking = false;
  el.addEventListener('pointerdown', () => {
    waking = el.classList.contains('idle');
    wake();
  }, options);
  el.addEventListener('click', (e) => { if (waking) e.stopPropagation(); }, options);
  el.addEventListener('fullscreenchange', update, options);
  el.addEventListener('toggle', (e) => {
    if (e.target !== el) return;
    if ((e as ToggleEvent).newState === 'closed') el.popover = null;
    update();
  }, options);
  return {
    get on() { return isOn(); },
    toggle() {
      if (over()) return el.hidePopover();
      if (document.fullscreenElement === el) return void document.exitFullscreen();
      const cover = () => {
        el.popover = 'auto';
        el.showPopover();
      };
      if (document.fullscreenEnabled) el.requestFullscreen({ navigationUI: 'hide' }).catch(cover);
      else cover();
    },
    destroy() {
      clearTimeout(resting);
      listening.abort();
    },
  };
}
