import { hex, readEvent, type MidiLog, type Traffic } from '../core/midi/log.ts';
import { t, type Key } from '../i18n/index.ts';
import { checkButton } from './dom.ts';
import type { Control } from './drag-value.ts';
import { saveAs } from './files.ts';
import { showDone } from './hint.ts';
import { createSelect, type Choice } from './select.ts';
import { button, make, text } from './settings.ts';

/** Los que se ven. En el archivo van todos los que haya. */
const SHOWN = 200;
/** Cada cuánto se vuelve a pintar como mucho, en ms: con el reloj llegan cientos por segundo. */
const EVERY = 80;

/** El registro de todo lo que entra y sale por los equipos MIDI. */
export function createMidiLog(log: MidiLog, report: (work: Promise<unknown>) => void): Control {
  let way: 'all' | 'in' | 'out' = 'all';
  let device = '';
  const wanted = (m: Traffic) => (way === 'all' || m.out === (way === 'out')) && (!device || m.name === device);
  const at = (time: number) => {
    const date = new Date(performance.timeOrigin + time);
    return `${date.toLocaleTimeString('en-GB')}.${String(date.getMilliseconds()).padStart(3, '0')}`;
  };
  const cells = (m: Traffic) => {
    const { kind, channel, value } = readEvent(m.data);
    return [at(m.time), t(m.out ? 'midi.log.out' : 'midi.log.in'), m.name, channel === undefined ? '' : String(channel), t(`midi.event.${kind}`), value, hex(m.data.slice(0, 24))];
  };

  const ways = createSelect('midi.log.way', ([['all', 'midi.log.all'], ['in', 'midi.log.in'], ['out', 'midi.log.out']] as const).map(([value, label]): Choice<typeof way> => ({ value, label })), () => way, (value) => {
    way = value;
    refresh();
  });
  const names: Choice<string>[] = [];
  const devices = createSelect('midi.log.device', names, () => device, (value) => {
    device = value;
    refresh();
  });
  const pulses = checkButton('midi.log.pulses', () => log.pulses, (on) => {
    log.pulses = on;
    refresh();
  });
  const pause = checkButton('midi.log.pause', () => log.paused, (on) => {
    log.paused = on;
    refresh();
  });
  const save = button('midi.log.save', () => report(saveAs({ name: () => t('midi.log'), extension: '.txt', type: 'text/plain' }, 'midi',
    Promise.resolve(new Blob([log.last(Infinity, wanted).map((m) => cells(m).join('\t')).join('\n')], { type: 'text/plain' })))
    .then((file) => showDone(t('file.saved', { file })))));
  const rows = make('tbody', '');
  const head = make('tr', '', ...(['time', 'way', 'device', 'channel', 'event', 'value', 'bytes'] as const).map((k) => text(`midi.log.${k}` as Key)).map((el) => make('th', '', el)));
  const list = make('div', 'midi-log', make('table', '', make('thead', '', head), rows));
  list.tabIndex = 0;
  const nothing = text('midi.log.none', 'dim');

  let waiting = false;
  function paint(): void {
    waiting = false;
    if (!el.checkVisibility()) return;
    // Si se ha subido a mirar algo, no se mueve.
    const below = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
    const found = log.last(SHOWN, wanted);
    rows.replaceChildren(...found.map((m) => make('tr', m.out ? 'sent' : '', ...cells(m).map((c) => {
      const td = make('td', '');
      td.textContent = c;
      return td;
    }))));
    nothing.hidden = found.length > 0;
    list.hidden = found.length === 0;
    if (below) list.scrollTop = list.scrollHeight;
  }
  log.onAdd = () => {
    if (waiting) return;
    waiting = true;
    setTimeout(paint, EVERY);
  };
  function refresh(): void {
    names.splice(0, Infinity, { value: '', label: 'midi.log.all' }, ...log.names.map((name): Choice<string> => ({ value: name, label: 'midi.log.device', name })));
    devices.refresh();
    ways.refresh();
    pulses.refresh();
    pause.refresh();
    // Al abrirse todavía no está en la página.
    requestAnimationFrame(paint);
  }
  const el = make('section', 'box log', make('h3', '', text('midi.log')), text('midi.log.tip', 'dim'),
    make('div', 'line', ways.el, devices.el, button('midi.log.clear', () => log.clear()), save),
    make('div', 'line', pause.el, pulses.el), nothing, list);
  return { el, refresh };
}
