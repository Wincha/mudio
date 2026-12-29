import type { Environment } from '../core/environment.ts';
import type { Midi, MidiPort } from '../core/midi/midi.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { TOUCHES, type Touch } from '../core/midi/live-player.ts';
import type { Control } from './drag-value.ts';
import type { Linking } from './linking.ts';
import { createSelect } from './select.ts';
import { button, make, text } from './settings.ts';

const isApple = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Lo que se ofrece para transportar: una octava arriba y abajo, y dos enteras. */
const SHIFTS = [24, ...Array.from({ length: 25 }, (_, i) => 12 - i), -24];
const signed = (n: number) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));

/** Cuánto se queda encendida la luz de un equipo, en ms. */
const LIGHT = 150;

/** Conectar teclados y equipos MIDI, por cable y por Bluetooth. */
export function createMidiSettings(env: Environment, midi: Midi, linking: Linking, changed: () => void, report: (work: Promise<unknown>) => void): Control {
  const { supports } = midi;
  const list = make('ul', 'midi-list');
  const links = make('ul', 'midi-list');
  const link = button('links.start', linking.start);
  const clock = make('input', '');
  clock.type = 'checkbox';
  clock.onchange = () => {
    env.midi = { ...env.midi, clock: clock.checked };
    changed();
  };
  const touch = createSelect<Touch>('midi.touch', TOUCHES.map((value) => ({ value, label: `midi.touch.${value}` })), () => env.midi.touch, (touch) => {
    env.midi = { ...env.midi, touch };
    changed();
  });
  const transpose = createSelect<number>('midi.transpose', SHIFTS.map((value) => ({ value, label: 'midi.transpose', name: signed(value) })), () => env.midi.transpose, (transpose) => {
    env.midi = { ...env.midi, transpose };
    changed();
  });
  const cable = button('midi.connect', () => report((async () => {
    try {
      await midi.connectCable();
    } catch (e) {
      console.error(e);
      throw new Error(t('midi.refused'));
    }
    env.midi = { ...env.midi, cable: true };
    changed();
  })()));
  const nothing = text('midi.none', 'dim');
  const ready = text('midi.ready', 'dim');
  const search = button('midi.search', () => report((async () => {
    // Elegirlo y conectarlo puede tardar unos segundos.
    search.disabled = true;
    try {
      await midi.connectBluetooth();
    } catch (e) {
      console.error(e);
      // Cerrar la ventana sin elegir ninguno no es un error.
      if (/cancel/i.test((e as Error).message)) return;
      throw new Error(t('midi.bluetooth.failed'));
    } finally {
      search.disabled = false;
    }
  })()));

  const lights = new Map<string, HTMLElement>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  midi.onActivity = (id) => {
    const light = lights.get(id);
    if (!light) return;
    light.classList.add('heard');
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => light.classList.remove('heard'), LIGHT));
  };

  function device(port: MidiPort, waiting: boolean): HTMLElement {
    const name = make('span', `midi-device${waiting ? ' waiting' : ''}`);
    name.textContent = port.name;
    lights.set(port.id, name);
    const row = make('li', '', name);
    if (waiting) row.append(text('midi.waiting', 'warning'));
    if (port.kind === 'bluetooth') {
      const forget = make('button', 'window-button');
      forget.type = 'button';
      forget.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
      const args = { name: port.name };
      tag(tag(forget, 'label', 'midi.forget', args), 'title', 'midi.forget', args);
      forget.onclick = () => midi.forget(port.id);
      row.append(forget);
    }
    return row;
  }

  function refresh(): void {
    cable.hidden = midi.cable;
    nothing.hidden = !midi.cable || midi.inputs.some((i) => i.kind === 'cable');
    ready.hidden = !midi.cable || !nothing.hidden;
    lights.clear();
    const rows = [...midi.inputs.map((p) => device(p, false)), ...midi.reconnecting.map((p) => device(p, true))];
    list.replaceChildren(...rows);
    list.hidden = rows.length === 0;
    clock.checked = env.midi.clock;
    touch.refresh();
    transpose.refresh();
    const linked = linking.rows();
    links.replaceChildren(...linked);
    links.hidden = linked.length === 0;
    link.disabled = midi.inputs.length === 0;
  }

  const row = (label: Key, ...controls: HTMLElement[]) => make('div', 'audio-row', text(label), make('div', 'line', ...controls));
  // Sin conexión segura, el navegador lo esconde todo.
  const why = (other: Key): Key => (!isSecureContext ? 'midi.insecure' : isApple() ? 'midi.apple' : other);
  return {
    el: make('section', 'box midi', make('h3', '', text('midi')), text('midi.tip', 'dim'),
      row('midi.cable', ...(supports.cable ? [cable, nothing, ready] : [text(why('midi.cable.no'), 'dim')])),
      row('midi.bluetooth', ...(supports.bluetooth ? [search] : [text(why('midi.bluetooth.no'), 'dim')])), list,
      ...(supports.cable || supports.bluetooth ? [row('midi.touch', touch.el), row('midi.transpose', transpose.el, text('midi.transpose.tip', 'dim')), make('label', 'line midi-clock', clock, text('midi.clock')), row('links', link, text('links.tip', 'dim')), links] : [])),
    refresh,
  };
}
