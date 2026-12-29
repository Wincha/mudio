import type { Channel } from '../core/channel.ts';
import { isRoll, stepOf, STEPS } from '../core/notes.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { flash } from './flash.ts';
import { isLight } from './forms.ts';
import { moveIn, oneStop } from './keyboard.ts';
import { isMod } from './keys.ts';
import { isCompact } from './layout.ts';
import { onMenu } from './long-press.ts';
import { preview } from './playlist.ts';
import { dropMidi } from './midi-notes.ts';
import { dropSound, type Sound } from './sound-drag.ts';
import { muteLed, panKnob, trackLcd, volumeKnob } from './channel-controls.ts';

export interface ChannelRow {
  el: HTMLElement;
  setSelected(selected: boolean): void;
  /** Está marcado: lo que se haga en él vale para todos los marcados. */
  setMarked(marked: boolean): void;
  /** Cambia los pasos a la vista: 16 desde este, que es múltiplo de 4. */
  scrollTo(first: number): void;
  /** Marca el paso que suena, o ninguno con -1. */
  setNow(step: number): void;
  /** Cuántos pasos se ven. */
  setVisible(count: number): void;
  /** Enciende un instante el piloto: el canal acaba de sonar. */
  flash(): void;
  /** Abre el menú del canal. */
  menu(x: number, y: number): void;
}

export interface RowEvents {
  select(): void;
  /** Si ese clic era para marcarlo, con otros. */
  marks(e: MouseEvent): boolean;
  /** Lo marca, o lo quita de los marcados. */
  mark(): void;
  /** A quién le toca lo que se haga en este. */
  together(): Channel[];
  /** Escucha solo este. */
  solo(): void;
  /** Pulsación en el nombre: abre o cierra la ventana del canal. */
  open(): void;
  menu(x: number, y: number): void;
  openRoll(): void;
  /** Lo lleva a la fila que haya a esa altura de la pantalla. */
  drag(y: number): void;
  drop(sound: Sound): void;
  /** Un archivo MIDI soltado encima, y dónde. */
  dropMidi(file: File, x: number, y: number): void;
  hint(text: string): void;
  /** La duración fijada del patrón, si la tiene: los pasos de después no suenan. */
  fixed(): number | undefined;
}

function button(className: string, label?: Key): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  if (label) tag(b, 'label', label);
  return b;
}

const isOn = (b: Element) => b.getAttribute('aria-pressed') === 'true';
const setOn = (b: Element, on: boolean) => b.setAttribute('aria-pressed', String(on));

