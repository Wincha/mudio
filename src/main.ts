import { t } from './i18n/index.ts';
import { startApp } from './ui/app.ts';
import { showHint } from './ui/hint.ts';

startApp().catch((e: Error) => {
  console.error(e);
  // Si ha fallado antes de tener el tema, la página sigue escondida.
  document.documentElement.dataset.scheme ??= 'dark';
  showHint(t('audio.failed', { error: e.message }));
});
