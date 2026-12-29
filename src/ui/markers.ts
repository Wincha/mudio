import { clockText, readTime } from '../core/console.ts';
import { TEMPO_MAX, TEMPO_MIN } from '../core/tempo.ts';
import { parseChord, progression, PROGRESSIONS, type ProgressionId } from '../core/chords.ts';
import { chordLabel, readChordName, rootNames } from '../core/note-name.ts';
import { STEPS } from '../core/notes.ts';
import { loopRegion, type Marker, type MarkerKind } from '../core/markers.ts';
import type { Song } from '../core/song.ts';
import { t, tag } from '../i18n/index.ts';
import { openName } from './forms.ts';
import { onMenu } from './long-press.ts';
import { openMenu, type MenuItem } from './popup.ts';

/** Los compases que se ofrecen al cambiarlo, como en cualquier secuenciador. */
export const METERS: readonly (readonly [number, number])[] = [[2, 4], [3, 4], [4, 4], [5, 4], [6, 8], [7, 8], [9, 8], [12, 8]];

export interface MarkersHost {
  /** La capa de la regla donde van. */
  marks: HTMLElement;
  ruler: HTMLElement;
  /** El paso, ya ajustado a la rejilla, de un punto de la pantalla. */
  stepAt(x: number, y: number): number;
  seek(step: number): void;
  hint(text: string): void;
  /** Pasos de un compás en ese punto, y donde empieza. */
  barAt(step: number): [number, number];
  /** Se ha metido (o quitado, en negativo) tiempo ahí: la letra también se mueve. */
  shifted(from: number, by: number): void;
  timeOf(step: number): number;
  setBpm(bpm: number): void;
  /** Abre la ventana de practicar. */
  practise(): void;
  /** Vuelve a grabar la entrada de audio en ese tramo. */
  redo(range: readonly [number, number]): void;
  /** La letra con los acordes encima. */
  sheet(): void;
  /** Sube o baja la canción entera. */
  transpose(): void;
}

/** Lo que dice un marcador: su nombre, o lo que es. */
export function markerLabel(m: Marker): string {
  if (m.kind === 'meter') return `${m.beats}/${m.unit}`;
  if (m.kind === 'chord') return chordLabel(m.name);
  return m.name || t(m.kind === 'loop' ? 'marker.loop' : 'marker.jump');
}

