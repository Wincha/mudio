import { accept, isCurrent } from '../core/agreement.ts';
import { saveEnvironment, type Environment } from '../core/environment.ts';
import { language, setLanguage } from '../i18n/index.ts';
import { button, languageSelect, make, text } from './settings.ts';

/**
 * No termina hasta que se acepta el acuerdo de uso. La aplicación se monta después: quitar este
 * aviso de la página no sirve para usarla, porque detrás todavía no hay nada.
 */
/** Contesta si es la primera vez que se acepta. */
export async function askAgreement(env: Environment): Promise<boolean> {
  if (isCurrent(env.agreement)) return false;
  const first = !env.agreement;
  const behind = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement);
  for (const el of behind) el.inert = true;
  const dialog = make('div', 'agreement');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'agreement-title');
  dialog.tabIndex = -1;
  const title = make('h2', '', text('agreement'));
  title.id = 'agreement-title';
  const accepted = new Promise<void>((resolve) => {
    dialog.append(
      make('div', 'agreement-head', title, languageSelect(env, (code) => void setLanguage(code)).el),
      make('p', '', text('agreement.music')),
      make('p', '', text('agreement.samples')),
      make('p', '', text('agreement.warranty')),
      make('p', 'dim', text('agreement.record')),
      make('div', 'agreement-foot', repository(), text('agreement.needed', 'dim'), button('agreement.accept', resolve)));
  });
  const cover = make('div', 'cover', dialog);
  document.body.append(cover);
  // El foco va al texto, no al botón: que no se acepte por pulsar una tecla de paso.
  dialog.focus();
  await accepted;
  env.agreement = accept(language());
  cover.remove();
  for (const el of behind) el.inert = false;
  // Si el navegador no deja guardar, se puede trabajar; volverá a preguntar la próxima vez.
  await saveEnvironment(env).catch(console.error);
  return first;
}

/** Enlace al código, la licencia y las instrucciones. */
export function repository(): HTMLAnchorElement {
  const a = make('a', '', text('about.link'));
  a.href = 'https://github.com/Wincha/mudio';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
