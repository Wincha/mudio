import type { Compression } from '../core/codecs.ts';
import { decodeMixer, encodeMixer, MIXER_EXTENSION, MIXER_TYPE, type MixerFile } from '../core/mixer-file.ts';
import { MASTER, type Mixer } from '../core/mixer.ts';
import { t } from '../i18n/index.ts';
import { explain, pickFile, saveAs, type FileKind } from './files.ts';
import { trackName } from './names.ts';
import type { MenuItem } from './popup.ts';
import { showError } from './hint.ts';

const KIND: FileKind = { name: () => t('mixer.kind'), extension: MIXER_EXTENSION, type: MIXER_TYPE };

/** Las opciones de menú para llevar una pista, o todas, de una canción a otra. */
export function createMixerFiles(mixer: Mixer, compression: () => Compression, hint: (text: string) => void) {
  const report = (work: Promise<unknown>) => void work.catch((e: Error) => { if (e.name !== 'AbortError') showError(e.message); });

  const save = (name: string, content: MixerFile) =>
    report(saveAs(KIND, name, encodeMixer(content, compression())).then((file) => hint(t('file.saved', { file }))));

  async function read(file: File): Promise<MixerFile & { newer?: boolean; app?: string }> {
    try {
      return await decodeMixer(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(explain(e, file.name, 'mixer.bad'));
    }
  }
  function put(file: File, content: Awaited<ReturnType<typeof read>>, track: number): void {
    if (content.whole) mixer.restore(content.tracks);
    else mixer.loadTrack(track, content.tracks[0]);
    hint(content.newer ? t('env.newer', { file: file.name, version: content.app ?? '?' }) : t('mixer.imported', { file: file.name }));
  }

  async function load(whole: boolean, track = MASTER): Promise<void> {
    const picked = await pickFile(KIND);
    if (!picked) return;
    const { file } = picked;
    const content = await read(file);
    // Poner el que no es cambiaría mucho más, o menos, de lo que se ha pedido.
    if (content.whole !== whole) throw new Error(t(whole ? 'mixer.isTrack' : 'mixer.isWhole', { file: file.name }));
    put(file, content, track);
  }

  return {
    track: (track: number): MenuItem[] => [
      { label: t('mixer.import'), run: () => report(load(false, track)) },
      {
        label: t('mixer.export'),
        run: () => save(trackName(track, mixer.tracks[track].name), { whole: false, tracks: [mixer.trackState(track)] }),
      },
    ],
    whole: (): MenuItem[] => [
      { label: t('mixer.importAll'), run: () => report(load(true)) },
      { label: t('mixer.exportAll'), run: () => save(t('mixer'), { whole: true, tracks: mixer.state }) },
    ],
    /** Un archivo soltado: si es el mixer entero, lo pone entero; si es una pista, en `track`. */
    open: (file: File, track: number) => report(read(file).then((content) => put(file, content, track))),
  };
}
