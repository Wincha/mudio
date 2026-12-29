import type { LyricLine } from '../core/lyrics.ts';
import type { Song } from '../core/song.ts';
import { chordLabel, rootNames } from '../core/note-name.ts';
import { STEPS } from '../core/notes.ts';
import type { ProjectInfo } from '../core/project-state.ts';
import { chordPro, sheetText, songSheet, transposeSheet } from '../core/song-sheet.ts';
import { t, tag } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { labelled } from './drag-value.ts';
import { saveAs, type FileKind } from './files.ts';
import { showDone, showError } from './hint.ts';
import { createSelect } from './select.ts';
import { findWindow, openWindow } from './window.ts';

const TEXT: FileKind = { name: () => t('sheet'), extension: '.txt', type: 'text/plain' };
const CHORD_PRO: FileKind = { name: () => 'ChordPro', extension: '.cho', type: 'text/plain' };
/** Hasta dónde se pone una cejilla. */
const CAPO = 11;

export interface SheetHost {
  song: Song;
  lyrics(): readonly LyricLine[];
  info(): ProjectInfo;
  name(): string;
  bpm(): number;
  /** Avisa de cada cambio en la canción o en su letra. Devuelve cómo dejar de escuchar. */
  onChange(listener: () => void): () => void;
}

/** La letra con los acordes encima, para tocarla con la guitarra o dársela a la banda. No cambia la canción. */
export function openSheet(host: SheetHost): void {
  const opened = findWindow('sheet');
  if (opened) return opened.raise();
  const { song } = host;
  let [up, capo] = [0, 0];

  const view = document.createElement('pre');
  view.tabIndex = 0;
  tag(view, 'label', 'sheet');
  const none = tag(document.createElement('p'), 'text', 'sheet.empty');
  none.className = 'dim';
  const loose = tag(document.createElement('p'), 'text', 'sheet.loose');
  loose.className = 'dim';

  /** Los acordes pueden estar escritos antes de que haya nada que suene debajo. */
  const length = () => Math.max(song.end, ...song.markers.flatMap((m) => (m.kind === 'chord' ? [m.step + STEPS] : [])));
  /** Con la cejilla puesta, las posturas son las de unos semitonos más abajo. */
  const parts = () => transposeSheet(songSheet(host.lyrics(), song.markers, length()), up - capo);
  const title = () => host.info().title || host.name();
  const text = () => {
    const { key } = song;
    const { author } = host.info();
    const facts = [`${host.bpm()} BPM`, ...(key ? [`${rootNames()[(key.root + up + 12) % 12]} ${t(`scale.${key.scale}`).toLowerCase()}`] : []), ...(capo ? [t('sheet.capoAt', { n: capo })] : [])];
    return sheetText(parts(), [title(), ...(author ? [author] : []), facts.join(' · ')], chordLabel);
  };

  const save = (kind: FileKind, content: string) => saveAs(kind, title(), Promise.resolve(new Blob([content], { type: `${kind.type};charset=utf-8` }))).catch((e: Error) => {
    if (e.name !== 'AbortError') showError(e.message);
  });
  const buttons = [
    keyButton('sheet.copy', () => void navigator.clipboard.writeText(text()).then(() => showDone(t('sheet.copied')), (e: Error) => showError(e.message))),
    keyButton('sheet.save', () => void save(TEXT, text())),
    keyButton('sheet.saveChordPro', () => void save(CHORD_PRO, chordPro(parts(), { title: title(), author: host.info().author, bpm: host.bpm(), capo }))),
  ];

  const shift = Array.from({ length: 12 }, (_, i) => i - 5).reverse();
  const by = createSelect<number>('midi.transpose', shift.map((value) => ({ value, label: 'midi.transpose' as const, name: value > 0 ? `+${value}` : String(value).replace('-', '−') })), () => up, (v) => {
    up = v;
    show();
  });
  const fret = createSelect<number>('sheet.capo', Array.from({ length: CAPO + 1 }, (_, value) => ({ value, label: 'sheet.capo' as const, name: value ? String(value) : t('sheet.capo.none') })), () => capo, (v) => {
    capo = v;
    show();
  });

  function show(): void {
    const any = parts().length > 0;
    const at = [view.scrollTop, view.scrollLeft];
    view.textContent = any ? text() : '';
    [view.scrollTop, view.scrollLeft] = at;
    view.hidden = !any;
    none.hidden = any;
    const lines = host.lyrics().filter((l) => l.text);
    loose.hidden = !any || !lines.some((l) => l.step === undefined);
    for (const b of buttons) b.disabled = !any;
  }
  show();
  const leave = host.onChange(show);
  openWindow({
    id: 'sheet', title: () => t('sheet'),
    tabs: [{
      id: 'sheet', label: () => t('sheet'), icon: '',
      createGui: () => div('tab-sheet', div('sheet-row', labelled('midi.transpose', by).el, labelled('sheet.capo', fret).el), none, loose, view, div('sheet-row', ...buttons)),
    }],
    onClose: leave,
  });
}
