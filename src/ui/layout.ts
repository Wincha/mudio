/**
 * Disposición de la pantalla. Sin valor, ventanas sueltas sobre el espacio de trabajo. En las demás
 * se ve una cosa cada vez, con pestañas: `tall`, teléfono en vertical; `short`, apaisado; `wide`,
 * lo que queda entre medias, como una tablet en vertical.
 */
export type Layout = 'tall' | 'wide' | 'short' | undefined;

// Por debajo de 960 px no cabe la consola ni compactada.
const narrow = matchMedia('(max-width: 959px)');
const phone = matchMedia('(max-width: 599px)');
// El teclado en pantalla también quita altura: en vertical no cuenta.
const low = matchMedia('(max-height: 500px) and (min-width: 560px)');
const touch = matchMedia('(pointer: coarse)');

const listeners = new Set<() => void>();
let current: Layout;

function update(): void {
  const compact = narrow.matches || (low.matches && touch.matches);
  // Lo que se pulsa, más grande (touch.css): con el dedo, también con sitio para ventanas, y en una pantalla pequeña.
  document.documentElement.toggleAttribute('data-touch', compact || touch.matches);
  const next: Layout = !compact ? undefined : low.matches ? 'short' : phone.matches ? 'tall' : 'wide';
  if (next === current) return;
  current = next;
  // Los estilos se guían por esto, para que el criterio esté en un solo sitio.
  if (next) document.documentElement.dataset.compact = next;
  else delete document.documentElement.dataset.compact;
  for (const listener of listeners) listener();
}
for (const query of [narrow, phone, low, touch]) query.addEventListener('change', update);
update();

/** Si se ve una cosa cada vez, en lugar de ventanas sueltas. */
export const isCompact = () => current !== undefined;
/** Si se maneja con el dedo. */
export const isTouch = () => touch.matches;
export const onLayout = (listener: () => void) => void listeners.add(listener);
