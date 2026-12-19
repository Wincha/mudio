import { t } from './i18n/index.ts';
import { startApp } from './ui/app.ts';
import { showHint } from './ui/hint.ts';

startApp().catch((e: Error) => {
  console.error(e);
  showHint(t('audio.failed', { error: e.message }));
});
