import type { Compression } from '../core/codecs.ts';
import { decodeMixer, encodeMixer, MIXER_EXTENSION, MIXER_TYPE, type MixerFile } from '../core/mixer-file.ts';
import type { Mixer } from '../core/mixer.ts';
import { t } from '../i18n/index.ts';
import { explain, pickFile, saveAs, type FileKind } from './files.ts';
import { trackName } from './names.ts';
import type { MenuItem } from './popup.ts';

const KIND: FileKind = { name: () => t('mixer.kind'), extension: MIXER_EXTENSION, type: MIXER_TYPE };

/** Las opciones de menú para llevar una pista, o todas, de una canción a otra. */
export function createMixerFiles(mixer: Mixer, compression: () => Compression, hint: (text: string) => void) {
  const report = (work: Promise<unknown>) => void work.catch((e: Error) => { if (e.name !== 'AbortError') hint(e.message); });

  const save = (name: string, content: MixerFile) =>
    report(saveAs(KIND, name, encodeMixer(content, compression())).then((file) => hint(t('file.saved', { file }))));

  async function load(whole: boolean, put: (content: MixerFile) => void): Promise<void> {
    const picked = await pickFile(KIND);
    if (!picked) return;
    const { file } = picked;
    let content;
    try {
      content = await decodeMixer(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(explain(e, file.name, 'mixer.bad'));
    }
    // Poner el que no es cambiaría mucho más, o menos, de lo que se ha pedido.
    if (content.whole !== whole) throw new Error(t(whole ? 'mixer.isTrack' : 'mixer.isWhole', { file: file.name }));
    put(content);
    hint(content.newer ? t('env.newer', { file: file.name, version: content.app ?? '?' }) : t('mixer.imported', { file: file.name }));
  }

  return {
    track: (track: number): MenuItem[] => [
      { label: t('mixer.import'), run: () => report(load(false, ({ tracks }) => mixer.loadTrack(track, tracks[0]))) },
      {
        label: t('mixer.export'),
        run: () => save(trackName(track, mixer.tracks[track].name), { whole: false, tracks: [mixer.trackState(track)] }),
      },
    ],
    whole: (): MenuItem[] => [
      { label: t('mixer.importAll'), run: () => report(load(true, ({ tracks }) => mixer.restore(tracks))) },
      { label: t('mixer.exportAll'), run: () => save(t('mixer'), { whole: true, tracks: mixer.state }) },
    ],
  };
}
