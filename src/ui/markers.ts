import { loopRegion, type Marker, type MarkerKind } from '../core/markers.ts';
import type { Song } from '../core/song.ts';
import { t, tag } from '../i18n/index.ts';
import { openName } from './forms.ts';
import { onMenu } from './long-press.ts';
import { openMenu } from './popup.ts';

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
}

/** Lo que dice un marcador: su nombre, o lo que es. */
export function markerLabel(m: Marker): string {
  if (m.kind === 'meter') return `${m.beats}/${m.unit}`;
  return m.name || t(m.kind === 'loop' ? 'marker.loop' : 'marker.jump');
}

/** Los marcadores del playlist sobre su regla: se ponen y se cambian con el menú, y se salta a ellos con un clic. */
export function createMarkers(song: Song, { marks, ruler, stepAt, seek, hint }: MarkersHost): { refresh(): void } {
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

  onMenu(ruler, (x, y) => {
    const step = stepAt(x, y);
    openMenu(x, y, t('markers'), [[[
      { label: t('marker.add'), run: () => openName(t('marker.jump'), t('accept'), x, y, (name) => add('jump', step, { name: named(name) })) },
      { label: t('marker.addLoop'), run: () => add('loop', step) },
      { label: t('marker.addMeter'), run: () => meterMenu(x, y, undefined, (beats, unit) => add('meter', step, { beats, unit })) },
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
    marks.replaceChildren(shade, ...song.markers.map(view));
  }
  refresh();
  return { refresh };
}
