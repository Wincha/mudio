const PIXELS_PER_SECOND = 45;
/** Milisegundos quieto en cada extremo, para poder leerlo. */
const REST = 1200;
/** Lo que tiene que coincidir al final de dos textos para tratarlos como el mismo, con otro valor delante. */
const SAME = 20;

let animation: Animation | undefined;
let frame = 0;
/** En pantallas pequeñas el panel tapa la consola: no se queda puesto. */
const STAY = 5000;
let timer = 0;

/** Enseña un texto en el panel de ayuda. Si no cabe, va y vuelve solo. */
export function showHint(text: string): void {
  const el = document.getElementById('hint')!;
  const line = el.firstElementChild as HTMLElement;
  const before = line.textContent;
  clearTimeout(timer);
  el.classList.toggle('shown', text !== '');
  if (text) timer = window.setTimeout(() => el.classList.remove('shown'), STAY);
  if (text === before) return;
  line.textContent = text;
  // Al recorrer el piano roll solo cambia la nota: empezar de cero no dejaría leer el final.
  const going = text.length > SAME && text.slice(-SAME) === before.slice(-SAME) ? animation?.currentTime : undefined;
  cancelAnimationFrame(frame);
  // Se mide una vez por fotograma como mucho: esto se llama sin parar al arrastrar un mando.
  frame = requestAnimationFrame(() => {
    animation?.cancel();
    animation = undefined;
    const { paddingLeft, paddingRight } = getComputedStyle(el);
    const extra = line.offsetWidth - (el.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight));
    if (extra <= 0) return;
    const duration = 2 * REST + (extra / PIXELS_PER_SECOND) * 1000;
    const end = `translateX(${-extra}px)`;
    animation = line.animate([
      { transform: 'none' }, { transform: 'none', offset: REST / duration },
      { transform: end, offset: 1 - REST / duration }, { transform: end },
    ], { duration, iterations: Infinity, direction: 'alternate' });
    if (going) animation.currentTime = going;
  });
}
