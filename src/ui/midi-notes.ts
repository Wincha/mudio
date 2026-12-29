import type { Channel } from '../core/channel.ts';
import { isMidi, MIDI_EXTENSIONS } from '../core/folders.ts';
import { readMidiFile, type MidiPart } from '../core/midi/file.ts';
import { notesOf } from '../core/midi/song.ts';
import { MAX_STEPS, STEPS } from '../core/notes.ts';
import type { Song } from '../core/song.ts';
import { t } from '../i18n/index.ts';
import { explain, pickAny } from './files.ts';
import { openMenu } from './popup.ts';

export interface MidiNotesHost {
  song: Song;
  hint(text: string): void;
  hold(on: boolean): void;
}

/** Pone en un canal, en el patrón elegido, las notas de un archivo MIDI. Si trae varias partes, pregunta cuál. */
export async function midiToNotes(file: File, channel: Channel, { song, hint, hold }: MidiNotesHost, x: number, y: number): Promise<void> {
  let parts: MidiPart[];
  try {
    parts = readMidiFile(new Uint8Array(await file.arrayBuffer())).parts.filter((p) => p.notes.length > 0);
    if (parts.length === 0) throw new Error('El archivo MIDI no tiene notas');
  } catch (e) {
    console.error(e);
    throw new Error(explain(e, file.name, 'file.badMidi'));
  }
  function put(some: MidiPart[]): void {
    const { notes, cut } = notesOf(some);
    if (notes.length === 0) return hint(t('midi.notes.late', { bars: MAX_STEPS / STEPS }));
    const end = Math.max(...notes.map((n) => n.start + n.length));
    hold(true);
    try {
      // Donde no quepa, en un patrón nuevo.
      if (song.current.curve || end > (song.current.length ?? MAX_STEPS)) song.select(song.addPattern());
      channel.setNotes(notes);
    } finally {
      hold(false);
    }
    const done = t('midi.notes.done', { n: notes.length, name: channel.name });
    hint(cut ? `${done} ${t('midi.notes.cut', { bars: MAX_STEPS / STEPS })}` : done);
  }
  if (parts.length === 1) return put(parts);
  openMenu(x, y, t('midi.notes.which'), [[
    [{ label: t('midi.notes.all'), run: () => put(parts) }],
    parts.map((p, i) => ({ label: p.name || `MIDI ${i + 1}`, run: () => put([p]) })),
  ]], true);
}

export async function pickMidiNotes(channel: Channel, host: MidiNotesHost, x: number, y: number): Promise<void> {
  const file = await pickAny(MIDI_EXTENSIONS.join(','));
  if (file) await midiToNotes(file, channel, host, x, y);
}

/** Un archivo MIDI soltado aquí es para `take`, en vez de abrirse como una canción. */
export function dropMidi(el: HTMLElement, take: (file: File, x: number, y: number) => void): void {
  el.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0];
    if (e.defaultPrevented || !file || !isMidi(file.name)) return;
    e.preventDefault();
    take(file, e.clientX, e.clientY);
  });
}
