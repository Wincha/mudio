import { typedValue } from '../core/typed-value.ts';
import { t } from '../i18n/index.ts';
import { titleOf, type ValueOptions } from './drag-value.ts';
import { openName } from './forms.ts';
import { openMenu } from './popup.ts';

/** Lo que se puede hacer con un mando que tiene identificador. */
export interface KnobActions {
  /** Le pone un clip de automatización, listo para dibujar. */
  automate(id: string): void;
  /** Espera a que se mueva uno de un equipo MIDI para enlazarlo con él. */
  link(id: string): void;
  linked(id: string): boolean;
  unlink(id: string): void;
}

let actions: KnobActions | undefined;
/** A partir de aquí, el menú de los mandos ofrece también esto. */
export function connectKnobMenu(to: KnobActions): void { actions = to; }

/** Pide el valor escrito, como se lee en el mando. */
export function typeValue(o: ValueOptions, set: (value: number) => void, x: number, y: number): void {
  const read = (text: string) => typedValue(text, o, o.get());
  openName(o.format(o.get()), t('accept'), x, y, (text) => set(read(text)!),
    (text) => (read(text) === undefined ? t('knob.unknown', { text }) : undefined),
    t('knob.range', { name: titleOf(o), min: o.format(o.min), max: o.format(o.max) }));
}

/** Lo que se puede hacer con un mando: escribir su valor, devolverlo a otro, automatizarlo o enlazarlo. */
export function knobMenu(o: ValueOptions, set: (value: number) => void, x: number, y: number): void {
  const id = o.target?.();
  const preset = o.preset?.();
  openMenu(x, y, `${titleOf(o)}: ${o.format(o.get())}`, [[
    [
      { label: t('knob.type'), shortcut: '↵', run: () => typeValue(o, set, x, y) },
      ...(preset === undefined ? [] : [{ label: t('knob.preset', { value: o.format(preset) }), run: () => set(preset) }]),
      { label: t('knob.reset', { value: o.format(o.reset) }), run: () => set(o.reset) },
    ],
    ...(id === undefined || !actions ? [] : [[
      { label: t('knob.automate'), run: () => actions?.automate(id) },
      actions.linked(id) ? { label: t('links.unlink'), run: () => actions?.unlink(id) } : { label: t('knob.link'), run: () => actions?.link(id) },
    ]]),
  ]], true);
}