/** Los marcadores del playlist sobre su regla: se ponen y se cambian con el menú, y se salta a ellos con un clic. */
export function createMarkers(song: Song, { marks, ruler, stepAt, seek, hint, barAt, shifted, timeOf, setBpm, practise, redo, sheet, transpose }: MarkersHost): { refresh(): void; cut(): boolean } {
  const set = (markers: readonly Marker[]) => { song.markers = markers; };
  const add = (kind: MarkerKind, step: number, more: Partial<Marker> = {}) =>
    set([...song.markers.filter((m) => !(m.kind === kind && m.step === step)), { step, kind, name: '', ...more }]);
  // El nombre de fábrica no se guarda: así se ve en el idioma de cada uno.
  const named = (name: string) => (name === t('marker.jump') || name === t('marker.loop') ? '' : name);
  const change = (m: Marker, to: Partial<Marker>) => set(song.markers.map((x) => (x === m ? { ...m, ...to } : x)));

  function meterMenu(x: number, y: number, now: Marker | undefined, done: (beats: number, unit: number) => void): void {
    openMenu(x, y, t('marker.addMeter'), [[METERS.map(([beats, unit]) => ({
      label: `${beats}/${unit}`, checked: now?.beats === beats && now.unit === unit, run: () => done(beats, unit),
    }))]]);
  }

  /** Pide un acorde por su nombre. */
  const askChord = (now: string, x: number, y: number, done: (name: string) => void) =>
    openName(chordLabel(now), t('accept'), x, y, (name) => done(readChordName(name)), (name) => (parseChord(readChordName(name)) ? undefined : t('chords.unknown', { name })));
  /** Una progresión desde ese paso, a un compás por acorde: primero cuál, y después en qué tónica. */
  function progressionMenu(x: number, y: number, step: number): void {
    const place = (id: ProgressionId, root: number) => {
      const added = progression(id, root).map((name, i): Marker => ({ step: step + i * STEPS, kind: 'chord', name }));
      const gone = new Set(added.map((m) => m.step));
      set([...song.markers.filter((m) => !(m.kind === 'chord' && gone.has(m.step))), ...added]);
    };
    openMenu(x, y, t('chords.progression'), [[(Object.keys(PROGRESSIONS) as ProgressionId[]).map((id) => ({
      label: `${t(`chords.${id}`)} · ${progression(id, PROGRESSIONS[id].minor ? 9 : 0).map(chordLabel).join(' ')}`,
      run: () => openMenu(x, y, t('melody.root'), [[rootNames().map((name, root) => ({ label: name, run: () => place(id, root) }))]]),
    }))]]);
  }

  const insert = (at: number, steps: number) => {
    song.insertTime(at, steps);
    shifted(at, steps);
  };
  const cut = ([from, to]: readonly [number, number]) => {
    song.range = undefined;
    song.removeTime(from, to);
    shifted(from, from - to);
  };
  /** Lo que se hace con un tramo de la canción: con el elegido o, sin él, con el compás de ahí. */
  function timeItems(step: number): MenuItem[] {
    const { range } = song;
    const bar = barAt(step);
    const [from, to] = range ?? bar;
    return [
      ...(range ? [
        { label: t('range.until'), disabled: bar[1] <= from, run: () => { song.range = [from, bar[1]]; } },
        { label: t('range.clear'), run: () => { song.range = undefined; } },
      ] : [{ label: t('range.pick'), run: () => { song.range = bar; } }]),
      { label: t('range.practise'), run() {
        song.range = [from, to];
        practise();
      } },
      { label: t('range.redo'), run: () => redo([from, to]) },
      { label: t(range ? 'range.insert' : 'range.insertBar'), run: () => insert(from, to - from) },
      { label: t(range ? 'range.duplicate' : 'range.duplicateBar'), run() {
        song.duplicateTime(from, to);
        shifted(to, to - from);
      } },
      { label: t(range ? 'range.remove' : 'range.removeBar'), ...(range && { shortcut: 'Ctrl+Supr' }), run: () => cut([from, to]) },
    ];
  }

  /** El tempo con el que ese paso suena en el segundo que se escriba: para que un golpe caiga en su sitio de un vídeo. */
  function askTime(step: number, x: number, y: number): void {
    const { time, hundredths } = clockText(timeOf(step));
    const now = `${time}.${hundredths}`;
    // Con más decimales no se nota ni en una hora.
    const bpmAt = (text: string) => Math.round((step * 15000) / readTime(text)!) / 1000;
    openName(now, t('accept'), x, y, (text) => { if (text !== now) setBpm(bpmAt(text)); }, (text) => {
      if (!readTime(text)) return t('ruler.badTime');
      const bpm = bpmAt(text);
      return bpm < TEMPO_MIN || bpm > TEMPO_MAX ? t('ruler.badTempo', { bpm: Math.round(bpm * 10) / 10, min: TEMPO_MIN, max: TEMPO_MAX }) : undefined;
    }, t('ruler.when'));
  }

  onMenu(ruler, (x, y) => {
    const step = stepAt(x, y);
    openMenu(x, y, t('markers'), [[{ title: t('range.title'), items: timeItems(step) }], [[
      { label: t('marker.add'), run: () => openName(t('marker.jump'), t('accept'), x, y, (name) => add('jump', step, { name: named(name) })) },
      { label: t('marker.addLoop'), run: () => add('loop', step) },
      { label: t('marker.addMeter'), run: () => meterMenu(x, y, undefined, (beats, unit) => add('meter', step, { beats, unit })) },
      // Con el tempo grabado, la hora sale de sus cambios.
      { label: t('ruler.setTime'), disabled: step <= 0 || song.tempoPoints.length > 0, run: () => askTime(step, x, y) },
    ], [
      { label: t('chords.add'), run: () => askChord('C', x, y, (name) => add('chord', step, { name })) },
      { label: t('chords.progression'), run: () => progressionMenu(x, y, step) },
      { label: t('sheet.open'), run: sheet },
      { label: t('transpose.menu'), run: transpose },
    ]]]);
  });

  function view(m: Marker): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'marker';
    b.dataset.kind = m.kind;
    b.style.setProperty('--step', String(m.step));
    b.textContent = markerLabel(m);
    b.setAttribute('aria-label', m.kind === 'meter' ? t('marker.meter', { meter: markerLabel(m) }) : markerLabel(m));
    tag(b, 'title', 'marker.tip');
    b.onpointerenter = () => hint(t('marker.tip'));
    // Lo de debajo, la regla, también lleva a un sitio: aquí manda el marcador.
    b.onpointerdown = (e) => e.stopPropagation();
    b.addEventListener('contextmenu', (e) => e.stopPropagation());
    b.onclick = () => seek(m.step);
    onMenu(b, (x, y) => openMenu(x, y, markerLabel(m), [[
      m.kind === 'meter'
        ? [{ label: t('marker.addMeter'), run: () => meterMenu(x, y, m, (beats, unit) => change(m, { beats, unit })) }]
        : m.kind === 'chord' ? [{ label: t('marker.rename'), run: () => askChord(m.name, x, y, (name) => change(m, { name })) }]
        : [{ label: t('marker.rename'), run: () => openName(markerLabel(m), t('accept'), x, y, (name) => change(m, { name: named(name) })) }],
      [{ label: t('remove'), run: () => set(song.markers.filter((x) => x !== m)) }],
    ]]));
    return b;
  }

  function refresh(): void {
    const region = loopRegion(song.markers, song.start, song.end);
    const shade = document.createElement('div');
    shade.className = 'loop-region';
    shade.hidden = !region || song.mode !== 'song';
    if (region) {
      shade.style.setProperty('--from', String(region[0]));
      shade.style.setProperty('--steps', String(region[1] - region[0]));
    }
    // Los acordes van en su propia fila, que solo está si los hay.
    ruler.toggleAttribute('data-chords', song.markers.some((m) => m.kind === 'chord'));
    const picked = document.createElement('div');
    picked.className = 'time-range';
    picked.hidden = !song.range;
    if (song.range) {
      picked.style.setProperty('--from', String(song.range[0]));
      picked.style.setProperty('--steps', String(song.range[1] - song.range[0]));
    }
    marks.replaceChildren(shade, picked, ...song.markers.map(view));
  }
  refresh();
  return {
    refresh,
    /** Quita el tramo elegido. Contesta si había uno. */
    cut() {
      if (!song.range) return false;
      cut(song.range);
      return true;
    },
  };
}
