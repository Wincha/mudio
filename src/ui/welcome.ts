import { TEMPLATES, type TemplateId } from '../core/demos.ts';
import { shortcut, t, tag, type Key } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { forgets } from './install.ts';
import { findWindow, openWindow } from './window.ts';

/** Los atajos, en un solo sitio: `keys` como en `data-keys`; varios, separados por un espacio. */
/** Moverse por una rejilla sin ratón. */
const KEYBOARD = [['← ↑ → ↓', 'shortcuts.cursor'], ['Enter', 'shortcuts.put'], ['Shift+← Shift+→', 'shortcuts.shift'], ['Alt+← Alt+→', 'shortcuts.stretch']] as const;

export const SHORTCUTS: readonly { title: Key; items: readonly (readonly [keys: string, label: Key])[] }[] = [
  { title: 'shortcuts.general', items: [
    ['Space', 'shortcuts.play'], ['Ctrl+Space', 'play.tip'], ['L', 'shortcuts.mode'], ['Alt+R', 'record'], ['Alt+Shift+R', 'record.recover'], ['Ctrl+M', 'metronome'],
    ['Z…M Q…U', 'shortcuts.notes'], ['Esc', 'launcher.stopAll'],
    ['PageDown', 'setlist.nextOrder'], ['PageUp', 'setlist.backOrder'],
    ['Ctrl+Z', 'undo'], ['Ctrl+Y', 'redo'], ['Ctrl+O', 'file.open'], ['Ctrl+S', 'file.save'], ['Ctrl+Shift+S', 'file.saveAs'], ['Ctrl+E', 'export.menu'], ['?', 'shortcuts'],
  ] },
  { title: 'shortcuts.windows', items: [
    ['Alt+F8', 'browser'], ['F8', 'playlist'], ['F6', 'rack'], ['F7', 'roll'], ['F9', 'mixer'], ['F10', 'jam'], ['Ctrl+K', 'graph'],
    ['Ctrl+F6', 'shortcuts.turn'], ['Shift+F10', 'shortcuts.context'], ['← ↑ → ↓', 'shortcuts.steps'], ['Alt+↑ Alt+↓', 'shortcuts.moveChannel'],
    ['−', 'pattern.previous'], ['+', 'pattern.next'], ['F4', 'pattern.new'],
  ] },
  { title: 'launcher', items: [
    ['1…4 Q…R A…F Z…V', 'shortcuts.jam'], ['1…0 Q…P A…L Z…M', 'shortcuts.launcher'], ['Shift+1…8', 'shortcuts.scenes'], ['Alt+R', 'shortcuts.jamRecord'],
  ] },
  { title: 'roll', items: [
    ['Ctrl+A', 'shortcuts.all'], ['Ctrl+C Ctrl+X Ctrl+V', 'shortcuts.clipboard'], ['Supr', 'shortcuts.delete'], ['Shift+↑ Shift+↓', 'shortcuts.semitone'], ['Ctrl+↑ Ctrl+↓', 'shortcuts.octave'],
    ['Ctrl+Q', 'roll.quantize'], ['Ctrl+L', 'roll.legato'], ['Ctrl+G', 'roll.glue'], ['Ctrl+B', 'roll.duplicate'],
    ...KEYBOARD,
  ] },
  { title: 'playlist', items: [
    ['P', 'shortcuts.draw'], ['T', 'shortcuts.mute'], ['C', 'shortcuts.cut'], ['U', 'shortcuts.unique'], ['Ctrl+G', 'playlist.join'],
    ['Ctrl+A', 'shortcuts.all'], ['Ctrl+C Ctrl+X Ctrl+V', 'shortcuts.clipboard'], ['Supr', 'shortcuts.delete'], ['Ctrl+Supr', 'range.remove'], ...KEYBOARD,
  ] },
];

/** La ventana con todos los atajos. Si está abierta, la cierra. */
export function toggleShortcuts(): void {
  const opened = findWindow('shortcuts');
  if (opened) return opened.close();
  openWindow({
    id: 'shortcuts', title: () => t('shortcuts'),
    tabs: [{
      id: 'shortcuts', label: () => t('shortcuts'), icon: '',
      createGui: () => div('shortcuts', ...SHORTCUTS.map(({ title, items }) => {
        const list = document.createElement('dl');
        for (const [keys, label] of items) {
          const name = tag(document.createElement('dt'), 'text', label);
          const all = document.createElement('dd');
          all.append(...keys.split(' ').map((k) => {
            const key = document.createElement('kbd');
            key.textContent = shortcut(k);
            return key;
          }));
          list.append(name, all);
        }
        return div('box', tag(document.createElement('h3'), 'text', title), list);
      })),
    }],
  });
}

export interface WelcomeHost {
  template(id: TemplateId): void;
  /** Enseña las canciones de fábrica. */
  demos(): void;
  /** Se ha elegido, o se ha cerrado: no vuelve a salir sola. */
  done(): void;
}

/** Lo que se ve la primera vez, y desde los ajustes: por dónde empezar. Cerrarla es empezar de cero. */
export function openWelcome({ template, demos, done }: WelcomeHost): void {
  const close = () => findWindow('welcome')?.close();
  const pick = (label: Key, run: () => void) => keyButton(label, () => {
    close();
    run();
  });
  openWindow({
    id: 'welcome', title: () => t('welcome'), onClose: done,
    tabs: [{
      id: 'welcome', label: () => t('welcome'), icon: '',
      createGui: () => div('welcome',
        tag(document.createElement('p'), 'text', 'welcome.start'),
        div('welcome-row', pick('welcome.empty', () => {}), ...TEMPLATES.map((id) => pick(`template.${id}`, () => template(id)))),
        tag(document.createElement('p'), 'text', 'welcome.listen'),
        div('welcome-row', pick('browser.demos', demos)),
        tag(div('dim'), 'text', 'welcome.tip'),
        ...(forgets() ? [tag(div('dim'), 'text', 'install.forgets')] : []),
        div('welcome-row welcome-keys', keyButton('shortcuts', () => toggleShortcuts()))),
    }],
  });
}
