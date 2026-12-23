import { rateOf, sfzBank, type Bank, type SfzSound } from '../core/bank.ts';
import type { FileNode } from '../core/folders.ts';
import { readWavLoop } from '../core/sample-loop.ts';
import { readSoundFont, type SoundFont } from '../core/sf2.ts';
import { readSfz } from '../core/sfz.ts';
import { t } from '../i18n/index.ts';

/** De dónde sale el instrumento de un canal: un SoundFont o una carpeta con uno o varios SFZ. Se lee de él lo que se elija. */
export interface BankSource {
  names: string[];
  /** El elegido, y cuántos de sus samples no se han encontrado. */
  read(index: number): Promise<{ bank: Bank; missing: number }>;
}

/** Con 16 bits, 512 MB: más no cabe con todo lo demás. */
const MOST = 2 ** 28;

export async function fontSource(file: File): Promise<BankSource> {
  const open = async (): Promise<SoundFont> => {
    try {
      return readSoundFont(await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(t('impulse.failed', { file: file.name }));
    }
  };
  const { presets } = await open();
  if (presets.length === 0) throw new Error(t('impulse.failed', { file: file.name }));
  return {
    names: presets.map((p) => `${p.bank}:${String(p.program).padStart(3, '0')} ${p.name}`),
    // Se vuelve a leer del disco: tenerlo entero en la memoria por si se cambia sería mucho.
    async read(index) {
      return { bank: { name: presets[index].name || file.name, ...(await open()).read(index) }, missing: 0 };
    },
  };
}

/** A la frecuencia a la que se grabó: los puntos de bucle van en muestras. */
async function decode(file: File): Promise<SfzSound> {
  const bytes = await file.arrayBuffer();
  const own = rateOf(bytes);
  const loop = readWavLoop(bytes);
  const rate = Math.min(96000, Math.max(8000, own ?? 44100));
  const buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes);
  return {
    name: file.name, rate, channels: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), scale: rate / (own ?? rate),
    ...(loop && { loop: [Math.round(loop.loopStart * rate), Math.min(buffer.length, Math.round(loop.loopEnd * rate))] as const }),
  };
}

export function sfzSource(all: readonly Pick<FileNode, 'name' | 'open' | 'near'>[]): BankSource {
  if (all.length === 0) throw new Error(t('multi.noSfz'));
  return {
    names: all.map(({ name }) => name.replace(/\.sfz$/i, '')),
    async read(index) {
      const { name, open, near } = all[index];
      const instrument = readSfz(await (await open()).text());
      const sounds: (SfzSound | undefined)[] = [];
      let size = 0;
      // De uno en uno: decodificados ocupan el doble que lo que se guarda.
      for (const path of instrument.files) {
        const sound = await near?.(path).then((file) => file && decode(file)).catch((e: unknown) => {
          console.error(e);
          return undefined;
        });
        size += (sound?.channels[0].length ?? 0) * Math.min(2, sound?.channels.length ?? 0);
        if (size > MOST) throw new Error(t('multi.big', { file: name }));
        sounds.push(sound);
      }
      const missing = sounds.filter((s) => !s).length;
      if (missing === sounds.length) throw new Error(t(near ? 'multi.empty' : 'multi.alone', { file: name }));
      return { bank: sfzBank(name.replace(/\.sfz$/i, ''), instrument, sounds), missing };
    },
  };
}
