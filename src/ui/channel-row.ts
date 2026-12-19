import type { Channel } from '../core/channel.ts';
import { muteLed, panKnob, trackLcd, volumeKnob } from './channel-controls.ts';

export interface ChannelRow {
  el: HTMLElement;
  setSelected(selected: boolean): void;
  /** Marca el paso que suena, o ninguno con -1. */
  setNow(step: number): void;
}

export interface RowEvents {
  select(): void;
  /** Pulsación en el nombre: abre o cierra la ventana del canal. */
  open(): void;
  drop(file: File): void;
  hint(text: string): void;
}

function button(className: string, label?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  if (label) b.setAttribute('aria-label', label);
  return b;
}

const isOn = (b: Element) => b.getAttribute('aria-pressed') === 'true';
const setOn = (b: Element, on: boolean) => b.setAttribute('aria-pressed', String(on));

/** Fila de canal del rack. */
export function createChannelRow(channel: Channel, events: RowEvents): ChannelRow {
  const { hint } = events;
  const el = document.createElement('div');
  el.className = 'channel';
  el.setAttribute('role', 'group');

  const controls = [muteLed(channel), panKnob(channel, hint), volumeKnob(channel, hint), trackLcd(channel, hint, 'track')];

  const name = button('name key');
  const select = button('select', 'Seleccionar canal');
  name.onclick = events.open;
  select.onclick = events.select;
  const refresh = () => {
    for (const c of controls) c.refresh();
    name.textContent = name.title = channel.name;
    el.setAttribute('aria-label', channel.name);
  };
  refresh();
  channel.onChange(refresh);

  const steps = document.createElement('div');
  steps.className = 'steps';
  const buttons = channel.steps.map((on, i) => {
    const b = button('step', `Paso ${i + 1}`);
    setOn(b, on);
    return b;
  });
  steps.append(...buttons);
  const set = (b: HTMLButtonElement, on: boolean) => {
    if (isOn(b) === on) return;
    channel.setStep(buttons.indexOf(b), on);
    setOn(b, on);
  };
  const target = (e: Event) => (e.target as Element).closest<HTMLButtonElement>('.step');
  // El primer paso decide si el trazo enciende o apaga; el botón derecho siempre apaga.
  let paint: boolean | undefined;
  steps.onpointerdown = (e) => {
    const b = target(e);
    if (!b || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault();
    // En táctil el navegador captura el puntero, y el trazo no pasaría a los demás pasos.
    if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);
    paint = e.button === 0 && !isOn(b);
    set(b, paint);
  };
  steps.onpointerover = (e) => {
    if (e.buttons === 0) paint = undefined;
    const b = target(e);
    if (b && paint !== undefined) set(b, paint);
  };
  steps.oncontextmenu = (e) => e.preventDefault();
  // `detail` 0: pulsado con Intro, no con el ratón.
  steps.onclick = (e) => {
    const b = target(e);
    if (b && e.detail === 0) set(b, !isOn(b));
  };

  el.ondragover = (e) => {
    e.preventDefault();
    el.classList.add('drop');
  };
  el.ondragleave = () => el.classList.remove('drop');
  el.ondrop = (e) => {
    e.preventDefault();
    el.classList.remove('drop');
    const file = e.dataTransfer?.files[0];
    if (file) events.drop(file);
  };

  el.append(...controls.map((c) => c.el), name, select, steps);
  let now = -1;
  return {
    el,
    setSelected(selected) {
      el.classList.toggle('selected', selected);
      setOn(select, selected);
    },
    setNow(step) {
      if (step === now) return;
      buttons[now]?.classList.remove('now');
      buttons[step]?.classList.add('now');
      now = step;
    },
  };
}
