import { hasFullScreen, leaveFullScreen } from './full-screen.ts';
import { isCompact } from './layout.ts';
import { closePopup, hasPopup } from './popup.ts';
import { closeFront, onFront, windowCount } from './window.ts';

/** Cierra lo que esté delante: un menú, la pantalla completa o la ventana. Dice si había algo. */
export const goBack = (): boolean => closePopup() || leaveFullScreen() || closeFront();

const inFront = () => windowCount() + Number(hasPopup()) + Number(hasFullScreen());
const depthOf = (state: unknown): number => (state as { back?: number } | null)?.back ?? 0;

/**
 * El «atrás» de un teléfono, en el navegador: cierra lo que hay delante en vez de irse de la página. El historial lleva un paso
 * por cada cosa abierta. Lo que se cierra con su botón deja el suyo, que vale para lo siguiente: quitarlo sería otro «atrás».
 */
export function connectBack(): void {
  let depth = depthOf(history.state);
  const sync = () => {
    if (!isCompact()) return;
    for (const open = inFront(); depth < open;) history.pushState({ back: ++depth }, '');
  };
  // Tras cada pulsación, cuando ya se haya abierto lo que sea: los menús no avisan.
  for (const type of ['click', 'pointerup', 'keyup']) addEventListener(type, () => setTimeout(sync), { capture: true, passive: true });
  onFront(sync);
  addEventListener('popstate', ({ state }) => {
    const next = depthOf(state);
    const back = next < depth;
    depth = next;
    // Sin nada que cerrar, lo que queda en el historial es de lo que ya se cerró: fuera de una vez.
    if (back && isCompact() && !goBack()) history.go(-depth - 1);
  });
}
