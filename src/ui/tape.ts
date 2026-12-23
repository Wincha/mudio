import type { Mixer } from '../core/mixer.ts';
import type { ProjectInfo } from '../core/project-state.ts';
import { WavTape } from '../core/wav.ts';
import { t } from '../i18n/index.ts';
import { download } from './files.ts';

export interface TapeHost {
  mixer: Mixer;
  sampleRate: number;
  /** Cómo se llama la canción, y su información. */
  name(): string;
  info(): ProjectInfo;
  hint(text: string): void;
  report(work: Promise<void>): void;
}

/** Grabar a un archivo lo que se oye, hasta que se pare. */
export function createTape({ mixer, sampleRate, name, info, hint, report }: TapeHost) {
  let running: { tape: WavTape; stop(): Promise<void> } | undefined;
  async function end({ tape, stop }: NonNullable<typeof running>): Promise<void> {
    running = undefined;
    await stop();
    const file = `${name() || t('file.untitled')}.wav`;
    download(tape.finish(sampleRate, info()), file.replace(/[\\/:*?"<>|]/g, '_'));
    hint(t('record.tape.saved', { file, seconds: Math.round(tape.frames / sampleRate) }));
  }
  return {
    get on() { return running !== undefined; },
    toggle(): void {
      if (running) return report(end(running));
      const tape = new WavTape();
      running = { tape, stop: mixer.tape((sides) => tape.push(sides)) };
    },
  };
}
