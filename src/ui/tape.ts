import type { Mixer } from '../core/mixer.ts';
import type { ProjectInfo } from '../core/project-state.ts';
import { WavTape } from '../core/wav.ts';
import { clockText } from '../core/console.ts';
import { t, tag } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { download } from './files.ts';
import { showRow } from './jobs.ts';

export interface TapeHost {
  mixer: Mixer;
  sampleRate: number;
  /** Cómo se llama la canción, y su información. */
  name(): string;
  info(): ProjectInfo;
  hint(text: string): void;
  report(work: Promise<void>): void;
  /** Ha empezado o ha acabado. */
  changed(): void;
}

/** Grabar a un archivo lo que se oye, hasta que se pare. */
export function createTape({ mixer, sampleRate, name, info, hint, report, changed }: TapeHost) {
  let running: { tape: WavTape; stop(): Promise<void>; hide(): void } | undefined;
  async function end({ tape, stop, hide }: NonNullable<typeof running>): Promise<void> {
    running = undefined;
    hide();
    changed();
    await stop();
    const file = `${name() || t('file.untitled')}.wav`;
    await download(tape.finish(sampleRate, info()), file.replace(/[\\/:*?"<>|]/g, '_'));
    hint(t('record.tape.saved', { file, seconds: Math.round(tape.frames / sampleRate) }));
  }
  function toggle(): void {
    if (running) return report(end(running));
    const tape = new WavTape();
    // Sigue aunque se pare la música: el tiempo a la vista, y cómo guardarlo, lo recuerdan.
    const time = document.createElement('time');
    const show = () => {
      const now = clockText(Math.floor(tape.frames / sampleRate)).time;
      if (time.textContent !== now) time.textContent = now;
    };
    // Que un lector de pantalla no lo diga cada segundo.
    time.setAttribute('role', 'timer');
    time.setAttribute('aria-live', 'off');
    show();
    const stop = mixer.tape((sides) => {
      tape.push(sides);
      show();
    });
    running = { tape, stop, hide: showRow(div('tape', tag(document.createElement('span'), 'text', 'record.tape.now'), time), keyButton('record.tape.save', toggle)) };
    changed();
  }
  return {
    get on() { return running !== undefined; },
    toggle,
  };
}