/** Fila de un canal en el rack. */
export function createChannelRow(channel: Channel, events: RowEvents): ChannelRow {
  const { hint } = events;
  const el = document.createElement('div');
  el.className = 'channel';
  el.setAttribute('role', 'group');

  const controls = [muteLed(channel, events.together), panKnob(channel, hint), volumeKnob(channel, hint, undefined, events.together), trackLcd(channel, hint, 'track', events.together)];
  onMenu(controls[0].el, events.solo);

  const name = button('name key');
  const select = button('select', 'channel.select');
  // Arrastrado con el ratón, cambia de sitio. Con el dedo, ahí se desplaza la lista: va por su menú.
  let held: number | undefined;
  let dragged = false;
  name.addEventListener('pointerdown', (e) => {
    dragged = false;
    held = e.button === 0 && e.pointerType === 'mouse' ? e.clientY : undefined;
  });
  name.addEventListener('pointermove', (e) => {
    if (held === undefined || (!dragged && Math.abs(e.clientY - held) < 6)) return;
    if (!dragged) {
      dragged = true;
      name.setPointerCapture(e.pointerId);
      el.classList.add('moving');
    }
    events.drag(e.clientY);
    // Al cambiarlo de sitio en la página se suelta.
    if (!name.hasPointerCapture(e.pointerId)) name.setPointerCapture(e.pointerId);
  });
  const drop = () => {
    held = undefined;
    el.classList.remove('moving');
  };
  name.addEventListener('pointerup', drop);
  name.addEventListener('pointercancel', drop);
  name.onclick = (e) => {
    if (!dragged) return void (events.marks(e) || events.open());
    dragged = false;
  };
  onMenu(name, (x, y) => events.menu(x, y));
  select.onclick = (e) => { if (!events.marks(e)) events.select(); };
  onMenu(select, events.mark);
  const refresh = () => {
    for (const c of controls) c.refresh();
    name.textContent = name.title = channel.name;
    el.setAttribute('aria-label', channel.name);
    name.classList.toggle('tinted', channel.color !== undefined);
    name.classList.toggle('light', channel.color !== undefined && isLight(channel.color));
    name.style.setProperty('--tint', channel.color ?? '');
    // Con notas que duran, los botones no las representan: se enseña su dibujo.
    const roll = isRoll(channel.notes);
    steps.hidden = roll;
    overview.hidden = !roll;
    if (roll) overview.replaceChildren(preview([channel.notes], [{ at: 0, from: first, length: buttons.length }], buttons.length));
    if (channel.color) el.style.setProperty('--c', channel.color);
    else el.style.removeProperty('--c');
    const levels = new Map(channel.notes.map((n) => [stepOf(n), n.velocity]));
    const fixed = events.fixed();
    buttons.forEach((b, i) => {
      b.classList.toggle('outside', fixed !== undefined && first + i >= fixed);
      const level = levels.get(first + i);
      setOn(b, level !== undefined);
      b.style.setProperty('--level', String(level ?? 0));
    });
  };

  const steps = document.createElement('div');
  steps.className = 'steps';
  const overview = button('overview', 'roll.open');
  overview.onclick = events.openRoll;
  const cell = document.createElement('div');
  cell.className = 'steps-cell';
  // El compás con el que empieza la vista y, si lo hay, la línea donde empieza el siguiente.
  const number = document.createElement('span');
  number.className = 'bar-number';
  cell.append(steps, overview, number);
  /** Una por cada compás que empieza a la vista. */
  const lines: HTMLElement[] = [];
  let now = -1;
  let first = 0;
  const buttons: HTMLButtonElement[] = [];
  const scrollTo = (next: number) => {
    first = next;
    const bar = Math.floor(first / STEPS) + 1;
    number.textContent = String(bar);
    number.classList.toggle('first', bar === 1);
    const starts = [];
    for (let at = STEPS - first % STEPS; at < buttons.length; at += STEPS) starts.push(at);
    while (lines.length > starts.length) lines.pop()!.remove();
    starts.forEach((from, i) => {
      if (!lines[i]) {
        lines[i] = document.createElement('div');
        lines[i].className = 'bar-line';
        const next = document.createElement('span');
        next.className = 'bar-number';
        lines[i].append(next);
        cell.append(lines[i]);
      }
      lines[i].firstElementChild!.textContent = String(bar + i + 1);
      lines[i].style.setProperty('--from', String(from));
      lines[i].dataset.from = String(from);
    });
    buttons.forEach((b, i) => {
      tag(b, 'label', 'step', { n: first + i + 1 });
      b.classList.toggle('now', first + i === now);
    });
    refresh();
  };
  channel.onChange(refresh);
  const set = (b: HTMLButtonElement, on: boolean) => {
    if (isOn(b) === on) return;
    channel.setStep(first + buttons.indexOf(b), on);
  };
  const target = (e: Event) => (e.target as Element).closest<HTMLButtonElement>('.step');
  // El primer paso decide si el trazo enciende o apaga; el botón derecho siempre apaga.
  let paint: boolean | undefined;
  // Con el dedo no se cambia nada hasta saber que no está desplazando el rack.
  let pending: HTMLButtonElement | undefined;
  const settle = () => {
    if (pending && paint !== undefined) set(pending, paint);
    pending = undefined;
  };
  steps.onpointerdown = (e) => {
    const b = target(e);
    if (!b || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault();
    // En táctil el navegador captura el puntero, y el trazo no pasaría a los demás pasos.
    if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);
    paint = e.button === 0 && !isOn(b);
    if (e.pointerType === 'touch') pending = b;
    else set(b, paint);
  };
  steps.addEventListener('pointerup', settle);
  steps.addEventListener('pointercancel', () => { pending = undefined; });
  // Con el dedo, el siguiente toque entra en el paso antes de pulsarlo: no puede seguir el trazo anterior.
  for (const type of ['pointerup', 'pointercancel']) steps.addEventListener(type, () => { paint = undefined; });
  steps.onpointerover = (e) => {
    if (e.buttons === 0) paint = undefined;
    const b = target(e);
    if (!b || paint === undefined || b === pending) return;
    settle();
    set(b, paint);
  };
  steps.oncontextmenu = (e) => e.preventDefault();
  // `detail` 0: pulsado con Intro, no con el ratón.
  steps.onclick = (e) => {
    const b = target(e);
    if (b && e.detail === 0) set(b, !isOn(b));
  };

  // Para el tabulador, los pasos son uno solo: dentro se va con las flechas, y arriba y abajo cambian de canal.
  let stop: HTMLButtonElement | undefined;
  steps.addEventListener('focusin', (e) => {
    stop = target(e) ?? undefined;
    oneStop(buttons, stop);
  });
  cell.onkeydown = (e) => {
    const at = buttons.indexOf(target(e) as HTMLButtonElement);
    const row = { ArrowUp: el.previousElementSibling, ArrowDown: el.nextElementSibling }[e.key];
    if (row !== undefined && moveIn(e, 0, 1, 'ArrowUp', 'ArrowDown') !== undefined) {
      e.preventDefault();
      // El mismo paso o, si ese canal tiene notas, su dibujo.
      const there = [...row?.querySelectorAll<HTMLElement>('.steps:not([hidden]) .step, .overview:not([hidden])') ?? []];
      return (there[at] ?? there[0])?.focus();
    }
    const to = at < 0 ? undefined : moveIn(e, at, buttons.length, 'ArrowLeft', 'ArrowRight');
    if (to === undefined) return;
    e.preventDefault();
    buttons[to].focus();
  };

  // Con una cosa a la vista cada vez, lo que se toca es lo que se edita en las otras pantallas.
  el.addEventListener('click', (e) => { if (isCompact() && !e.shiftKey && !isMod(e)) events.select(); }, true);

  if (!channel.visual) dropMidi(el, events.dropMidi);
  dropSound(el, events.drop);

  el.append(...controls.map((c) => c.el), name, select, cell);
  // La luz, aparte y solo con opacidad: cambiar el color del botón obligaría a repintar cada canal.
  const pilot = select.appendChild(document.createElement('i'));
  pilot.className = 'pilot';
  const light = () => flash(pilot);
  channel.onLiveNote = light;
  const setVisible = (count: number) => {
    if (count === buttons.length) return;
    while (buttons.length > count) buttons.pop()!.remove();
    while (buttons.length < count) steps.appendChild(buttons[buttons.push(button('step')) - 1]);
    oneStop(buttons, stop);
    scrollTo(first);
  };
  setVisible(STEPS);
  return {
    scrollTo, setVisible,
    flash: light,
    menu: (x, y) => events.menu(x, y),
    el,
    setSelected(selected) {
      el.classList.toggle('selected', selected);
      setOn(select, selected);
    },
    setMarked(marked) {
      el.classList.toggle('marked', marked);
      if (marked) name.setAttribute('aria-description', t('rack.isMarked'));
      else name.removeAttribute('aria-description');
    },
    setNow(step) {
      if (step === now) return;
      buttons[now - first]?.classList.remove('now');
      buttons[step - first]?.classList.add('now');
      now = step;
    },
  };
}
