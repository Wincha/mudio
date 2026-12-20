/** Lo más corto que puede ser el mando, para poder cogerlo con el dedo. */
const SHORTEST = 48;

/**
 * Barras de desplazamiento para el dedo: las del navegador son un hilo, y en los móviles ni siquiera se pueden
 * coger. Van dentro de `scroll`, pegadas a sus bordes. Devuelve cómo ponerlas al día si cambia lo que hay dentro.
 */
export function addScrollBars(scroll: HTMLElement): () => void {
  scroll.classList.add('wide-bars');
  const update = [bar(scroll, 'x'), bar(scroll, 'y')];
  const refresh = () => { for (const u of update) u(); };
  scroll.addEventListener('scroll', refresh);
  new ResizeObserver(refresh).observe(scroll);
  return refresh;
}

function bar(scroll: HTMLElement, axis: 'x' | 'y'): () => void {
  const across = axis === 'x';
  const el = document.createElement('div');
  el.className = `scroll-bar scroll-${axis}`;
  // Se puede desplazar de otras formas: para un lector de pantalla no añade nada.
  el.setAttribute('aria-hidden', 'true');
  const track = el.appendChild(document.createElement('div'));
  const thumb = track.appendChild(document.createElement('i'));
  scroll.append(el);

  const measure = () => {
    const room = across ? track.clientWidth : track.clientHeight;
    const [whole, seen] = across ? [scroll.scrollWidth, scroll.clientWidth] : [scroll.scrollHeight, scroll.clientHeight];
    const size = Math.min(room, Math.max(SHORTEST, (room * seen) / whole));
    return { most: Math.max(0, whole - seen), size, travel: room - size };
  };
  const refresh = () => {
    scroll.style.setProperty(`--view-${axis}`, `${across ? scroll.clientWidth : scroll.clientHeight}px`);
    const { most, size, travel } = measure();
    el.classList.toggle('whole', most <= 1);
    thumb.style[across ? 'width' : 'height'] = `${size}px`;
    const at = most > 0 ? ((across ? scroll.scrollLeft : scroll.scrollTop) / most) * travel : 0;
    thumb.style.transform = `translate${axis.toUpperCase()}(${at}px)`;
  };

  /** Dónde se ha cogido el mando, desde su principio. */
  let grab: number | undefined;
  const move = (e: PointerEvent) => {
    const { most, travel } = measure();
    if (grab === undefined || travel <= 0) return;
    const box = track.getBoundingClientRect();
    const to = (((across ? e.clientX - box.left : e.clientY - box.top) - grab) / travel) * most;
    if (across) scroll.scrollLeft = to;
    else scroll.scrollTop = to;
  };
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    const box = thumb.getBoundingClientRect();
    const at = across ? e.clientX - box.left : e.clientY - box.top;
    const { size } = measure();
    // Fuera del mando, se pone debajo del dedo.
    grab = at >= 0 && at <= size ? at : size / 2;
    move(e);
  };
  el.onpointermove = (e) => { if (el.hasPointerCapture(e.pointerId)) move(e); };
  el.onlostpointercapture = () => { grab = undefined; };
  return refresh;
}
