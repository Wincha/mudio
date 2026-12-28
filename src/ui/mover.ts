/** Lleva un elemento entre dos posturas. */
export interface Mover {
  /** De 0, la primera, a 1. */
  to(at: number): void;
  /** Lo deja como diga su estilo, sin gastar nada. */
  rest(): void;
}

const LONG = 1e6;

/**
 * Para lo que se mueve sin parar al reproducir. Escribir `transform` en cada fotograma, aunque el elemento tenga su capa, hace
 * que el navegador vuelva a repartir en capas la página entera; a una animación en pausa se le cambia la hora, y eso no. En un
 * equipo lento es la mitad de lo que cuesta un fotograma.
 */
export function createMover(el: HTMLElement, from: string, to: string): Mover {
  let animation: Animation | undefined;
  let shown: number | undefined;
  return {
    to(at) {
      if (at === shown) return;
      shown = at;
      if (!animation) {
        animation = el.animate([{ transform: from }, { transform: to }], { duration: LONG, fill: 'both' });
        animation.pause();
      }
      animation.currentTime = at * LONG;
    },
    rest() {
      animation?.cancel();
      animation = shown = undefined;
    },
  };
}
