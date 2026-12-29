import type { Channel } from '../core/channel.ts';
import { DEFAULT_VOLUME } from '../core/channel.ts';
import { chordsIn, type ChordSpan } from '../core/chords.ts';
import { patternBars } from '../core/markers.ts';
import type { Knobs } from '../core/knobs.ts';
import { soundOf as sessionSound, volumeOf, type ChannelSound, type Role, type StyleId } from '../core/session.ts';
import type { Clip, Pattern, Song } from '../core/song.ts';
import type { SynthPresetName } from '../core/synth-presets.ts';
import { t } from '../i18n/index.ts';
import { openCurve } from './curve-window.ts';
import { openConfirm, openRename } from './forms.ts';
import { patternName } from './names.ts';
import { openMenu } from './popup.ts';
import { openSession } from './session.ts';

export interface PatternsHost {
  song: Song;
  knobs: Knobs;
  project: { hold(on: boolean): void; touch(): void };
  /** Los del rack, en orden. */
  channels(): Channel[];
  newChannel(name: string, sound: ChannelSound): Promise<Channel>;
  setPreset(channel: Channel, preset: SynthPresetName): void;
  remove(channel: Channel): void;
  /** El nombre completo de un mando. */
  describe(id: string): string;
  /** El tempo y el género de la canción. */
  about(): { bpm: number; genre: string };
  showPlaylist(): void;
  /** Si un botón del JAM lo toca porque se le ha puesto. */
  padded(pattern: Pattern): boolean;
  hint(text: string): void;
  report(work: Promise<void>): void;
}

/** Lo que se hace con los patrones: sus menús, sus acordes, los músicos de sesión y los clips de automatización. */
export function createPatterns({ song, knobs, project, channels, newChannel, setPreset, remove, describe, about, showPlaylist, padded, hint, report }: PatternsHost) {
  /** Dónde empieza el patrón elegido la primera vez que se toca en la canción. */
  function patternStart(): number {
    const first = song.clips.filter((c) => c.pattern === song.current).reduce<Clip | undefined>((a, b) => (a && a.start <= b.start ? a : b), undefined);
    return first ? first.start - (first.offset ?? 0) : 0;
  }
  /** Los acordes de la canción en el patrón elegido: los de donde se toca por primera vez. */
  function patternChords(steps = song.patternLength(song.current)): ChordSpan[] {
    const from = patternStart();
    return chordsIn(song.markers, from, from + steps);
  }
  const editCurve = (pattern: Pattern) => openCurve(pattern, { song, knobs, hint, length: lengthMenu });
  /** Un clip de automatización para ese mando, en el compás donde empieza la canción, listo para dibujar. */
  function addCurve(id: string): void {
    const { pattern } = song.addCurve(id, knobs.fixedOf(id) ?? 0, describe(id), Math.floor(song.start / 16) * 16);
    project.touch();
    showPlaylist();
    song.select(pattern);
    editCurve(pattern);
  }
  /** Los músicos de sesión tocan en ese patrón. */
  function playSession(pattern: Pattern): void {
    song.select(pattern);
    const sound = (channel: Channel, role: Role, style: StyleId) => {
      const preset = sessionSound(role, style);
      if (!preset.startsWith('kit:')) setPreset(channel, preset as SynthPresetName);
      channel.volume = volumeOf(role, style) ?? DEFAULT_VOLUME;
    };
    openSession({ of: song,
      hint, hold: project.hold, sound, about,
      channels: () => channels().filter((c) => !c.visual),
      length: () => song.current.length,
      chords: patternChords,
      async create(role, style) {
        const channel = await newChannel(t(`session.${role}`), sessionSound(role, style));
        channel.volume = volumeOf(role, style) ?? DEFAULT_VOLUME;
        return channel;
      },
      remove(channel) {
        remove(channel);
      },
      report,
    });
  }
  function patternMenu(pattern: Pattern, x: number, y: number): void {
    const place = song.patterns.indexOf(pattern);
    const unused = song.unusedPatterns().filter((p) => !padded(p));
    openMenu(x, y, patternName(pattern), [[
      [{
        label: t('menu.rename'),
        run() {
          const now = patternName(pattern);
          // Si se deja el nombre automático, sigue siéndolo.
          openRename({ name: now, color: pattern.color }, x, y, (name, color) =>
            song.describe(pattern, name === now ? pattern.name : name, color));
        },
      }],
      ...(pattern.curve ? [[{ label: t('curve.edit'), run: () => editCurve(pattern) }]] : [[{ label: t('session.menu'), run: () => playSession(pattern) }]]),
      [
        { label: t('pattern.up'), disabled: place === 0, run: () => song.movePattern(pattern, -1) },
        { label: t('pattern.down'), disabled: place === song.patterns.length - 1, run: () => song.movePattern(pattern, 1) },
      ],
      [{ label: t('pattern.length'), run: () => lengthMenu(pattern, x, y) }],
      [
        { label: t('menu.clone'), run: () => song.select(song.clonePattern(pattern)) },
        {
          label: t('pattern.split'), disabled: channels().filter((channel) => (pattern.notes.get(channel)?.length ?? 0) > 0).length < 2,
          run() {
            const made = song.splitByChannel(pattern, (player) => ({ name: (player as Channel).name, color: (player as Channel).color }));
            hint(t('pattern.split.done', { n: made.length + 1 }));
          },
        },
        {
          label: t('menu.remove'), disabled: song.patterns.length === 1,
          run: () => openConfirm(t('pattern.remove', { name: patternName(pattern) }), t('remove'), x, y,
            () => song.removePattern(pattern)),
        },
        {
          label: t('pattern.unused'), disabled: unused.length === 0,
          run: () => openConfirm(t('pattern.unused.ask', { n: unused.length, names: named(unused) }), t('remove'), x, y, () => { for (const p of unused) song.removePattern(p); }),
        },
      ],
    ]]);
  }
  /** Los primeros, por su nombre. */
  const named = (some: readonly Pattern[]) => some.slice(0, 6).map(patternName).join(', ') + (some.length > 6 ? '…' : '');
  /** Lo que dura un patrón: automática, de tiempo en tiempo para compases raros, o de compás en compás. */
  function lengthMenu(pattern: Pattern, x: number, y: number): void {
    const item = (length: number | undefined, label: string) =>
      ({ label, checked: pattern.length === length, run: () => song.setLength(pattern, length) });
    const odd = pattern.length !== undefined && ![12, 20, 24, 28, 16, 32, 64, 128, 256, 512].includes(pattern.length);
    openMenu(x, y, t('pattern.lengthOf', { name: patternName(pattern) }), [[
      [item(undefined, t('pattern.auto')), ...(odd ? [item(pattern.length, t('pattern.steps', { n: pattern.length! }))] : [])],
      [3, 5, 6, 7].map((n) => item(n * 4, t('pattern.beats', { n }))),
      [1, 2, 4, 8, 16, 32].map((n) => item(n * 16, n === 1 ? t('pattern.bar') : t('pattern.bars', { n }))),
    ]]);
  }

  /** Y sus compases. */
  const bars = (until: number) => patternBars(song.markers, Math.max(0, patternStart()), until);
  return { patternChords, patternBars: bars, editCurve, addCurve, patternMenu, playSession };
}
