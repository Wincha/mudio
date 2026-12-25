import { findWindow } from './window.ts';
import { keyButton } from './dom.ts';

/**
 * Una ventana que cambia cosas a la vista para probarlas: solo «Aceptar» las deja, como un solo paso del historial. Cerrarla de
 * cualquier otra manera, con su equis, con Escape o al abrir otra encima en el móvil, devuelve lo de antes.
 */
export function createTrial(id: string, hold: (on: boolean) => void, restore: () => void) {
  let kept = false;
  const close = () => findWindow(id)?.close();
  hold(true);
  return {
    keep(): void { kept = true; },
    buttons: () => [
      keyButton('cancel', close),
      keyButton('accept', () => {
        kept = true;
        close();
      }, 'key primary'),
    ],
    /** Para el `onClose` de la ventana. Si lo que se edita se ha ido del proyecto, no hay nada que devolver. */
    end(gone: boolean): void {
      if (!kept && !gone) restore();
      hold(false);
    },
  };
}
