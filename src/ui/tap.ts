import { TEMPO_MAX, TEMPO_MIN } from '../core/tempo.ts';
import { tapTempo } from '../core/tempo-detect.ts';
import { t, tag } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { findWindow, openWindow } from './window.ts';

export interface TapHost {
  get(): number;
  set(bpm: number): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
}

/** Marcar el tempo a golpes, con el ratón, el dedo o cualquier tecla. La canción lo va siguiendo. */
export function openTap(host: TapHost): void {
  const opened = findWindow('tap');
  if (opened) return opened.raise();
  let times: number[] = [];
  const before = host.get();
  const value = document.createElement('strong');
  const show = () => { value.textContent = `${host.get()} BPM`; };
  const tap = (at: number) => {
    times = [...times.slice(-31), at / 1000];
    const bpm = tapTempo(times);
    if (bpm !== undefined) host.set(Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(bpm))));
    show();
  };
  const pad = document.createElement('button');
  pad.type = 'button';
  pad.className = 'tap-pad';
  pad.append(value, tag(document.createElement('span'), 'text', 'tap.tip'));
  tag(pad, 'label', 'tap');
  // Al bajar, no al soltar: el golpe es ese.
  pad.onpointerdown = (e) => tap(e.timeStamp);
  pad.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || ['Tab', 'Escape', 'Shift'].includes(e.key)) return;
    // Ni el espacio para la canción ni las letras tocan.
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) tap(e.timeStamp);
  };
  pad.onkeyup = (e) => e.stopPropagation();
  show();
  host.hold(true);
  openWindow({
    id: 'tap', title: () => t('tap'),
    tabs: [{
      id: 'tap', label: () => t('tap'), icon: '',
      createGui: () => div('tab-tap', pad, div('melody-foot',
        keyButton('cancel', () => {
          host.set(before);
          findWindow('tap')?.close();
        }),
        keyButton('accept', () => findWindow('tap')?.close(), 'key primary'))),
    }],
    onClose: () => host.hold(false),
  });
  // El menú que la abre aún tiene que devolver el foco.
  requestAnimationFrame(() => pad.focus());
}
