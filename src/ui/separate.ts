import type { Channel } from '../core/channel.ts';
import { encodeFlac } from '../core/flac.ts';
import { MASTER, type Mixer } from '../core/mixer.ts';
import { defaultSampleFx } from '../core/sample-fx.ts';
import { isSilent, separate, SEPARATIONS, type Separation } from '../core/separate.ts';
import type { Song } from '../core/song.ts';
import type { SampleData } from '../core/types.ts';
import { encodeWav } from '../core/wav.ts';
import { t } from '../i18n/index.ts';
import { openMenu } from './popup.ts';
import { soundOf, type Sound } from './sound-drag.ts';

export interface SeparateHost {
  song: Song;
  mixer: Mixer;
  hint(text: string): void;
  report(work: Promise<void>): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** Un canal nuevo al final del rack con ese sonido. */
  insert(sound: Sound): Promise<Channel>;
  /** Pone el sample del canal de clip en el playlist, donde empieza la canción. */
  toPlaylist(channel: Channel): void;
  /** Si el canal sigue en el rack. */
  alive(channel: Channel): boolean;
}

/** Los que se están separando: con el menú abierto otra vez, no se empieza de nuevo. */
const working = new WeakSet<Channel>();

/** Sin pérdida y, si cabe, comprimido: una pista tiene mucho silencio. */
async function fileOf(name: string, sample: SampleData): Promise<File> {
  // Por encima de cero solo cabe en coma flotante.
  const whole = sample.channels.every((x) => x.every((v) => Math.abs(v) <= 1));
  const audio = whole ? await encodeFlac(sample, 24) : await encodeWav(sample, 'float');
  return new File([audio], `${name.replace(/[\\/:*?"<>|]/g, '_')}.${whole ? 'flac' : 'wav'}`);
}

/**
 * Separa el sample de un canal en canales nuevos que hacen lo mismo que él: sus notas y sus clips, o un clip cada uno si no
 * tenía. Salen por la pista del mixer del original, que queda silenciado, así que juntos suenan como antes. Pregunta qué se quiere.
 */
export function openSeparate(channel: Channel, host: SeparateHost, x: number, y: number): void {
  const { song, mixer, hint, hold } = host;
  async function run(kind: Separation): Promise<void> {
    if (working.has(channel)) return;
    working.add(channel);
    try {
      const { sample } = channel;
      const say = (done: number) => hint(t('separate.working', { name: channel.name, percent: Math.floor(done * 100) }));
      say(0);
      const made = await separate(sample, SEPARATIONS[kind], say);
      const found = SEPARATIONS[kind].flatMap((stem) => (made[stem] && !isSilent(made[stem]) ? [{ stem, sample: made[stem] }] : []));
      if (found.length < 2) return hint(t('separate.nothing', { name: channel.name }));
      const files = await Promise.all(found.map(async (f) => {
        const name = t('separate.name', { name: channel.name, stem: t(`separate.${f.stem}`) });
        return { name, sound: soundOf(await fileOf(name, f.sample)) };
      }));
      // Mientras se calculaba se ha podido quitar, abrir otra canción o cargar otro sample.
      if (!host.alive(channel) || channel.sample !== sample) return;
      hold(true);
      try {
        const copies: Channel[] = [];
        for (const { name, sound } of files) {
          const copy = await host.insert(sound);
          const { mixerTrack } = copy;
          // Lo que le hacían sus efectos ya va dentro.
          copy.restore({ ...channel.settings, name, muted: false, mixerTrack, fx: defaultSampleFx(), tuned: undefined });
          if (mixerTrack !== MASTER) {
            mixer.change(mixerTrack, { name });
            if (channel.mixerTrack !== MASTER) mixer.sendOnly(mixerTrack, channel.mixerTrack);
          }
          copies.push(copy);
        }
        if (!song.follow(channel, copies)) copies.forEach(host.toPlaylist);
        channel.muted = true;
      } finally {
        hold(false);
      }
      hint(t('separate.done', { name: channel.name, n: files.length }));
    } finally {
      working.delete(channel);
    }
  }
  openMenu(x, y, t('separate.what'), [[(Object.keys(SEPARATIONS) as Separation[]).map((kind) => ({
    label: t(`separate.kind.${kind}`), disabled: working.has(channel), run: () => host.report(run(kind)),
  }))]], true);
}
