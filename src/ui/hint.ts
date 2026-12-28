import { tag } from '../i18n/index.ts';
import { say } from './keyboard.ts';

const PIXELS_PER_SECOND = 45;
/** Milisegundos quieto en cada extremo, para poder leerlo. */
const REST = 1200;
/** Las veces que va y vuelve: moverse sin parar gasta, aunque solo sea eso. */
const ROUNDS = 3;
/** Lo que tiene que coincidir al final de dos textos para tratarlos como el mismo, con otro valor delante. */
const SAME = 20;

let animation: Animation | undefined;
let frame = 0;
/** En pantallas pequeñas el panel tapa la consola: no se queda puesto. */
const STAY = 5000;
let timer = 0;

/** Enseña un texto en el panel de ayuda. Si no cabe, va y vuelve solo. `short`, lo que hay que hacer si no cabe. */
export function showHint(text: string, short?: () => void): void {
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
    short?.();
    // Con el movimiento reducido se queda quieto: entero está en el título.
    el.title = matchMedia('(prefers-reduced-motion: reduce)').matches ? text : '';
    if (el.title) return;
    const duration = 2 * REST + (extra / PIXELS_PER_SECOND) * 1000;
    const end = `translateX(${-extra}px)`;
    animation = line.animate([
      { transform: 'none' }, { transform: 'none', offset: REST / duration },
      { transform: end, offset: 1 - REST / duration }, { transform: end },
    ], { duration, iterations: 2 * ROUNDS, direction: 'alternate' });
    if (going) animation.currentTime = going;
  });
}

/** Lo que se queda a la vista un error, en milisegundos. */
const ERROR_STAYS = 12000;
let notice: HTMLElement | undefined;
let leaving = 0;
/** Pone un aviso, que sustituye al que hubiera. Contesta cómo quitarlo. */
function notify(text: string, ...more: HTMLElement[]): () => void {
  if (!notice) {
    notice = document.createElement('div');
    notice.className = 'notice';
    // Ya puesto en la página: así los lectores de pantalla dicen lo que entre después.
    notice.setAttribute('role', 'alert');
    document.body.append(notice);
  }
  const box = notice;
  const line = document.createElement('span');
  line.textContent = text;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'window-button';
  close.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
  tag(close, 'label', 'close');
  clearTimeout(leaving);
  const gone = () => {
    clearTimeout(leaving);
    box.replaceChildren();
  };
  close.onclick = gone;
  box.replaceChildren(line, ...more, close);
  return gone;
}

/** Dice que algo ha salido mal. Va aparte de la ayuda, que cambia con solo mover el ratón, y se queda hasta que se cierra o pasa un rato. */
export function showError(text: string): void {
  showHint(text);
  leaving = window.setTimeout(notify(text), ERROR_STAYS);
}

/** Cuenta cómo ha acabado algo que se ha pedido. Si no cabe entero en la ayuda, sale también en un aviso, el tiempo de leerlo. */
export function showDone(text: string): void {
  let noticed = false;
  showHint(text, () => {
    noticed = true;
    const gone = notify(text);
    leaving = window.setTimeout(gone, 3000 + 60 * text.length);
  });
  // El aviso ya lo lee el lector de pantalla; la ayuda, no. Se sabe cuál es después de medirla.
  requestAnimationFrame(() => { if (!noticed) say(text); });
}

/** Algo que se ofrece, sin prisa: se queda hasta que se elige o se cierra. */
export function showNotice(text: string, action: string, run: () => void): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'key';
  button.textContent = action;
  const gone = notify(text, button);
  button.onclick = () => {
    gone();
    run();
  };
}
