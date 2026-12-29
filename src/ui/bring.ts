import type { Brought } from '../core/bring.ts';
import type { ChannelState, ProjectState } from '../core/project-state.ts';
import { t } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { openPopup } from './popup.ts';

/** Lo que es: su instrumento, un equipo MIDI, un vídeo o un sample. */
const kindOf = (c: ChannelState) => t(c.midi ? 'device' : c.visual ? 'channel.video' : c.synth ? `synth.${c.synth.id}` : 'sample');

/** Pregunta qué canales de otra canción se quieren y con qué. */
export function openBring(name: string, { channels }: ProjectState, x: number, y: number, done: (brought: Brought) => void): void {
  const wanted = new Set<number>();
  const how = { notes: true, effects: true };
  const checks = channels.map((c) => {
    const { el, refresh } = checkButton('bring.all', () => wanted.has(c.id), (on) => {
      if (on) wanted.add(c.id);
      else wanted.delete(c.id);
      paint();
    });
    const label = document.createElement('span');
    label.textContent = c.name;
    const kind = document.createElement('small');
    kind.textContent = kindOf(c);
    el.querySelector('span')!.replaceWith(label, kind);
    return { el, refresh };
  });
  const all = checkButton('bring.all', () => wanted.size === channels.length, (on) => {
    wanted.clear();
    if (on) for (const c of channels) wanted.add(c.id);
    paint();
  });
  const options = (['notes', 'effects'] as const).map((key) => checkButton(`bring.${key}`, () => how[key], (on) => {
    how[key] = on;
    paint();
  }));
  const run = keyButton('bring.run', () => {
    close();
    done({ channels: channels.filter((c) => wanted.has(c.id)).map((c) => c.id), ...how });
  });
  function paint(): void {
    for (const c of [...checks, all, ...options]) c.refresh();
    run.disabled = wanted.size === 0;
  }
  const title = document.createElement('strong');
  title.textContent = t('bring.title', { name });
  const el = div('form bring', title, all.el, div('bring-list', ...checks.map((c) => c.el)), ...options.map((o) => o.el),
    div('bring-end', keyButton('cancel', () => close()), run));
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', title.textContent);
  paint();
  const close = openPopup(el, x, y);
}
