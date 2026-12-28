import type { Midi } from '../core/midi/midi.ts';
import { isPulse, type Traffic } from '../core/midi/log.ts';

/** Lo que se queda encendida una luz, en ms. */
const LIGHT = 110;

/** El logotipo de la consola, con una luz para lo que entra y otra para lo que sale. Solo se ve con algún equipo conectado. */
export function createMidiLight(el: HTMLButtonElement, midi: Midi, open: () => void) {
  const lamps = [...el.querySelectorAll('i')];
  const timers: (ReturnType<typeof setTimeout> | undefined)[] = [];
  el.onclick = open;
  return {
    refresh() { el.hidden = midi.inputs.length + midi.outputs.length === 0; },
    /** El reloj no cuenta: la dejaría encendida sin parar. */
    see({ out, data }: Traffic) {
      if (isPulse(data)) return;
      const i = Number(out);
      if (timers[i] === undefined) lamps[i].classList.add('lit');
      else clearTimeout(timers[i]);
      timers[i] = setTimeout(() => {
        timers[i] = undefined;
        lamps[i].classList.remove('lit');
      }, LIGHT);
    },
  };
}
