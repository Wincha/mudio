import { connectFollows, watchFollows } from './follows.ts';
import { createPatterns } from './patterns.ts';
import { createTape } from './tape.ts';
import { playsSample } from '../core/synth.ts';
import { Channel } from '../core/channel.ts';
import { buildDemo, buildTemplate, DEMO_INFO, DEMOS, TEMPLATES, type TemplateId } from '../core/demos.ts';
import { lanes } from '../core/performance.ts';
import { EXPORT_PRECISION, LIVE_PRECISION } from '../core/precision.ts';
import { followEnvironment, loadEnvironment, saveEnvironment } from '../core/environment.ts';
import { isEnvironment, isMixer, isSong, isTheme } from '../core/folders.ts';
import { HeardClock } from '../core/live-clock.ts';
import { createKit } from '../core/kit.ts';
import { Links, orderOf, type Order } from '../core/midi/links.ts';
import { LivePlayer } from '../core/midi/live-player.ts';
import { MidiSender } from '../core/midi/sender.ts';
import { generalPads } from '../core/midi/song.ts';
import { hitBy } from '../core/pads.ts';
import { MidiLog } from '../core/midi/log.ts';
import { Midi } from '../core/midi/midi.ts';
import { tapTempo } from '../core/tempo-detect.ts';
import { handleOf, Knobs } from '../core/knobs.ts';
import { Metronome } from '../core/metronome.ts';
import { AudioInput } from '../core/audio-input.ts';
import { impulsesOf, MASTER, Mixer } from '../core/mixer.ts';
import { MediaFiles } from './media.ts';
import { shiftLyrics, type LyricLine } from '../core/lyrics.ts';
import type { LyricsHost } from './lyrics.ts';
import { MAIN_PITCH, packArrangement, packNote, PROJECT_VERSION, readInfo, restoreSong, settingsOf, type Place, type ProjectInfo, type ProjectState } from '../core/project-state.ts';
import { nameOfParam, paramsOf, SLOTS, type ParamId } from '../core/effects.ts';
import { packCut } from '../core/sample-loop.ts';
import { toggleVideo } from './video.ts';
import { EMPTY, SampleLibrary } from '../core/sample-library.ts';
import { blockMove } from '../core/marks.ts';
import { mainTarget, packLanes, parseTarget, splitLanes } from '../core/automation.ts';
import { tellPlaying } from '../core/shell-files.ts';
import { Song, type Player } from '../core/song.ts';
import { refreshCurves } from './curve-window.ts';
import { Transport } from '../core/transport.ts';
import { VERSION } from '../core/version.ts';
import { showNotes } from '../core/note-name.ts';
import { language, onLanguage, setLanguage, t, tag, type Key } from '../i18n/index.ts';
import { openAudio } from './audio-settings.ts';
import { createBrowser, type Browser } from './browser.ts';
import { bringChannels } from '../core/bring.ts';
import { loadSetlist, saveSetlist, Stage, type SetSong } from '../core/setlist.ts';
import { putChannel } from '../core/channel-file.ts';
import type { ProjectFile } from '../core/project-file.ts';
import { openBring } from './bring.ts';
import { CHANNEL_FILE, createChannelExport } from './channel-export.ts';
import { openAddMenu, openChannelMenu } from './channel-menu.ts';
import { openDetectTempo } from './detect-tempo.ts';
import { renameFollows } from '../core/followers.ts';
import { openPads, type PadsWindow } from './pads.ts';
import { openPractice, type Practice } from './practice.ts';
import { openSheet } from './song-sheet.ts';
import { addToSetlist, openSetlist, refreshSetlist, type SetlistHost } from './setlist.ts';
import { openTap } from './tap.ts';
import { openTranspose } from './transpose.ts';
import { createChannelRow } from './channel-row.ts';
import { createChannelSounds, type Entry } from './channel-sounds.ts';
import { toggleChannelWindow } from './channel-window.ts';
import { createEvents, type EventsView } from './events.ts';
import { createAudioClips } from './audio-clips.ts';
import { createExport } from './export.ts';
import { createInfoEditor } from './project-info.ts';
import { knob, SETTLED } from './drag-value.ts';
import { knobText } from './knob-text.ts';
import { connectKnobMenu } from './knob-menu.ts';
import { connectKnobs, moving, show, repaint } from './knobs.ts';
import { secondsUntil, stepAfter, TEMPO_MAX, TEMPO_MIN } from '../core/tempo.ts';
import { createLinking } from './linking.ts';
import { createMidiLight } from './midi-light.ts';
import { createMissing } from './missing.ts';
import { STEPS } from '../core/notes.ts';
import { patternName, trackName } from './names.ts';
import { createSettings, type SettingsSection } from './settings.ts';
import { createClock, createLoad, createVisualizer } from './console.ts';
import { createGraphEditor, type GraphEditor } from './graph-editor.ts';
import { showDone, showError, showHint as hint } from './hint.ts';
import { connectDesktop } from './desktop.ts';
import { goOffline, keepAwake } from './install.ts';
import { openWelcome, toggleShortcuts } from './welcome.ts';
import { createDock } from './dock.ts';
import { isCompact, isTouch, onLayout } from './layout.ts';
import { onMenu } from './long-press.ts';
import { createMeter } from './meter.ts';
import { pickPreset, refreshPresets, usePresets } from './presets.ts';
import { createMixerFiles } from './mixer-files.ts';
import { pickFile } from './files.ts';
import { plugins } from '../core/plugins.ts';
import { connectPlugins, placePlugin } from './plugins.ts';
import { effectName, openEffect } from './effects.ts';
import { createMixerView, freeTrack, mixerNames, type MixerView } from './mixer.ts';
import { openReference } from './reference.ts';
import { grows, makeMovable, setGrows, workspace } from './movable.ts';
import { createPianoRoll, type PianoRoll } from './piano-roll.ts';
import type { Following } from './grid-editor.ts';
import { renderProject } from '../core/export.ts';
import { PatternWaves, WAVE_RATE } from '../core/pattern-waves.ts';
import { createPlaylist, type AudioLook, type Playlist } from './playlist.ts';
import { openMenu } from './popup.ts';
import { createProject } from './project.ts';
import { createRecording, type Recording } from './recording.ts';
import { askAgreement } from './agreement.ts';
import { dropSound, soundOf } from './sound-drag.ts';
import { createStepScroll } from './step-scroll.ts';
import { createRackGroups } from './rack-groups.ts';
import { createRackMarks } from './rack-marks.ts';
import { createRackEdge } from './rack-edge.ts';
import { shapeParamName } from './envelope-tab.ts';
import { synthParamName } from './synth.ts';
import { NOTE_KNOB_LABELS } from './note-fx.ts';
import { onTheme, showTheme } from './theme.ts';
import { runTool } from '../core/assistant.ts';
import { createAssistant } from './assistant.ts';
import { DICE, openMelody } from './melody.ts';
import { openFill } from './fill.ts';
import { dropFrame, nextFrame, setSmooth } from './frames.ts';
import { createJam, type JamView } from './jam.ts';
import { isPlain, newJam } from '../core/jam.ts';
import { createLauncher, type LauncherHost, type LauncherView } from './launcher.ts';
import type { Launcher } from '../core/launcher.ts';
import { openSeparate } from './separate.ts';
import { openSilences } from './silences.ts';
import { dropMidi, midiToNotes, pickMidiNotes } from './midi-notes.ts';
import { openTranscribe } from './transcribe.ts';
import { openPitchEditor } from './pitch-editor.ts';
import { openSlicer } from './slicer.ts';
import { refreshTuner, tuning } from './tuner.ts';
import { useMic } from './mic.ts';
import { closeWindowsOf, findWindow, frontWindow, onFront, onPlaced, onReopen, openWindow, openWindows, parkWindows, setOpenWindows, setWindowPlaces, turnWindow, uncoverWindows, windowPlaces } from './window.ts';
import { menuOfFocused, say } from './keyboard.ts';
import { isMod, letterOf } from './keys.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Dos filas de teclado: Z = do central, Q = una octava más.
const KEYS = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
  'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU'];

/** Campos donde se escribe texto, también dentro de la interfaz de un plugin. */
function isTyping(e: KeyboardEvent): boolean {
  // Con Shadow DOM, `target` es solo el contenedor; el campo real está en el camino del evento.
  const el = e.composedPath()[0];
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button', 'file'].includes(el.type);
  return el.isContentEditable || el.matches('textarea, select');
}

/** Lo que ocupa un paso en el rack, en píxeles, y los de un tiempo. */
const [STEP_PX, STEPS_PER_BEAT] = [26, 4];
/** Si el foco está en una casilla: el espacio es suyo, que no tiene otra tecla. */
const isBox = (e: KeyboardEvent) => e.target instanceof HTMLInputElement && ['checkbox', 'radio'].includes(e.target.type);

/** Lo que se puede pedir desde un equipo MIDI, menos los bancos del JAM y las escenas, que llevan letra o número. */
const ORDER_NAMES = { play: 'play', stop: 'stop', record: 'record', silence: 'launcher.stopAll', previous: 'pattern.previous', next: 'pattern.next',
  undo: 'undo', redo: 'redo', metronome: 'metronome', mode: 'mode', tap: 'tap', setNext: 'setlist.nextOrder', setBack: 'setlist.backOrder' } as const;

const windowOf = (entry: Entry) => `channel-${entry.id}`;

/** Monta la aplicación. */
export async function startApp(): Promise<void> {
  const env = await loadEnvironment();
  showTheme(env);
  setGrows(env.overflow);
  showNotes(env.notes);
  await setLanguage(env.language);
  $('version').textContent = `v${VERSION}`;
  await askAgreement(env);
  const audio = await openAudio(env.audio);
  const { system } = audio;
  const { ctx, master } = system;
  useMic(system);
  const transport = new Transport(ctx);
  const song = new Song();
  /** Dónde empieza el patrón, si se ha elegido en la regla del piano roll. Como el de la canción, no va en el proyecto. */
  let patternStart = 0;
  song.position = () => {
    const s = transport.segment;
    return s && Math.max(s.step, transport.positionAt(ctx.currentTime));
  };

  const mixer = new Mixer(master);
  const listenWell = () => { mixer.precision = env.audio.precision ?? LIVE_PRECISION; };
  listenWell();
  const speedUp = () => {
    setSmooth(env.performance.smooth);
    audio.system.setCores?.(env.performance.cores);
  };
  speedUp();
  const exportPrecision = () => env.audio.exportPrecision ?? EXPORT_PRECISION;
  // El micro o la entrada de la tarjeta, abiertos solo mientras alguna pista los escucha.
  const audioInput = new AudioInput(system, (e) => {
    console.error(e);
    hint(t('mixer.input.failed'));
  });
  const listen = () => audioInput.set(mixer.usesInput ? env.audio.input?.id ?? '' : undefined);
  mixer.onChange(listen);
  const mainVolume = knob({
    label: 'main.volume', min: 0, max: 100, reset: 100, hint,
    get: () => Math.round(mixer.volume * 100),
    change: (v) => { mixer.volume = v / 100; },
    format: (v) => `${v} %`,
    target: () => mainTarget('volume'),
  }, 'main-volume');
  $('console').insertBefore(mainVolume.el, $('mode-pattern').parentElement);
  let pitch = 0;
  const setPitch = (cents: number) => {
    pitch = cents;
    tuning.cents = cents;
    refreshTuner();
    for (const { channel } of entries) channel.mainPitch = cents;
  };
  const mainPitch = knob({
    label: 'main.pitch', min: -MAIN_PITCH, max: MAIN_PITCH, reset: 0, hint,
    get: () => pitch,
    change: setPitch,
    // Abreviado, como en los efectos: no depende del idioma.
    format: (v) => `${v > 0 ? '+' : ''}${v} ct`,
  }, 'main-pitch');
  tag(mainPitch.el, 'title', 'main.pitch.tip');
  // El La de los afinadores es el del tono general: cambiarlo allí lo cambia también aquí.
  tuning.set = (cents) => {
    setPitch(cents);
    mainPitch.refresh();
  };
  const metronome = await Metronome.create(ctx, master);
  metronome.onSplit = (on) => mixer.splitClick(on);
  let recording: Recording | undefined;
  let mixerView: MixerView | undefined;
  $('meter').append(createMeter(ctx, mixer, hint));
  const library = new SampleLibrary(ctx);
  const media = new MediaFiles(library);
  let started = false;
  const wake = () => {
    if (!started || ctx.state === 'running') return;
    void ctx.resume();
    void system.keeper?.look(true);
  };
  // Con el dedo, los navegadores no cuentan como gesto el `pointerdown`, sino levantarlo.
  for (const type of ['pointerdown', 'pointerup', 'click']) addEventListener(type, wake, true);

  const entries: Entry[] = [];
  let selected: Entry | undefined;
  let created = 0;

  /** Cuántas canciones se han abierto: para no dejar en una lo que es de otra. */
  let opened = 0;

  const channelOf = (id: number) => entries.find((e) => e.id === id)?.channel;
  song.onAutomation = (lanes, length, offset) => {
    const { channels, mixer: rest } = splitLanes(lanes);
    for (const { id, channel } of entries) channel.setAutomation(channels.get(id) ?? new Map(), length, offset);
    mixer.setAutomation(rest, length, offset);
    transport.map = { points: lanes.get(mainTarget('tempo')) ?? [], length, offset };
  };
  const links = new Links();
  /** Unos mandos cambian de identificador, o se van con quien los tenía. */
  const rename = (to: (id: string) => string | undefined) => {
    song.renameLanes(to);
    links.rename(to);
    if (mixer.follows.length > 0) mixer.follows = renameFollows(mixer.follows, to);
  };
  let followed: string[] = [];
  mixer.onChange(() => {
    const now = mixer.follows.map((f) => f.target);
    if (now.join() === followed.join()) return;
    const both = new Set([...followed, ...now]);
    followed = now;
    repaint(both);
    project.touch();
  });
  mixer.onFollows = (own) => {
    for (const { id, channel } of entries) channel.setFollows(own.get(id) ?? []);
    showFollows(transport.playing);
  };
  mixer.onRename = rename;
  /** El tempo que tienen los canales y el mixer: el que suena ahora, con sus cambios. */
  let applied = transport.bpm;
  function applyTempo(now: number): void {
    if (now === applied) return;
    applied = now;
    mixer.bpm = now;
    for (const { channel } of entries) channel.setTempo(now);
  }
  /** El tempo de la canción, el del campo. */
  function setBpm(value: number): void {
    transport.bpm = value;
    song.bpm = value;
    for (const { channel } of entries) channel.songTempo = value;
    applyTempo(transport.playing ? transport.bpmAt(heardPosition()) : transport.pace);
    exporter.refresh();
    if (!transport.playing) showClock(paused);
    project.touch();
  }
  /** A qué velocidad se toca, para practicar. No es del proyecto. Antes hay que tener los samples estirados, o irían por otro lado. */
  async function setRate(rate: number): Promise<void> {
    await prepareRate(rate);
    for (const { channel } of entries) channel.rate = rate;
    // Cuando ya suenan con lo estirado: a la vez que ellos.
    await Promise.all(entries.map((e) => e.channel.ready()));
    transport.rate = rate;
    song.rate = rate;
    applyTempo(transport.playing ? transport.bpmAt(heardPosition()) : transport.pace);
    $('bpm').parentElement!.dataset.rate = rate === 1 ? '' : `${Math.round(rate * 100)} %`;
  }
  const prepareRate = async (rate: number) => {
    // De uno en uno: una canción entera estirada ocupa lo suyo.
    for (const { channel } of [...entries]) await channel.prepare(rate, song.clips.some((c) => c.audio === channel));
  };
  /** Lo mismo, cuando no sale del campo: tiene que enseñarlo. */
  function putBpm(value: number): void {
    setBpm(value);
    showTempo();
  }
  const tempoHandle = { get bpm() { return transport.bpm; }, set bpm(value: number) { setBpm(value); } };
  /** Lo que se está oyendo. Uno para todos: cuanto más se mira, mejor sabe la hora. */
  const heardClock = new HeardClock(ctx);
  mixer.onLatency = () => { heardClock.late = mixer.latency / ctx.sampleRate; };
  const knobs = new Knobs({ song, now: () => transport.positionAt(heardClock.at()), handle: (id) => handleOf(id, mixer, channelOf, song, tempoHandle) });
  connectKnobs(knobs);
  const showFollows = watchFollows(mixer, knobs);
  /** El nombre completo de un mando, con lo que lleva delante. */
  function describe(id: string): string {
    const order = orderOf(id);
    if (order?.startsWith('scene')) return t('order.scene', { n: order.slice(5) });
    if (order) return order.startsWith('bank') ? t('order.bank', { name: 'ABCD'[Number(order.slice(4)) - 1] }) : t(ORDER_NAMES[order as keyof typeof ORDER_NAMES]);
    const target = parseTarget(id);
    if (!target) return id;
    const { param } = target;
    if ('main' in target) return t(param === 'volume' ? 'main.volume' : param === 'tempo' ? 'tempo' : 'swing');
    if ('channel' in target) {
      const channel = channelOf(target.channel);
      const own = param.startsWith('synth.') ? channel?.synth && (channel.synth.plugin ? plugins.knob(channel.synth.plugin.key, Number(param.slice(6)))?.name : synthParamName(channel.synth.id, param.slice(6)))
        : param.startsWith('sampler.') ? shapeParamName(param.slice(8))
        : param in NOTE_KNOB_LABELS ? t(NOTE_KNOB_LABELS[param])
        : { volume: t('volume'), pan: t('pan'), pitch: t('pitch'), muted: t('on') }[param];
      return `${channel?.name ?? '?'} · ${own ?? param}`;
    }
    const { track, slot } = target;
    const name = trackName(track, mixer.tracks[track].name);
    if (slot === undefined) return `${name} · ${{ volume: t('volume'), pan: t('pan'), separation: t('mixer.separation'), muted: t('on') }[param] ?? param}`;
    const effect = mixer.tracks[track].effects[slot];
    const own = effect?.plugin && /^\d+$/.test(param) ? plugins.knob(effect.plugin.key, Number(param))?.name ?? param : param === 'mix' ? t('effect.mix') : param === 'on' ? t('on') : effect && paramsOf(effect.id).some((p) => p.id === param) ? `${t(`param.${nameOfParam(param as ParamId)}`)}${/^(?:type|freq|gain|q)(\d)$/.exec(param)?.[1].padStart(2, ' ') ?? ''}` : param;
    return `${name} · ${effect ? effectName(effect) : slot + 1} · ${own}`;
  }

  let graph: GraphEditor | undefined;
  let browser: Browser | undefined;
  let roll: PianoRoll | undefined;
  /** Primer paso a la vista. */
  let first = 0;

  /** El tono general y el swing van junto al botón del graph editor: en el título del rack o, en pantallas pequeñas, al pie. */
  function placeSwing(): void {
    const el = document.querySelector('.knob.swing');
    if (el) $('open-graph').before(mainPitch.el, el);
  }

  /** Abre la ventana de un canal, o la cierra si ya lo está. */
  function openChannel(entry: Entry): void {
    const { channel } = entry;
    toggleChannelWindow(windowOf(entry), channel, {
      hint, isEmpty: () => isEmpty(channel), load: (sound) => load(entry, sound), openPreset: (preset) => openPreset(entry, preset),
      presetSample: () => presetSample(channel), bank: bankOf(entry), sing: (singer) => report(audioClips.singChannel(channel, singer)),
      words: { get: () => song.wordsOf(channel), set: (words) => song.write(channel, words) }, devices, stepSeconds: () => 15 / transport.pace, video: openVideo, lyrics: lyricsHost,
      others: () => entries.map((e) => e.channel).filter((c) => c !== channel),
      rack: () => ($('rack').checkVisibility() ? $('rack').getBoundingClientRect() : undefined),
    });
  }

  /** Lo que se acaba de poner no tiene nada todavía: se abre, que es donde se sigue. */
  const thenOpen = (work: Promise<Entry | undefined>) => report(work.then((entry) => { if (entry && !findWindow(windowOf(entry))) openChannel(entry); }));

  /** Pone el canal en el rack, en esa posición. */
  function add(channel: Channel, at = entries.length, id = ++created): void {
    channel.group ??= groups.current;
    channel.setTempo(applied);
    channel.songTempo = transport.bpm;
    channel.rate = transport.rate;
    channel.mainPitch = pitch;
    const entry: Entry = {
      id,
      channel,
      row: createChannelRow(channel, {
        select: () => { if (selected !== entry) select(entry); },
        marks: (e) => marks.click(channel, e),
        mark: () => marks.toggle(channel),
        together: () => marks.together(channel),
        solo: () => marks.solo(channel),
        open() {
          select(entry);
          // La que se quiere ver de un plugin es la suya.
          if (channel.synth?.plugin && !findWindow(windowOf(entry))) plugins.show(channel.synth.plugin.key);
          openChannel(entry);
        },
        menu(x, y) {
          select(entry);
          const all = marks.together(channel);
          const rows = entries.filter((e) => all.includes(e.channel));
          openChannelMenu(channel, x, y, {
            count: all.length, marked: marks.has(channel), mark: () => marks.toggle(channel), solo: () => marks.solo(channel),
            rename(name, color) {
              // El nombre es de este. El color, si cambia, de todos.
              if (color !== channel.color) for (const c of all) if (c !== channel) c.describe(c.name, color);
              channel.describe(name, color);
            },
            load: (file) => report(load(entry, soundOf(file))),
            openPreset: () => pickPreset((preset) => openPreset(entry, preset)),
            save: () => channelExport.save(channel),
            toSample: channel.midi || channel.visual || isEmpty(channel) ? undefined : () => channelExport.channelToSample(channel, x, y),
            insert: (kind) => thenOpen(insertNew(kind, entry)),
            replace: (kind) => thenOpen(replace(entry, kind)),
            newTrack: freeTrack(mixer, entries.map((e) => e.channel)) === MASTER ? undefined : () => {
              const track = freeTrack(mixer, entries.map((e) => e.channel));
              mixer.change(track, { name: all.length > 1 ? channel.group ?? channel.name : channel.name, color: channel.color });
              for (const c of all) c.mixerTrack = track;
            },
            // Las copias de varios, juntas y detrás del último.
            clone: () => report(Promise.all(all.map((c) => c.clone())).then((copies) => {
              let at = Math.max(...rows.map((e) => entries.indexOf(e))) + 1;
              for (const copy of copies) add(copy, at++);
            })),
            remove: () => { for (const e of rows) remove(e); },
            group: () => groups.choose(all, x, y),
            up: moved(entry, -1) ? () => move(entry, -1) : undefined,
            down: moved(entry, 1) ? () => move(entry, 1) : undefined,
            fill: () => openFill(channel, { hint, hold: project.hold, color: colorOf(entry) }),
            toPlaylist: channel.clipSeconds > 0 && !isEmpty(channel) ? () => audioClips.toPlaylist(channel) : undefined,
            freeze: channel.midi || channel.visual || isEmpty(channel) ? undefined : () => report(audioClips.freeze(channel)),
            slice: channel.synth || channel.midi || isEmpty(channel) ? undefined
              : () => openSlicer(channel, { hint, hold: project.hold, tempo: () => transport.pace }),
            others: entries.filter((e) => e !== entry).map((e) => ({ id: e.id, name: e.channel.name })),
            retune: channel.synth || channel.midi || channel.visual || isEmpty(channel) ? undefined
              : () => openPitchEditor(channel, { play: system.play, hint, report, hold: project.hold, key: song.key }),
            separate: channel.synth || channel.midi || channel.visual || isEmpty(channel) ? undefined
              : () => openSeparate(channel, { song, mixer, hint, report, hold: project.hold, insert: audioClips.insert, toPlaylist: audioClips.toPlaylist, alive: (c) => entries.some((e) => e.channel === c) }, x, y),
            silences: channel.synth || channel.midi || channel.visual || isEmpty(channel) || !song.clips.some((c) => c.audio === channel) ? undefined
              : () => openSilences(channel, { song, hint, hold: project.hold }),
            transcribe: !channel.visual && channel.clipSeconds > 0 && !isEmpty(channel)
              ? () => openTranscribe(channel, { song, hint, report, hold: project.hold, tempo: () => transport.pace, create: newChannel }, x, y) : undefined,
            pads: () => showPads(channel),
            midiNotes: () => report(pickMidiNotes(channel, { song, hint: showDone, hold: project.hold }, x, y)),
            detectTempo: channel.synth || channel.midi || channel.visual || isEmpty(channel) ? undefined : () => openDetectTempo(channel, { hint, setBpm: putBpm }, x, y),
            openRoll: () => toggleRoll(true),
            video: channel.visual ? openVideo : undefined,
            toggleGraph,
            graph: graph !== undefined,
          });
        },
        openRoll() {
          select(entry);
          toggleRoll(true);
        },
        drop: (sound) => report(load(entry, sound)),
        dropMidi(file, x, y) {
          select(entry);
          report(midiToNotes(file, channel, { song, hint: showDone, hold: project.hold }, x, y));
        },
        drag(y) {
          const at = entries.findIndex(({ row }) => {
            const { top, bottom } = row.el.getBoundingClientRect();
            return y >= top && y < bottom;
          });
          if (at >= 0) moveTo(entry, at);
        },
        hint,
        fixed: () => song.current.length,
      }),
    };
    channel.id = id;
    channel.onChange(tint);
    channel.onChange(groups.refresh);
    channel.layers = () => entries.flatMap((e) => (e.channel.receives === id && e.channel !== channel ? [e.channel] : []));
    channel.onPlay = (note, velocity, at) => {
      recording?.play(channel, note, velocity, at);
      if (!transport.playing) roll?.pressed(channel, note, velocity);
    };
    channel.onSend = (to, data, time) => sender.send(to, data, time);
    channel.onWheel = (turned) => recording?.wheel(channel, turned);
    channel.onHit = (note, velocity, at) => {
      recording?.hit(channel, note, velocity, at);
      if (transport.playing) return;
      roll?.pressed(channel, note, velocity);
      roll?.released(channel, note);
    };
    channel.onRelease = (note, at) => {
      recording?.release(channel, note, at);
      roll?.released(channel, note);
    };
    channel.onChange(() => mixerView?.refresh());
    $('channels').insertBefore(entry.row.el, entries[at]?.row.el ?? null);
    entries.splice(at, 0, entry);
    entry.row.setVisible(isCompact() ? STEPS : env.rackSteps);
    entry.row.scrollTo(first);
    channel.onChange(project.touch);
    channel.onChange(pluginsMoved);
    song.addChannel(channel);
    // Si ya está sonando, entra en el compás.
    for (const s of transport.segments) channel.follow(s);
    select(entry);
  }

  /** Lleva un canal a ese puesto del rack. */
  function moveTo(entry: Entry, at: number): void {
    const from = entries.indexOf(entry);
    if (at === from || at < 0 || at >= entries.length) return;
    entries.splice(from, 1);
    entries.splice(at, 0, entry);
    arrange();
    project.touch();
  }
  const marks = createRackMarks({ rows: () => entries, selected: () => selected?.channel, hint });
  const groups = createRackGroups({ rows: () => entries, selected: () => selected?.channel, song });
  $('rack-title').querySelector('span')!.after(groups.el);
  /** El rack con ese canal, y los que lleve con él, un puesto antes o después. Si ya no pueden, nada. */
  function moved(entry: Entry, by: number): Entry[] | undefined {
    const all = marks.together(entry.channel);
    // Entre los que se ven: con un grupo elegido, los demás no cuentan.
    const next = blockMove(entries, new Set(entries.filter((e) => all.includes(e.channel))), by, (e) => !e.row.el.hidden);
    return next.some((e, i) => e !== entries[i]) ? next : undefined;
  }
  function move(entry: Entry, by: number): void {
    const next = moved(entry, by);
    if (!next) return;
    const focused = entry.row.el.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
    entries.splice(0, entries.length, ...next);
    arrange();
    project.touch();
    focused?.focus();
    entry.row.el.scrollIntoView({ block: 'nearest' });
    say(t('channel.moved', { name: entry.channel.name, n: entries.indexOf(entry) + 1, all: entries.length }));
  }
  /** Pone las filas en el orden de `entries`. Solo se mueven las que no están en su sitio: moverla suelta lo que tenga cogido. */
  function arrange(): void {
    entries.forEach(({ row }, i) => {
      const before = entries[i - 1]?.row.el;
      const rows = [...$('channels').querySelectorAll(':scope > .channel')];
      if (rows[i] !== row.el) before ? before.after(row.el) : $('channels').prepend(row.el);
    });
    tint();
    if (selected) graph?.show(selected.channel, selected.row.el);
    mixerView?.refresh();
  }

  function remove(entry: Entry): void {
    const at = entries.indexOf(entry);
    if (at < 0) return;
    if (selected === entry) select(entries[at + 1] ?? entries[at - 1]);
    findWindow(windowOf(entry))?.close();
    closeWindowsOf(entry.channel);
    entries.splice(at, 1);
    entry.row.el.remove();
    song.removeChannel(entry.channel);
    pluginsMoved();
    rename((id) => {
      const target = parseTarget(id);
      return target && 'channel' in target && target.channel === entry.id ? undefined : id;
    });
    for (const { channel } of entries) if (channel.receives === entry.id) channel.receives = undefined;
    entry.channel.dispose();
    tint();
    groups.refresh();
    graph?.refresh();
    mixerView?.refresh();
  }

  /** Piano roll y graph editor llevan el color del canal elegido, que sin uno propio depende de su sitio. */
  function tint(): void {
    if (selected) document.documentElement.style.setProperty('--channel', colorOf(selected));
  }
  const colorOf = (entry: Entry) => entry.channel.color ?? `var(--channel-${entries.indexOf(entry) % 5 + 1})`;

  function select(entry: Entry | undefined): void {
    releaseKeys();
    selected = entry;
    for (const e of entries) e.row.setSelected(e === entry);
    groups.refresh();
    // Donde se ve una cosa cada vez, el elegido puede quedar fuera de la pantalla: también el que se acaba de crear.
    if (isCompact() || !grows()) entry?.row.el.scrollIntoView({ block: 'nearest' });
    tint();
    mixerView?.refresh();
    recording?.refresh();
    if (entry) {
      graph?.show(entry.channel, entry.row.el);
      roll?.show(entry.channel);
      findWindow('piano-roll')?.refresh();
    } else {
      if (graph) toggleGraph();
      findWindow('piano-roll')?.close();
    }
  }

  /** Título, autor, género…: lo que se sabe de la canción, aparte de cómo suena. */
  let info: ProjectInfo = {};
  /** La letra, y quien la enseña. */
  let lyrics: LyricLine[] = [];
  const lyricsShown = new Set<() => void>();
  /** Lo que lee la canción entera, si hay algo abierto que lo haga. */
  let songMoved = () => {};
  const showSheet = () => openSheet({
    song, lyrics: () => lyrics, info: () => info, name: lyricsHost.name, bpm: () => Math.round(transport.bpm * 100) / 100,
    onChange(listener) {
      songMoved = listener;
      lyricsShown.add(listener);
      return () => {
        songMoved = () => {};
        lyricsShown.delete(listener);
      };
    },
  });
  const setLyrics = (lines: LyricLine[]) => {
    lyrics = lines;
    for (const show of lyricsShown) show();
  };
  const songMap = () => ({ bpm: transport.bpm, points: song.tempoPoints, length: Infinity, offset: 0 });
  /** El paso de la canción que se oye o, parada, donde empezará. */
  const songStep = () => (transport.playing ? song.indexAt(heardPosition()) : paused ?? startIndex());
  const lyricsHost: LyricsHost = {
    get: () => lyrics,
    set(lines) {
      setLyrics(lines);
      project.touch();
    },
    onChange(listener) {
      lyricsShown.add(listener);
      return () => lyricsShown.delete(listener);
    },
    step: songStep, playing: () => transport.playing,
    play() {
      setMode('song');
      void resume();
    },
    seek: (step) => seekSong(step),
    secondsOf: (step) => secondsUntil(songMap(), step),
    stepOf: (seconds) => stepAfter(songMap(), seconds),
    info: () => info, name: () => project.name || t('file.untitled'),
    sung: () => song.sung(),
    sheet: showSheet,
  };
  function capture(): ProjectState {
    return {
      version: PROJECT_VERSION,
      info,
      ...(lyrics.length > 0 && { lyrics }),
      bpm: transport.bpm,
      volume: mixer.volume,
      swing: song.swing,
      ...(song.crossfade && { crossfade: true }),
      pitch,
      channels: entries.map(({ id, channel }) => {
        const { params, ...settings } = channel.settings;
        return { id, sample: library.idOf(channel.source), ...settings, params: { ...params, ...packCut(params) } };
      }),
      patterns: song.patterns.map(({ id, name, color, notes, words, lanes, length, curve }) => ({
        id, name, color, ...(curve && { curve }), ...(lanes.size > 0 && { lanes: packLanes(lanes) }), ...(length !== undefined && { length }),
        notes: Object.fromEntries(entries.flatMap(({ id, channel }) => {
          const own = notes.get(channel);
          return own?.length ? [[id, own.map(packNote)]] : [];
        })),
        ...(words.size > 0 && { words: Object.fromEntries(entries.flatMap(({ id, channel }) => (words.has(channel) ? [[id, words.get(channel)!]] : []))) }),
      })),
      lastPattern: song.lastPattern,
      ...packArrangement(song.arrangement),
      ...((song.arrangements.length > 1 || song.arrangement.name) && { arrangements: {
        at: song.arrangements.indexOf(song.arrangement), name: song.arrangement.name,
        others: song.arrangements.filter((a) => a !== song.arrangement).map((a) => ({ name: a.name, ...packArrangement(a) })),
      } }),
      mixer: mixer.state,
      links: links.list.filter((l) => !orderOf(l.target)),
      ...(mixer.follows.length > 0 && { follows: [...mixer.follows] }),
      ...(!isPlain(jam) && { jam }),
      ...(song.key && { key: song.key }),
    };
  }

  /** Los canales que ya están se aprovechan, para no cortar lo que suena ni cerrar sus ventanas. */
  async function apply(state: ProjectState, pattern: number, fresh: boolean): Promise<void> {
    wake();
    recording?.stop();
    const known = new Map(fresh ? [] : entries.map((e) => [e.id, e.channel]));
    // Primero todo lo que tarda. El sample que ya tiene un canal sale de la biblioteca siendo el mismo.
    const samples = await Promise.all(state.channels.map((c) => library.get(c.sample)));
    const channels = await Promise.all(state.channels.map((c, i) =>
      known.get(c.id) ?? Channel.create(ctx, c.name, samples[i], master, { ...c, tempo: state.bpm })));
    await Promise.all(channels.map((channel, i) =>
      (channel.source === samples[i] ? undefined : channel.load(state.channels[i].name, samples[i], state.channels[i].fx))));

    if (fresh) {
      browser?.songGone();
      closeWindowsOf(song);
      findWindow('practice')?.close();
      halt();
      // Se ha abierto otra por su cuenta: se acabó el concierto.
      if (!stage.loading) stage.stop();
      opened++;
    findWindow('reference')?.close();
    }
    for (const e of [...entries]) if (!channels.includes(e.channel)) remove(e);
    channels.forEach((channel, i) => {
      const { id } = state.channels[i];
      if (!known.has(id)) add(channel, i, id);
      channel.restore(settingsOf(state.channels[i]));
    });
    // Al deshacer un cambio de orden, las filas que ya estaban vuelven a su puesto.
    entries.sort((a, b) => channels.indexOf(a.channel) - channels.indexOf(b.channel));
    arrange();
    padsWindow?.refresh();
    created = Math.max(created, ...state.channels.map((c) => c.id));

    mixer.restore(state.mixer);
    mixer.volume = state.volume;
    mainVolume.refresh();
    setPitch(state.pitch);
    mainPitch.refresh();
    links.list = [...state.links, ...env.midi.links];
    settings.refresh();
    mixer.follows = state.follows ?? [];
    jam = state.jam ?? newJam();
    jamView?.refresh();
    info = state.info;
    setLyrics(state.lyrics ?? []);
    infoEditor.refresh();
    restoreSong(song, state, channels, pattern);
    transport.bpm = state.bpm;
    applied = NaN;
    applyTempo(transport.pace);
    showTempo();
    showClock();
    if (fresh) {
      song.start = 0;
      patternStart = 0;
      groups.reset();
      playlist?.setPosition(0);
      select(entries[0]);
      // En pantallas pequeñas, lo abierto se enseña.
      if (isCompact()) findWindow('browser')?.close();
      if (state.windows) placeWindows(state.windows);
      switchMode(state.mode ?? 'pattern');
      if (state.open) setOpenWindows(state.open, titleOf);
    }
    markSilent();
  }
  /** Las ventanas y el rack, donde estaban en ese proyecto. */
  function placeWindows({ rack: at, ...windows }: Record<string, Place>): void {
    setWindowPlaces(windows);
    if (!at) return;
    rack.place(workspace().left + at.left, at.top);
    if (at.out) rack.out = true;
    else rack.contain();
    placed = true;
  }
  const infoEditor = createInfoEditor({
    get: () => info,
    set(next) {
      info = readInfo(next);
      project.touch();
    },
  });
  /** Los archivos que usa un canal: su sample y, si es una foto o un vídeo, el suyo. */
  const filesOf = (channel: Channel) => [library.idOf(channel.source), ...(channel.visual?.media ? [channel.visual.media.id] : [])];
  mixer.samples = (id) => library.get(id);
  mixer.addSample = async (file) => {
    const sample = await library.add(file);
    return { id: library.idOf(sample), seconds: sample.channels[0].length / sample.sampleRate };
  };
  const missingNow = () => library.missingOf([...entries.flatMap(({ channel }) => filesOf(channel)), ...impulsesOf(mixer.state).map((i) => i.id)]);
  const project = createProject({
    capture, apply, beforeSave: () => plugins.capture(), settle: () => recording?.stop(), rested: () => waves.touch(), busy: () => (recording?.capturing ?? false) || tape.on || song.live !== undefined || stage.on, pattern: () => song.current.id, isTyping, hint,
    opened() {
      // Abrir algo ya es empezar por algún sitio.
      findWindow('welcome')?.close();
      void missing.check();
    },
    missing: () => missingNow().length, showMissing: () => missing.open(), exportAudio: () => exporter.open(),
    editInfo: () => infoEditor.open(), arranged, templates: () => TEMPLATES.map((id) => ({ label: t(`template.${id}`), run: () => useTemplate(id) })), filesChanged: () => browser?.refresh(),
    // El rack, desde el borde del espacio de trabajo: se mueve con él al abrir o cerrar el panel.
    layout: () => ({
      windows: { ...windowPlaces(), ...(placed && { rack: { left: rack.left - workspace().left, top: rack.top, width: 0, ...(rack.out && { out: true }) } }) },
      open: openWindows(), mode: song.mode,
    }),
  }, library, env);
  const welcome = () => openWelcome({
    template: useTemplate, demos: () => browser?.showDemos(),
    done() {
      if (!env.welcome) return;
      env.welcome = false;
      report(saveEnvironment(env));
    },
  });
  const useTemplate = (id: TemplateId) => project.openState(buildTemplate(id, kitNames), '', () => setMode(id === 'podcast' ? 'song' : 'pattern'));
  onPlaced(project.keepLayout);
  onFront(project.keepLayout);
  mixer.onChange(project.touch);
  const pluginsMoved = connectPlugins({
    mixer, knobs, hint: showDone, sampleRate: ctx.sampleRate, touch: project.touch, channels: () => entries,
    settings: () => showSettings('plugins'),
  });
  mixer.onChange(pluginsMoved);
  usePresets(env, () => report(saveEnvironment(env)));
  const midi = new Midi();
  /** Abre la configuración por esa parte. */
  function showSettings(section: SettingsSection): void { settings.show(section); }
  const midiLog = new MidiLog();
  const midiLight = createMidiLight($<HTMLButtonElement>('midi-light'), midi, () => showSettings('midi'));
  midi.onTraffic = (traffic) => {
    midiLight.see(traffic);
    midiLog.add(traffic);
  };
  const sender = new MidiSender({
    outputs: () => midi.outputs, transport, parts: () => entries.map((e) => e.channel),
    heard: () => heardClock.at(), now: () => performance.now(),
  });
  sender.clock = env.midi.clock;
  const devices = {
    names: () => [...new Set(midi.outputs.map((o) => o.name))],
    connect: () => showSettings('midi'),
  };
  // En segundo plano el navegador solo despierta la página una vez por segundo: se manda con más adelanto.
  const sendAhead = () => {
    // Los cambios de tempo, antes de que les toque.
    song.ahead();
    transport.extend(document.hidden ? 2 : 0.5);
    sender.tick(document.hidden ? 1.5 : 0.15);
  };
  setInterval(sendAhead, 25);
  document.addEventListener('visibilitychange', sendAhead);
  /** Para avisar a las ventanas de los canales cuando se conecta o se va un equipo. */
  let known = '';
  const player = new LivePlayer((heard) => (entries.find((e) => e.channel.midiIn === heard) ?? selected)?.channel, () => env.midi,
    (channel, note) => entries.filter((e) => hitBy(e.channel.pads, { channel, note })).map((e) => e.channel));
  const resting = new Map<string, ReturnType<typeof setTimeout>>();
  links.onMove = (id, value) => {
    knobs.move(id, value);
    hint(`${describe(id)}: ${knobText(knobs, id, value)}`);
    // Un mando MIDI no dice cuándo se suelta: se da por suelto cuando deja de moverse.
    clearTimeout(resting.get(id));
    resting.set(id, setTimeout(() => knobs.release(id), SETTLED));
  };
  links.valueOf = (id) => knobs.valueOf(id);
  /** Los golpes dados desde un equipo para marcar el tempo, en segundos. */
  let taps: number[] = [];
  /** Lo que se pide desde un equipo: lo mismo que con su botón. */
  const orders: Record<Order, () => void> = {
    setNext: () => void stage.advance(performance.now() / 1000), setBack: () => void stage.back(),
    play: () => $('play').click(), stop: () => $('stop').click(), previous: () => $('pattern-previous').click(), next: () => $('pattern-next').click(),
    // Con el JAM a la vista, graba una vuelta suya. Si no, se empieza sin preguntar cómo.
    record: () => (jamView?.el.checkVisibility() ? jamView.record() : recording?.toggle()),
    silence: () => {
      const view = jamView ?? launcher;
      if (view) view.silence();
      else if (song.live) halt();
      entries.forEach(({ channel }) => channel.silence());
    },
    bank1: () => jamView?.showBank(0), bank2: () => jamView?.showBank(1), bank3: () => jamView?.showBank(2), bank4: () => jamView?.showBank(3),
    scene1: () => launcher?.scene(0), scene2: () => launcher?.scene(1), scene3: () => launcher?.scene(2), scene4: () => launcher?.scene(3),
    scene5: () => launcher?.scene(4), scene6: () => launcher?.scene(5), scene7: () => launcher?.scene(6), scene8: () => launcher?.scene(7),
    undo: () => $('undo').click(), redo: () => $('redo').click(), metronome: () => $('metronome').click(),
    mode: () => setMode(song.mode === 'song' ? 'pattern' : 'song'), tap: () => {
      taps = [...taps.slice(-15), performance.now() / 1000];
      const bpm = tapTempo(taps);
      if (bpm !== undefined) putBpm(Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(bpm))));
    },
  };
  links.onOrder = (order) => orders[order]();
  links.onChange = () => {
    // Las órdenes son del programa: valen en todas las canciones.
    const mine = links.list.filter((l) => orderOf(l.target));
    if (JSON.stringify(mine) !== JSON.stringify(env.midi.links)) {
      env.midi.links = mine;
      report(saveEnvironment(env));
    }
    project.touch();
    settings.refresh();
  };
  const linking = createLinking({ links, describe });
  connectFollows(mixer, describe);
  midi.onMessage = ({ message, time }) => {
    // Tocar un teclado MIDI no cuenta como gesto: el sonido sigue parado hasta el primero en la página.
    if (message.type === 'on' && ctx.state !== 'running') {
      wake();
      hint(t('midi.click'));
    }
    // Mientras se eligen los pads, un golpe es para eso.
    if (padsWindow && message.type === 'on') {
      padsWindow.learn({ channel: message.channel, note: message.note });
      return player.receive(message, time);
    }
    if (links.receive(message, time)) return;
    if (message.type === 'on' && launcher?.hit(message.note)) return;
    if (message.type === 'on' && jamView?.note(message.note, true, time, message.velocity / 127)) return;
    if (message.type === 'off' && jamView?.note(message.note, false, time)) return;
    player.receive(message, time);
  };
  /** Los que se han soltado solos: tocando, nadie mira la configuración. */
  const gone = new Set<string>();
  midi.onLost = (name) => {
    player.reset();
    if (!name) return;
    gone.add(name);
    showError(t('midi.lost', { name }));
  };
  midi.onChange = () => {
    for (const { name } of midi.inputs) if (gone.delete(name)) showDone(t('midi.back', { name }));
    settings.refresh();
    midiLight.refresh();
    const names = devices.names().join();
    if (names === known) return;
    known = names;
    for (const { channel } of entries) {
      if (!channel.midi) continue;
      sender.program(channel.midi);
      channel.describe(channel.name, channel.color);
    }
  };
  const kitNames = createKit().map(({ name }) => name);
  /** Cómo siguen el playlist y el piano roll la reproducción. Es del programa: va en el entorno. */
  const follow: Following = {
    get: () => env.follow,
    set(mode) {
      env.follow = mode;
      report(saveEnvironment(env));
    },
  };
  /** La onda de los patrones del playlist. De fábrica, donde calcularlas no se nota: ni en un móvil ni con dos núcleos. */
  const wantsWaves = () => env.waves ?? (navigator.hardwareConcurrency >= 4 && !matchMedia('(pointer: coarse)').matches);
  const waves = new PatternWaves({
    capture,
    wanted: () => [...new Set(song.clips.flatMap((c) => (c.pattern && !c.pattern.curve ? [c.pattern] : [])))].map((p) => ({ id: p.id, length: song.patternLength(p) })),
    render: (state, signal) => renderProject(state, (id) => library.get(id), { ending: 'cut', sampleRate: WAVE_RATE, signal }),
    // Con pocos núcleos, no mientras suena.
    busy: () => !playlist || (transport.playing && navigator.hardwareConcurrency < 8),
    ready: () => playlist?.refresh(),
  });
  const assistant = createAssistant(env, useTool);
  function environmentChanged(): void {
    listenWell();
    speedUp();
    setGrows(env.overflow);
    // Se vuelve a leer todo, como al cambiar de idioma.
    if (showNotes(env.notes)) void setLanguage(language());
    widen();
    listen();
    sender.clock = env.midi.clock;
    links.list = [...links.list.filter((l) => !orderOf(l.target)), ...env.midi.links];
    clock.refresh();
    visualizer.refresh();
    browser?.refresh();
    refreshPresets();
  }
  followEnvironment(env, () => {
    environmentChanged();
    settings.refresh();
  });
  const settings = createSettings(env, {
    welcome,
    hint, midi, assistant, midiLog, links, describe, onLoad: (listener) => mixer.onLoad(listener),
    linking: {
      ...linking,
      start() {
        // Taparía los mandos.
        findWindow('settings')?.close();
        linking.start();
      },
    },
    onChange: environmentChanged,
    audio: {
      ...audio,
      async restart() {
        await Promise.all([project.settle(), saveEnvironment(env)]);
        location.reload();
      },
    },
  });
  $('settings').onclick = () => settings.toggle();
  const missing = createMissing(env, {
    list: () => missingNow().map((ref) => ({
      ref, users: [...entries.filter(({ channel }) => filesOf(channel).includes(ref.id)).map(({ channel }) => channel.name),
        ...impulsesOf(mixer.state).filter((i) => i.id === ref.id).map((i) => trackName(i.track, mixer.tracks[i.track].name))],
    })),
    async provide(ref, file) {
      await decoding(file, library.provide(ref.id, file));
      media.forget(ref.id);
    },
    found: project.relink,
    addFolder: () => settings.addFolder('folders'),
    hint,
  });
  const exporter = createExport({
    capture, range: () => (song.mode === 'song' ? song.range : undefined), sampleRate: ctx.sampleRate, sample: (id) => library.get(id), media,
    pattern: () => ({ id: song.current.id, name: patternName(song.current) }),
    name: () => project.name || t('file.untitled'),
    missing: () => missingNow().length,
    lanes: () => lanes(env.performance.cores),
    precision: {
      get: exportPrecision,
      set(precision) {
        env.audio = { ...env.audio, exportPrecision: precision };
        void saveEnvironment(env);
        settings.refresh();
      },
    },
  });
  const isEmpty = (channel: Channel) => !channel.visual?.media && (!channel.synth || playsSample(channel.synth.id)) && !channel.midi && library.idOf(channel.source) === EMPTY;
  /** Señala los canales que no suenan, porque están vacíos o les falta el sample. */
  function markSilent(): void {
    for (const { channel, row } of entries) {
      row.el.classList.toggle('missing', library.missingOf(filesOf(channel)).length > 0);
      row.el.classList.toggle('empty', isEmpty(channel) && (!channel.visual || channel.visual.id === 'media'));
    }
    browser?.refresh();
  }

  // Lo cancelado no es un error.
  const report = (work: Promise<void>) => void work.catch((e: Error) => { if (e.name !== 'AbortError') showError(e.message); });
  const {
    load, openPreset, replace, presetSample, bankOf, insertMedia, insertSound, insertNew, newChannel, setPreset, decoding, preview, stopPreview, trial, use,
  } = createChannelSounds({
    system, library, mixer, devices, entries, add, select, selected: () => selected, isEmpty, markSilent, hint, report,
    addMedia: (sound) => audioClips.addMedia(sound),
    async putChannel({ project: from, samples, external }, at) {
      library.store(samples, external);
      const before = capture();
      const after = at ? putChannel(before, at.id, from) : bringChannels(before, from, { channels: [from.channels[0].id], notes: false, effects: true });
      await project.change(after, song.current.id);
      const entry = at ? entries.find((e) => e.id === at.id) : entries[entries.length - 1];
      markSilent();
      if (entry) select(entry);
    },
  });
  const channelExport = createChannelExport({
    ctx, library, compression: () => env.compression, precision: exportPrecision, project, capture, opened: () => opened, report: (work) => report(work.then(() => {})),
    async insert(sound) {
      await insertSound(sound);
      return entries[entries.length - 1].channel;
    },
  });
  const audioClips = createAudioClips({
    ctx, song, mixer, project, hint: showDone, report, capture, precision: exportPrecision,
    channels: () => entries.map((e) => e.channel),
    remove(channel) {
      const entry = entries.find((e) => e.channel === channel);
      if (entry) remove(entry);
    },
    async insert(sound) {
      await insertSound(sound);
      return entries[entries.length - 1].channel;
    },
    insertMedia,
    sample: (id) => library.get(id), opened: () => opened, latency: () => audioInput.latency + mixer.latency / ctx.sampleRate,
    showPlaylist: () => { if (!playlist) $('open-playlist').click(); }, arranged,
  });
  $('add').onclick = () => {
    const { left, bottom } = $('add').getBoundingClientRect();
    // Si no cabe debajo, el menú se recoloca solo.
    const { current } = song;
    openAddMenu(left, bottom, (kind) => thenOpen(insertNew(kind)), undefined, current.curve ? [] : [[{ label: t('session.menu'), run: () => playSession(current) }]],
      [{ label: t('channel.pick'), run: () => browser?.showInstruments() }, {
        label: t('channelFile.open'), run: () => report(pickFile(CHANNEL_FILE).then((picked) => picked && insertSound(soundOf(picked.file)))),
      }, {
        label: t('bring.menu'), run: () => report(project.pick().then((file) => file && bringFile(file, left, bottom))),
      }]);
  };
  /** Pregunta qué canales de otra canción se quieren y los pone detrás de los que hay, en un solo paso del historial. */
  function bring(name: string, from: Pick<ProjectFile, 'project' | 'samples' | 'external'>, x: number, y: number): void {
    openBring(name, from.project, x, y, (brought) => report((async () => {
      library.store(from.samples, from.external);
      const before = capture();
      const after = bringChannels(before, from.project, brought);
      await project.change(after, song.current.id);
      select(entries[before.channels.length]);
      showDone(t('bring.done', { name, n: brought.channels.length, patterns: after.patterns.length - before.patterns.length }));
    })()));
  }
  const bringFile = async (file: File, x: number, y: number) => bring(file.name.replace(/\.[^.]+$/, ''), await project.decode(file), x, y);

  dropSound($('workspace'), (sound) => report(insertSound(sound)), (sounds) => report(audioClips.insertAll(sounds, insertSound)));
  // Una canción, una mezcla, un tema o un entorno se pueden soltar en cualquier parte.
  // Nada de lo que se suelte debe sacar al navegador de la página.
  const mixerFiles = createMixerFiles(mixer, () => env.compression, hint);
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files[0];
    const done = e.defaultPrevented;
    e.preventDefault();
    if (done || !file) return;
    const { name } = file;
    if (isSong(name)) project.openFile(async () => file);
    // Una pista va a la elegida en el mixer, o a la del canal elegido si está cerrado.
    else if (isMixer(name)) mixerFiles.open(file, mixerView?.current() ?? selected?.channel.mixerTrack ?? MASTER);
    else if (isTheme(name)) settings.openTheme(file);
    else if (isEnvironment(name)) settings.openEnvironment(file);
  });

  const stepScroll = createStepScroll((to) => {
    first = to;
    for (const { row } of entries) row.scrollTo(to);
    graph?.scrollTo(to);
  }, hint);
  $('foot').append(stepScroll.el);
  /** Los pasos a la vista: en pantallas pequeñas, siempre un compás. */
  const visibleSteps = () => (isCompact() ? STEPS : grows() ? env.rackSteps : Math.min(env.rackSteps, stepsThatFit()));
  /** Los que caben a lo ancho en el espacio de trabajo. */
  const stepsThatFit = () => {
    const { left, right } = workspace();
    // Lo que va antes de los pasos, y el borde de detrás.
    const around = stepScroll.el.getBoundingClientRect().left - $('rack').getBoundingClientRect().left + 20;
    return Math.max(STEPS, Math.floor((right - left - around - 8) / (STEP_PX * STEPS_PER_BEAT)) * STEPS_PER_BEAT);
  };
  function widen(): void {
    const count = visibleSteps();
    $('rack').style.setProperty('--steps', String(count));
    for (const { row } of entries) row.setVisible(count);
    stepScroll.setVisible(count);
    graph?.setVisible(count);
  }
  $('rack').append(createRackEdge({
    hint, get: visibleSteps,
    set(steps) {
      env.rackSteps = steps;
      widen();
    },
    done: () => report(saveEnvironment(env)),
  }));

  const play = $<HTMLButtonElement>('play');
  /** Donde no cabe el botón de parar, reproducir para. */
  const noStop = () => getComputedStyle($('stop')).display === 'none';
  const rack = makeMovable($('rack'), $('rack-title'), () => project.keepLayout());
  let placed = false;
  function layOut(): void {
    // Sin título, sus botones van en el pie.
    if (isCompact()) {
      $('add').after($('open-graph'));
      // En vertical, el pie va lleno.
      if (document.documentElement.dataset.compact === 'tall') $('channels').before(groups.el);
      else $('add').after(groups.el);
    } else {
      $('rack-title').querySelector('span')!.after(groups.el);
      $('rack-title').append($('open-graph'));
    }
    placeSwing();
    widen();
    // Sin botón de parar, reproducir para: su ayuda lo dice.
    play.dataset.keys = noStop() ? 'Space' : 'Ctrl+Space';
    tag(play, 'title', noStop() ? 'play.alone' : 'play.tip');
    if (!isCompact()) {
      const area = $('workspace').getBoundingClientRect();
      // Si el navegador encoge, el rack no tiene otra forma de volver a la vista.
      if (placed) rack.place(rack.left, rack.top);
      else rack.place(area.left + scrollX + 24, area.top + scrollY + 16);
      placed = true;
      if (isTouch()) {
        rack.uncover();
        uncoverWindows();
      }
    }
    graph?.refresh();
  }
  onLayout(layOut);
  // Con sitio de menos se ven menos pasos, y los canales que no caben se desplazan dentro del rack.
  let fitted = visibleSteps();
  const refit = () => {
    if (!isCompact() && !grows() && fitted !== visibleSteps()) widen();
    fitted = visibleSteps();
    $('rack').classList.toggle('tall', !isCompact() && $('channels').scrollHeight > $('channels').clientHeight + 1);
  };
  addEventListener('resize', refit);
  new ResizeObserver(refit).observe($('channels'));
  let edge = $('workspace').getBoundingClientRect().left;
  browser = createBrowser(env, {
    files: project.files, factory: createKit().map(({ name }) => ({ name, source: `kit:${name}` })),
    preview: (sound) => report(preview(sound)), hint, findPlugins: () => showSettings('plugins'),
    use(sound, x, y) {
      const { plugin } = sound;
      if (!plugin || plugin.instrument) return use(sound, x, y);
      // Un efecto, a la pista que se esté mirando, en su primera ranura libre.
      const track = mixerView?.current() ?? selected?.channel.mixerTrack ?? MASTER;
      const slot = Array.from({ length: SLOTS }, (_, i) => i).find((i) => !mixer.tracks[track].effects[i]);
      const args = { name: plugin.name, track: trackName(track, mixer.tracks[track].name) };
      if (slot === undefined) return showError(t('plugins.full', args));
      mixer.setEffect(track, slot, 'plugin', placePlugin(plugin));
      showDone(t('plugins.placed', args));
    },
    insert: (sound) => report(insertSound(sound)),
    toSample: (sound, x, y) => report(trial(sound).then((found) => {
      if (found) channelExport.toSample(sound.name.replace(/\.md\w+$/, ''), found.notes[0], found.seconds, async () => found, x, y);
    })),
    setlist: { open: () => openSetlist(setlist), add: ({ name, open, handle }) => report((async () => {
      const title = name.replace(/\.[^.]+$/, '');
      await addToSetlist(setlist, [{ name: title, source: handle ?? await open() }]);
      showDone(t('setlist.added', { name: title }));
    })()) },
    openSong: ({ open, handle }, opened) => project.openFile(open, handle, opened),
    bringFrom: ({ open }, x, y) => report(open().then((file) => bringFile(file, x, y))),
    demos: DEMOS.map((id) => ({
      name: `demo.${id}` as const,
      genre: DEMO_INFO[id].genre,
      bring: (x, y) => bring(t(`demo.${id}`), { project: buildDemo(id, kitNames, t(`demo.${id}`), t('demo.turn')), samples: [], external: [] }, x, y),
      open(opened) {
        const state = buildDemo(id, kitNames, t(`demo.${id}`), t('demo.turn'));
        project.openState(state, t(`demo.${id}`), () => {
          opened();
          // Las que dicen qué ventanas llevan ya las abren solas.
          if (state.open) return;
          arranged();
          // La de vídeo de la canción anterior se quedaría abierta y vacía.
          if (!state.channels.some((c) => c.visual)) findWindow('video')?.close();
        });
      },
    })),
    addFolder: settings.addFolder, allow: settings.allow,
    moved() {
      const { left } = $('workspace').getBoundingClientRect();
      if (isCompact() || left === edge) return;
      // El rack se mueve con el espacio de trabajo: así vuelve a su sitio al cerrar el panel.
      if (placed) rack.place(rack.left + left - edge, rack.top);
      rack.uncover();
      edge = left;
      refit();
      uncoverWindows();
    },
  });
  $('open-browser').onclick = browser.toggle;
  /** Abre o cierra el rack de canales. */
  function toggleRack(): void {
    // En el móvil es una pestaña.
    if (isCompact()) return;
    const closed = $('rack').classList.toggle('closed');
    $('open-rack').setAttribute('aria-pressed', String(!closed));
  }
  $('open-rack').onclick = toggleRack;
  layOut();
  addEventListener('resize', layOut);

  const swing = knob({
    label: 'swing', min: 0, max: 100, reset: 0, hint,
    get: () => Math.round(song.swing * 100),
    change: (v) => { song.swing = v / 100; },
    format: (v) => `${v} %`,
    target: () => mainTarget('swing'),
  }, 'swing');
  tag(swing.el, 'title', 'swing.tip');
  $('open-graph').before(mainPitch.el, swing.el);
  const clock = createClock($<HTMLButtonElement>('clock'), env, () => {
    settings.refresh();
    report(saveEnvironment(env));
  });
  const visualizer = createVisualizer($<HTMLButtonElement>('visualizer'), system, mixer, env, () => {
    settings.refresh();
    report(saveEnvironment(env));
  });
  createLoad($('cpu'), mixer, ctx);
  /** Dónde empieza lo que va a sonar, dentro de la vuelta. */
  const startIndex = () => {
    if (song.mode === 'song') return song.playFrom(song.start);
    return patternStart < song.length ? patternStart : 0;
  };
  /** El visor de los canales de vídeo. */
  function openVideo(): void {
    toggleVideo({
      layers: () => entries.map((e) => e.channel),
      // Parado, donde empezará, contado como la secuencia: desde el principio de la vuelta.
      step: (sequence) => (transport.playing ? heardPosition()
        : sequence.offset + (paused ?? startIndex()) - (song.mode === 'song' ? song.loopStart : 0)),
      info: () => info,
      lyrics: () => lyrics, songStep, media,
      // Los clips van contados desde donde empieza la vuelta.
      seconds: (step) => lyricsHost.secondsOf(step + (song.mode === 'song' ? song.loopStart : 0)), rate: () => transport.rate,
      channels: () => entries.map((e) => e.channel), playing: () => transport.playing, play: () => $('play').click(),
      stepSeconds: () => 15 / applied, device: () => env.audio.input?.id ?? '',
      system,
    });
  }
  /** Lo que enseña el piano roll parado: dónde empezará el patrón, si no es al principio. */
  const stoppedRoll = () => (song.mode === 'pattern' && patternStart > 0 ? startIndex() : undefined);
  /** El reloj, en ese paso de la vuelta. */
  /** Segundos desde el principio de la canción (o del patrón) hasta ese paso, con los cambios de tempo. */
  const songSeconds = (index: number) => secondsUntil({ bpm: transport.bpm, points: song.tempoPoints, length: Infinity, offset: 0 }, index);
  const showClock = (index = startIndex()) => clock.show(songSeconds(index), songSeconds(song.end), transport.playing);
  let playlist: Playlist | undefined;
  media.onReady = () => playlist?.refresh();
  /** Posición ya mostrada, en pasos del transporte. */
  let shown = 0;
  let frame = 0;
  /** Dónde se dejó en pausa, dentro de la vuelta. Parado del todo, nada. */
  let paused: number | undefined;
  /** Lo más lejos que se ha oído desde que se pulsó play: el cabezal no vuelve atrás aunque el reloj del audio baile. */
  let heardStep = -Infinity;
  /** El paso del transporte que se está oyendo ahora, con la hora exacta de la salida (`currentTime` va a saltos). */
  const heardPosition = () => (heardStep = Math.max(heardStep, transport.positionAt(heardClock.at())));
  transport.onSegment = (segment) => {
    metronome.follow(segment);
    entries.forEach(({ channel }) => channel.follow(segment));
    mixer.follow(segment);
    sender.follow(segment);
    sendAhead();
  };
  const screen = keepAwake(() => transport.playing || stage.on);
  const awake = () => {
    screen();
    tellPlaying(transport.playing);
  };
  addEventListener('visibilitychange', awake);
  /** Con `live`, lo que se lance en él, en vez del patrón o la canción. */
  function start(delay = 0, from = startIndex(), live?: Launcher): void {
    recording?.stop();
    launcher?.tick();
    jamView?.tick();
    if (transport.playing) transport.stop();
    song.live = live;
    song.rewind(from);
    transport.play(from, delay);
    paused = undefined;
    heardStep = -Infinity;
    shown = from;
    frame ||= nextFrame(showPosition);
    play.setAttribute('aria-pressed', 'true');
    showFollows(true);
    awake();
  }
  /** Para. Con `at`, en pausa ahí; si no, vuelve a donde se había empezado. */
  function halt(at?: number): void {
    recording?.stop();
    launcher?.tick();
    jamView?.tick();
    if (transport.playing) transport.stop();
    song.live = undefined;
    paused = at;
    play.setAttribute('aria-pressed', 'false');
    showFollows(false);
    awake();
    dropFrame(frame);
    showPosition();
  }
  /** Sigue donde se dejó, o empieza. */
  async function resume(): Promise<void> {
    await ctx.resume();
    // Sin tarjeta, esto no acaba hasta que vuelve: que lo pulsado mientras tanto no empiece varias veces.
    if (!transport.playing) start(0, paused ?? startIndex());
  }
  function pause(): void {
    // Lo lanzado no se puede retomar a medias.
    if (song.live) return halt();
    halt(song.indexAt(Math.max(transport.segment?.step ?? 0, heardPosition())));
  }
  /** La barra espaciadora: reproduce o para del todo. */
  async function togglePlay(): Promise<void> {
    if (transport.playing) halt();
    else await resume();
  }
  function showPosition(): void {
    frame = 0;
    recording?.tick();
    const position = heardPosition();
    const last = transport.playing ? Math.floor(position) : -1;
    const heard = transport.playing ? Math.max(shown, position) : shown;
    // Antes del primer paso todavía no suena nada.
    const index = last >= 0 && position >= shown ? song.indexAt(last) : -1;
    for (const { channel, row } of entries) {
      // En modo canción, los pasos a la vista pueden no ser los que suenan.
      row.setNow(song.mode === 'pattern' && !song.live ? index : -1);
      if (channel.soundsIn(shown, heard) && (knobs.movingTo(channel.target('muted')) ?? 0) < 0.5) row.flash();
    }
    // El cabezal avanza sin saltar de paso en paso. En pausa, se queda donde se paró.
    const exact = index >= 0 ? song.indexAt(position) : transport.playing ? undefined : paused;
    knobs.show(exact);
    applyTempo(transport.playing ? transport.bpmAt(position) : transport.pace);
    // Con un bucle, parado, se ve dónde empezará: dentro de él.
    playlist?.setPosition(song.mode === 'song' && !song.live ? exact ?? startIndex() : song.start, index >= 0);
    if (index >= 0 && !song.live && heard > shown) {
      const [from, to] = [song.indexAt(shown), song.indexAt(heard)];
      // Al dar la vuelta, desde su principio.
      playlist?.light(to < from ? song.mode === 'song' ? song.loopStart : 0 : from, to);
    }
    launcher?.tick();
    jamView?.tick();
    // Dónde ha llegado de la vuelta: al volver atrás, ha dado otra.
    if (index >= 0 && heard > shown) practice?.heard(song.indexAt(heard));
    // Parado, en el piano roll se ve dónde empezará el patrón, si no es al principio.
    roll?.setPosition(song.mode === 'pattern' && !song.live ? exact ?? stoppedRoll() : undefined, index >= 0);
    events?.setPosition(song.live ? undefined : exact);
    // Hasta que suena el primer paso, el reloj se queda donde empieza.
    showClock(exact ?? (transport.playing ? song.indexAt(shown) : startIndex()));
    shown = heard;
    if (transport.playing) frame = nextFrame(showPosition);
  }
  let practice: Practice | undefined;
  /** Practicar: más despacio o más deprisa, sin tocar la canción. */
  let padsWindow: PadsWindow | undefined;
  function showPads(channel: Channel): void {
    padsWindow ??= openPads({
      hold: project.hold, ready: () => midi.inputs.length > 0,
      channels: () => entries.filter((e) => !e.channel.visual).map((e) => ({ channel: e.channel, color: colorOf(e) })),
      general: (channels) => generalPads(channels.map((c) => ({ name: c.name, synth: c.synth, sample: '', pads: c.pads }))),
      closed: () => { padsWindow = undefined; },
    }, channel);
    padsWindow.choose(channel);
    findWindow('pads')?.raise();
  }
  function practise(): void {
    practice ??= openPractice({
      hint, report, setRate, prepare: prepareRate, bpm: () => transport.bpm,
      what: () => (song.mode === 'pattern' ? 'pattern' : song.range ? 'range' : 'song'),
      play: () => { if (!transport.playing) void resume(); },
      closed: () => { practice = undefined; },
    });
    findWindow('practice')?.raise();
  }
  /** La canción siguiente del repertorio, ya leída. */
  let ahead: { source: SetSong['source']; read: ReturnType<typeof project.readAhead> } | undefined;
  const fileOf = async ({ source }: SetSong) => (source instanceof File ? source : await source.getFile());
  const stage = new Stage({
    prepare(next) {
      const read = fileOf(next).then(project.readAhead);
      // Si falla, se dirá al ponerla.
      read.catch(() => {});
      ahead = { source: next.source, read };
    },
    async load(next) {
      const { source } = next;
      const shown = findWindow('setlist') !== undefined;
      const read = ahead?.source === source ? await ahead.read.catch(() => undefined) : undefined;
      ahead = undefined;
      const file = await fileOf(next);
      // Guardada otra vez desde que se leyó, vale la nueva.
      const fresh = read && read.file.lastModified === file.lastModified && read.file.size === file.size;
      await project.openNow(file, source instanceof File ? undefined : source, fresh ? read.content : undefined);
      // Un patrón no se acaba nunca: suena la canción, si la hay.
      if (song.clips.length > 0) setMode('song');
      // Las ventanas que trae la canción pueden taparlo.
      if (shown) openSetlist(setlist);
    },
    play: resume, playing: () => transport.playing, ended: () => song.mode === 'song' && heardPosition() >= song.end,
    changed() {
      if (song.loops === stage.on) {
        song.loops = !stage.on;
        song.edited();
      }
      clearInterval(staging);
      if (stage.on) staging = window.setInterval(tickStage, 100);
      awake();
      refreshSetlist();
    },
    failed: (e) => showError(e.message),
  });
  let staging = 0;
  function tickStage(): void {
    stage.tick(performance.now() / 1000);
    // La última ha acabado.
    if (!stage.on) halt();
  }
  const setlist: SetlistHost = {
    stage, hint, report, save: saveSetlist,
    pick: async () => (await project.pickSeveral()).map(({ file, handle }): SetSong => ({ name: file.name.replace(/\.[^.]+$/, ''), source: handle ?? file })),
    current: project.source,
    async allow(songs) {
      for (const { source } of songs) {
        const asked = source as { requestPermission?(options: object): Promise<PermissionState> };
        // Si no lo da, ya se dirá al ponerla.
        await asked.requestPermission?.({ mode: 'read' }).catch(() => {});
      }
    },
    advance: () => stage.advance(performance.now() / 1000),
  };
  loadSetlist().then((list) => { stage.list = list; refreshSetlist(); }, (e: Error) => console.error(e));
  // Los pedales de pasar página son un teclado con estas dos teclas.
  addEventListener('keydown', (e) => {
    if (!stage.on || (e.key !== 'PageDown' && e.key !== 'PageUp') || isTyping(e) || isMod(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) orders[e.key === 'PageDown' ? 'setNext' : 'setBack']();
  }, true);
  const transpose = () => openTranspose({
    hint, report, hold: project.hold, capture, change: (state) => project.change(state, song.current.id), of: song,
    play: () => { if (!transport.playing) void resume(); },
    voice: () => env.voice,
    setVoice(voice) {
      env.voice = voice;
      report(saveEnvironment(env));
    },
    device: () => env.audio.input?.id ?? '',
  });
  play.onclick = () => void (!transport.playing ? resume() : noStop() ? halt() : pause());
  $('stop').onclick = () => {
    // Ya parado, olvida dónde se había puesto a empezar: vuelve al principio del todo.
    if (!transport.playing && paused === undefined) {
      if (song.mode === 'song') song.start = 0;
      else patternStart = 0;
    }
    halt();
  };

  const modes = { pattern: $('mode-pattern'), song: $('mode-song') };
  /** Lo que se abre hecho se oye entero: en modo canción y con el playlist a la vista. */
  function arranged(): void {
    setMode('song');
    if (!findWindow('playlist')) $('open-playlist').click();
  }
  /** Se guarda con el proyecto, como las ventanas. */
  function setMode(mode: 'pattern' | 'song'): void {
    if (mode === song.mode) return;
    switchMode(mode);
    say(t(`mode.${mode}`));
    project.keepLayout();
  }
  function switchMode(mode: 'pattern' | 'song'): void {
    if (mode === song.mode) return;
    const playing = transport.playing;
    recording?.stop();
    // Parado antes de cambiar: un modo no sigue por donde iba el otro.
    if (playing) transport.stop();
    paused = undefined;
    song.mode = mode;
    if (playing) start();
  }
  modes.pattern.onclick = () => setMode('pattern');

  /** Lo que pide un asistente de IA por MCP. Lanza, con el motivo, si no se puede. */
  async function useTool(tool: string, args: unknown): Promise<unknown> {
    const outcome = runTool(tool, args, {
      state: capture(), pattern: song.current.id, mode: song.mode, playing: transport.playing,
      kit: kitNames, instrumentName: (id) => t(`synth.${id}`),
    });
    if (outcome.state) await project.change(outcome.state, outcome.pattern ?? song.current.id);
    if (outcome.mode) setMode(outcome.mode);
    switch (outcome.action) {
      case 'play': {
        if (transport.playing) break;
        // Sin un gesto en la página, el navegador puede no dejar que suene. Con uno, sí: aunque tarde (el ordenador
        // va cargado), solo hay que esperar.
        const resumed = ctx.resume().then(() => true);
        const woke = navigator.userActivation?.hasBeenActive
          ? await resumed
          : await Promise.race([resumed, new Promise<boolean>((r) => { setTimeout(() => r(false), 1500); })]);
        if (!woke) throw new Error('The browser does not let mudio play sound yet: ask the user to click anywhere in mudio once.');
        await resume();
        break;
      }
      case 'stop':
        halt();
        break;
      case 'undo':
        await project.undo();
        break;
      case 'export':
        exporter.open();
        break;
    }
    if (outcome.state || outcome.action === 'undo') hint(t('assistant.changed'));
    return outcome.result;
  }
  modes.song.onclick = () => setMode('song');

  const { patternChords, patternBars, editCurve, addCurve, patternMenu, playSession } = createPatterns({
    song, knobs, project, channels: () => entries.map((e) => e.channel), newChannel, setPreset, describe, hint, report,
    about: () => ({ bpm: transport.bpm, genre: info.genre ?? '' }),
    remove(channel) {
      const entry = entries.find((e) => e.channel === channel);
      if (entry) remove(entry);
    },
    padded: (pattern) => Object.values(jam.pads).some((p) => p.plays === `p${pattern.id}`),
    showPlaylist: () => { if (!playlist) $('open-playlist').click(); },
  });
  connectKnobMenu({
    automate: addCurve,
    linked: (id) => links.list.some((l) => l.target === id),
    unlink: (id) => links.remove(id),
    link(id) {
      if (midi.inputs.length > 0) return linking.start(id);
      // Sin equipo no hay nada que mover: primero, conectarlo.
      devices.connect();
      hint(t('knob.noDevice'));
    },
  });
  const current = $('pattern');
  current.onclick = () => {
    const box = current.getBoundingClientRect();
    openMenu(box.left, box.bottom, t('patterns'), [[song.patterns.map((p) => (
      { label: patternName(p), checked: p === song.current, run: () => song.select(p) }))]]);
  };
  onMenu(current, (x, y) => patternMenu(song.current, x, y));
  const turnPattern = (by: number) => {
    const next = song.patterns[song.patterns.indexOf(song.current) + by];
    if (!next) return;
    song.select(next);
    say(patternName(next));
  };
  $('pattern-previous').onclick = () => turnPattern(-1);
  $('pattern-next').onclick = () => turnPattern(1);
  current.addEventListener('wheel', (e) => {
    e.preventDefault();
    turnPattern(Math.sign(e.deltaY));
  }, { passive: false });
  $('pattern-add').onclick = () => song.select(song.addPattern());

  function toggleGraph(): void {
    if (graph) {
      graph.destroy();
      graph = undefined;
    } else if (selected) {
      graph = createGraphEditor(hint, first, visibleSteps());
      $('channels').append(graph.el);
      graph.show(selected.channel, selected.row.el);
      if (!isCompact() && !grows()) graph.el.scrollIntoView({ block: 'nearest' });
    }
    $('open-graph').setAttribute('aria-pressed', String(graph !== undefined));
  }
  $('open-graph').onclick = toggleGraph;

  const gridOf = (editor: string) => () => document.querySelector<HTMLElement>(`${editor} .lanes`) ?? undefined;
  /** `open`: solo abrirlo, sin cerrarlo si ya lo está. */
  function toggleRoll(open = false): void {
    const opened = findWindow('piano-roll');
    if (opened) {
      if (!opened.rescue() && !open) opened.close();
      return;
    }
    if (!selected) return;
    openWindow({
      id: 'piano-roll', keep: () => (selected ? `piano-roll:${selected.id}` : undefined), title: () => t('roll'), subtitle: () => `${selected?.channel.name}, ${patternName(song.current)}`,
      focus: gridOf('.roll'),
      tabs: [{
        id: 'piano-roll', label: () => t('roll'), icon: '',
        createGui() {
          const generator = document.createElement('button');
          generator.type = 'button';
          generator.className = 'tool melody-tool';
          generator.innerHTML = DICE;
          tag(tag(generator, 'label', 'melody.open'), 'title', 'melody.open');
          generator.onclick = () => {
            generator.blur();
            if (selected) openMelody(selected.channel, { hint, hold: project.hold, chords: patternChords, key: song.key });
          };
          roll = createPianoRoll(selected!.channel, {
            hint, chords: patternChords, bars: patternBars, song, hold: project.hold, transpose,
            channels: () => entries.map((e) => ({ channel: e.channel, color: colorOf(e) })),
            ghosts: {
              get: () => env.ghosts,
              set(on) {
                env.ghosts = on;
                report(saveEnvironment(env));
              },
            },
            follow,
            seek(step) {
              patternStart = step;
              if (transport.playing && song.mode === 'pattern') start();
              else if (song.mode === 'pattern' && paused !== undefined) halt(step);
              else {
                roll?.setPosition(stoppedRoll());
                showClock();
              }
            },
          }, recording!.rollTools(), generator);
          roll.setPosition(transport.playing ? undefined : stoppedRoll());
          const { channel } = selected!;
          dropMidi(roll.el, (file, x, y) => report(midiToNotes(file, channel, { song, hint: showDone, hold: project.hold }, x, y)));
          return roll.el;
        },
        destroyGui() {
          roll?.destroy();
          roll = undefined;
        },
      }],
    });
  }
  $('open-roll').onclick = () => toggleRoll();

  function toggleMixer(): void {
    const opened = findWindow('mixer');
    if (opened) {
      if (!opened.rescue()) opened.close();
      return;
    }
    openWindow({
      id: 'mixer', keep: () => 'mixer', title: () => t('mixer'),
      tabs: [{
        id: 'mixer', label: () => t('mixer'), icon: '',
        createGui() {
          mixerView = createMixerView(mixer, { ctx, hint, reference: () => openReference({ system, mixer, report }), freeze: (track, name) => report(audioClips.freezeStrip(track, name)), compression: () => env.compression, channels: () => entries.map((e) => e.channel), selected: () => selected?.channel });
          return mixerView.el;
        },
        destroyGui() {
          mixerView?.destroy();
          mixerView = undefined;
        },
      }],
    });
  }
  $('open-mixer').onclick = toggleMixer;

  let events: EventsView | undefined;
  /** Los mandos que se mueven solos en el patrón o en la canción. */
  function toggleEvents(open = false): void {
    const opened = findWindow('events');
    if (opened) {
      if (!opened.rescue() && !open) opened.close();
      return;
    }
    openWindow({
      id: 'events', keep: () => 'events', title: () => t('events'), subtitle: () => (song.mode === 'song' ? t('song') : patternName(song.current)),
      tabs: [{
        id: 'events', label: () => t('events'), icon: '',
        createGui() {
          events = createEvents({ song, knobs, describe, hint, clip: addCurve });
          return events.el;
        },
        destroyGui: () => { events = undefined; },
      }],
    });
  }
  knobs.onMove = () => {
    events?.refresh();
    playlist?.refresh();
  };

  /** Lleva la canción a ese paso. */
  function seekSong(step: number): void {
    song.start = step;
    if (transport.playing && song.mode === 'song') start();
    else if (song.mode === 'song' && paused !== undefined) halt(step);
    else playlist?.setPosition(step);
  }
  /** El canal de una ventana guardada: `channel-3`, `piano-roll:3`. */
  const entryOf = (id: string) => entries.find((e) => id === windowOf(e) || id === `piano-roll:${e.id}`);
  /** El efecto de una ventana guardada: `effect:pista:ranura`. */
  function effectOf(id: string) {
    const [, track, slot] = (/^effect:(\d+):(\d+)$/.exec(id) ?? []).map(Number);
    const effect = mixer.tracks[track]?.effects[slot];
    return effect && { track, effect };
  }
  /** El clip de automatización de una ventana guardada: `curve-7`. */
  const curveOf = (id: string) => song.patterns.find((p) => p.curve && id === `curve-${p.id}`);
  /** Las que se abren con un botón, por su nombre. */
  const PLAIN: Record<string, { title: Key; open(): void }> = {
    mixer: { title: 'mixer', open: toggleMixer }, playlist: { title: 'playlist', open: () => $('open-playlist').click() },
    video: { title: 'video', open: openVideo }, events: { title: 'events', open: () => toggleEvents(true) }, launcher: { title: 'launcher', open: () => openLauncher('jam') },
  };
  /** El título de una ventana guardada, o nada si ya no existe lo que abría. */
  function titleOf(id: string): string | undefined {
    if (Object.hasOwn(PLAIN, id)) return t(PLAIN[id].title);
    if (id.startsWith('piano-roll:')) return entryOf(id) && t('roll');
    const curve = curveOf(id);
    if (curve) return patternName(curve);
    const found = effectOf(id);
    return entryOf(id)?.channel.name ?? (found && effectName(found.effect));
  }
  onReopen((id) => {
    if (Object.hasOwn(PLAIN, id)) return PLAIN[id].open();
    const entry = entryOf(id);
    if (entry && id.startsWith('piano-roll:')) {
      select(entry);
      toggleRoll(true);
    } else if (entry) openChannel(entry);
    const curve = curveOf(id);
    if (curve) editCurve(curve);
    const found = effectOf(id);
    if (found) openEffect(mixer, found.track, found.effect, hint, mixerNames(mixer, () => entries.map((e) => e.channel)));
  });

  $('open-playlist').onclick = () => {
    const opened = findWindow('playlist');
    if (opened) {
      if (!opened.rescue()) opened.close();
      return;
    }
    openWindow({
      id: 'playlist', keep: () => 'playlist', title: () => t('playlist'), subtitle: () => patternName(song.current),
      focus: gridOf('.playlist'),
      tabs: [{
        id: 'playlist', label: () => t('playlist'), icon: '',
        createGui() {
          playlist = createPlaylist(song, {
            hint, patternMenu, editCurve, follow, launch: () => openLauncher('tracks'),
            newCurve: () => (knobs.last ? { name: describe(knobs.last), make: () => addCurve(knobs.last!) } : undefined),
            audio: lookOf,
            audioMenu(player, x, y) { entries.find((e) => e.channel === player)?.row.menu(x, y); },
            drop: (sound, track, start) => report(audioClips.dropClip(sound, track, start)),
            dropAll: (sounds, track, start) => report(audioClips.dropClips(sounds, track, start)),
            shifted: (from, by) => { if (lyrics.length > 0) setLyrics(shiftLyrics(lyrics, from, by)); },
            heard: (player) => !(player as Channel).muted,
            waves: {
              get: wantsWaves, of: (pattern) => waves.get(pattern.id),
              set(on) {
                env.waves = on;
                waves.on = on;
                playlist?.refresh();
                report(saveEnvironment(env));
              },
            },
            seek: seekSong, timeOf: songSeconds, setBpm: putBpm, redo: (range) => recording!.redo(range), practise, sheet: showSheet, transpose,
          });
          waves.on = wantsWaves();
          return playlist.el;
        },
        destroyGui: () => {
          playlist = undefined;
          waves.on = false;
        },
      }],
    });
  };

  /** Cómo se ve un canal en sus clips de audio. */
  function lookOf(player: Player): AudioLook {
    const channel = player as Channel;
    const { start: from, end } = channel.params;
    return { name: channel.name, color: colorOf(entries.find((e) => e.channel === channel)!), sample: channel.sample, from, to: Math.min(end, channel.seconds),
      ...(channel.visual?.media && { thumb: media.thumb(channel.visual.media) }) };
  }
  let launcher: LauncherView | undefined;
  let jamView: JamView | undefined;
  /** Los botones del JAM. Van con el proyecto. */
  let jam = newJam();
  const launching: LauncherHost = {
    song, hint, report, halt: () => halt(), songMode: () => setMode('song'), audio: lookOf,
    options: {
      get: () => env.launcher,
      set(change) {
        Object.assign(env.launcher, change);
        report(saveEnvironment(env));
      },
    },
    now: () => transport.positionAt(ctx.currentTime), heard: () => heardPosition(), stepSeconds: () => 15 / transport.pace,
    async play(live) {
      await ctx.resume();
      start(0, 0, live);
    },
  };
  /** Tocar los patrones en directo: con los botones del JAM, o por las pistas del playlist. */
  function openLauncher(first: 'jam' | 'tracks'): void {
    openWindow({
      id: 'launcher', keep: () => 'launcher', title: (tab) => t(tab === 'tracks' ? 'launcher' : 'jam'), first,
      tabs: [{
        id: 'jam', label: () => t('jam'), icon: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5" fill="currentColor"/></svg>',
        createGui() {
          jamView = createJam({
            ...launching, knobs,
            channels: () => entries.map((e) => e.channel), colorOf: (channel) => colorOf(entries.find((e) => e.channel === channel)!),
            heardAt: (time) => transport.positionAt(heardClock.at(time)), hold: project.hold,
            click: (on) => { metronome.on = on || env.record.metronome; },
            get: () => jam,
            set(next) {
              jam = next;
              project.touch();
            },
          });
          return jamView.el;
        },
        destroyGui() {
          jamView?.destroy();
          jamView = undefined;
        },
      }, {
        id: 'tracks', label: () => t('jam.tracks'), icon: '<svg viewBox="0 0 24 24"><path d="M4 6h5M12 6h8M4 12h8M15 12h5M4 18h3M10 18h10"/></svg>',
        createGui() {
          launcher = createLauncher(launching);
          return launcher.el;
        },
        destroyGui() {
          launcher?.destroy();
          launcher = undefined;
        },
      }],
    });
  }
  function toggleJam(): void {
    const opened = findWindow('launcher');
    if (!opened) return openLauncher('jam');
    if (!opened.rescue()) opened.close();
  }
  $('open-jam').onclick = toggleJam;

  // Pestañas de las pantallas pequeñas: cada una trae su ventana y la del rack las cierra.
  const tabs = { browser: $('tab-browser'), 'piano-roll': $('tab-roll'), playlist: $('tab-playlist'), mixer: $('tab-mixer'), launcher: $('tab-jam'), settings: $('tab-settings') };
  const markTab = () => {
    const top = frontWindow();
    // Los efectos se abren encima del mezclador.
    const front = top?.startsWith('effect-') ? 'mixer' : top;
    let rest = true;
    for (const [id, b] of Object.entries(tabs)) {
      b.setAttribute('aria-pressed', String(id === front));
      if (id === front) rest = false;
    }
    $('tab-rack').setAttribute('aria-pressed', String(rest));
  };
  onFront(markTab);
  markTab();
  $('tab-rack').onclick = parkWindows;
  createDock();
  for (const [id, b] of Object.entries(tabs)) {
    const open = { browser: $('open-browser'), 'piano-roll': $('open-roll'), playlist: $('open-playlist'), mixer: $('open-mixer'), launcher: $('open-jam'), settings: $('settings') }[id]!;
    b.onclick = () => {
      const front = frontWindow();
      if (front === id) return;
      // Las notas, las del canal cuya ventana se está viendo.
      const seen = id === 'piano-roll' && entries.find((e) => windowOf(e) === front);
      if (seen && seen !== selected) select(seen);
      open.click();
    };
  }

  const tape = createTape({ mixer, sampleRate: ctx.sampleRate, name: () => project.name, info: () => info, hint: showDone, report,
    changed: () => $('record').classList.toggle('taping', tape.on) });
  recording = createRecording({
    tape,
    ctx, heard: heardClock, transport, song, metronome, knobs, options: env.record, hint, openEvents: () => toggleEvents(true),
    // Con el JAM a la vista, graba una vuelta suya.
    live: () => (jamView?.el.checkVisibility() ? jamView.record() : showDone(t('launcher.noRecord'))),
    saved: () => report(saveEnvironment(env)),
    selected: () => selected?.channel,
    has: (channel) => entries.some((e) => e.channel === channel),
    play: start, halt: () => halt(),
    patternMode: () => setMode('pattern'),
    songMode: () => setMode('song'),
    capture: audioClips.captureInput,
    hold: project.hold,
  });

  /** La duración fijada que enseñan las filas. */
  let shownFixed: number | undefined;
  song.onChange = () => {
    if (song.current.length !== shownFixed) {
      shownFixed = song.current.length;
      for (const { row } of entries) row.scrollTo(first);
    }
    metronome.syncTo(song);
    songMoved();
    refreshCurves();
    groups.refresh();
    launcher?.refresh();
    jamView?.refresh();
    // Parado, un bucle nuevo mueve dónde se empezará.
    if (!transport.playing && song.mode === 'song') playlist?.setPosition(paused ?? startIndex());
    swing.refresh();
    current.textContent = patternName(song.current);
    modes.pattern.setAttribute('aria-pressed', String(song.mode === 'pattern'));
    modes.song.setAttribute('aria-pressed', String(song.mode === 'song'));
    findWindow('playlist')?.refresh();
    findWindow('events')?.refresh();
    events?.refresh();
    findWindow('piano-roll')?.refresh();
    playlist?.refresh();
    waves.touch();
    roll?.drawGuides();
    exporter.refresh();
    if (!transport.playing) showClock(paused);
    project.touch();
  };

  const readAgain = () => {
    groups.refresh();
    mixerView?.refresh();
    // Elegir otra vez el mismo patrón hace que canales, ventanas y playlist se vuelvan a leer.
    song.select(song.current);
    project.refresh();
  };
  onLanguage(readAgain);
  onTheme(readAgain);

  // Panel de ayuda: dice qué es lo que hay bajo el ratón. Los mandos ponen además su valor.
  const named = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[title]') : null);
  /** Dónde está el ratón. Si no se ha movido, lo que ha cambiado es lo de debajo (un menú que se cierra): el aviso que haya se queda. */
  let mouse = '';
  const place = (e: PointerEvent) => `${e.clientX} ${e.clientY}`;
  for (const type of ['pointermove', 'pointerdown', 'pointerup'] as const) addEventListener(type, (e) => { mouse = place(e); }, true);
  addEventListener('pointerover', (e) => {
    if (place(e) === mouse) return;
    // Con el dedo saldría al tocar cada botón, cuando ya se ha pulsado.
    const el = e.pointerType === 'touch' ? null : named(e);
    if (el) hint(el.title);
  });
  addEventListener('pointerout', (e) => { if (place(e) !== mouse && named(e)) hint(''); });

  const bpm = $<HTMLInputElement>('bpm');
  const bpmValid = () => bpm.value !== '' && bpm.validity.valid;
  /** Lo que enseña el campo: mientras suena, el tempo que se mueve solo. */
  function showTempo(): void {
    show(bpm, tempo, showTempo);
    if (document.activeElement !== bpm) bpm.value = String(tempo.get());
    // Con decimales no cabría entero.
    bpm.toggleAttribute('data-long', bpm.value.length > 5);
  }
  // Se graba y se mueve solo como cualquier mando: es `main.tempo`.
  const tempo = moving({ min: TEMPO_MIN, max: TEMPO_MAX, get: () => transport.bpm, change: setBpm, target: () => mainTarget('tempo') });
  bpm.oninput = () => {
    if (bpmValid()) tempo.change(Math.round(bpm.valueAsNumber * 1000) / 1000);
  };
  bpm.onchange = () => {
    if (!bpmValid()) bpm.value = String(transport.bpm);
    bpm.toggleAttribute('data-long', bpm.value.length > 5);
    tempo.release();
  };
  showTempo();
  onMenu(bpm.parentElement!, (x, y) => openMenu(x, y, 'BPM', [[[{ label: t('tap.menu'), run: () => openTap({ get: () => transport.bpm, set: putBpm, hold: project.hold }) }, { label: t('practice.menu'), run: practise }]]]));

  const held = new Set<number>();
  function releaseKeys(): void {
    for (const note of held) selected?.channel.noteOff(note);
    held.clear();
  }
  addEventListener('keydown', (e) => {
    const turn = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (turn && isMod(e) && e.shiftKey && !isTyping(e)) {
      e.preventDefault();
      selected?.channel.rotate(turn);
      return;
    }
    const up = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (up && e.altKey && !isMod(e) && !e.shiftKey && !isTyping(e) && !e.defaultPrevented) {
      e.preventDefault();
      if (selected) move(selected, up);
      return;
    }
    if (isMod(e) && letterOf(e) === 'k' && !isTyping(e)) {
      e.preventDefault();
      return toggleGraph();
    }
    if (e.altKey && e.code === 'KeyR' && !e.ctrlKey && !isTyping(e)) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.shiftKey) recording?.recover();
      else recording?.toggle();
      return;
    }
    if (isMod(e) && letterOf(e) === 'a' && !isTyping(e)) {
      // El texto de la página no se elige: lo que hay en el editor que se ve, aunque el foco esté fuera.
      e.preventDefault();
      const front = frontWindow();
      if (front === 'piano-roll') roll?.chooseAll();
      else if (front === 'playlist') playlist?.chooseAll();
      return;
    }
    if (isMod(e) && letterOf(e) === 'm' && !e.shiftKey && !isTyping(e)) {
      e.preventDefault();
      if (!e.repeat) recording?.toggleMetronome();
      return;
    }
    if (isMod(e) && letterOf(e) === 'e' && !e.shiftKey && !e.altKey && !isTyping(e)) {
      e.preventDefault();
      return exporter.open();
    }
    if (e.altKey && e.code === 'F8' && !e.repeat) {
      e.preventDefault();
      return browser?.toggle();
    }
    // Como el botón: reproduce o pausa.
    if (e.ctrlKey && e.code === 'Space' && !e.shiftKey && !e.altKey && !isTyping(e)) {
      e.preventDefault();
      if (!e.repeat) void (transport.playing ? pause() : resume());
      return;
    }
    if (e.ctrlKey && e.code === 'F6') {
      e.preventDefault();
      return turnWindow(e.shiftKey ? -1 : 1, () => {
        if ($('rack').classList.contains('closed')) toggleRack();
        $('rack').querySelector<HTMLElement>('.channel.selected .name')?.focus();
      });
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Como la tecla de menú, que muchos portátiles no tienen. En un texto, el del navegador.
    if (e.shiftKey && e.code === 'F10') {
      if (isTyping(e)) return;
      e.preventDefault();
      return menuOfFocused();
    }
    if (e.code === 'F6') {
      e.preventDefault();
      return toggleRack();
    }
    if (e.code === 'F7') {
      e.preventDefault();
      return toggleRoll();
    }
    if (e.code === 'F8') {
      e.preventDefault();
      return $('open-playlist').click();
    }
    if (e.code === 'F4') {
      e.preventDefault();
      if (!e.repeat) $('pattern-add').click();
      return;
    }
    if (e.code === 'F9') {
      e.preventDefault();
      return toggleMixer();
    }
    if (e.code === 'F10') {
      e.preventDefault();
      return toggleJam();
    }
    const typing = isTyping(e);
    if (typing && e.target !== bpm) return;
    // Con el sample sonando entero al soltar, hace falta una forma de callarlo.
    if (e.code === 'Escape') {
      stopPreview();
      entries.forEach(({ channel }) => channel.silence());
    }
    if (e.code === 'Space') {
      if (isBox(e)) return;
      e.preventDefault();
      if (!e.repeat) void togglePlay();
      return;
    }
    if (e.code === 'KeyL' && !typing && !e.repeat) return setMode(song.mode === 'song' ? 'pattern' : 'song');
    if (!typing && !e.repeat && e.key === '?') return toggleShortcuts();
    if (!typing && (e.key === '+' || e.key === '-')) return turnPattern(e.key === '+' ? 1 : -1);
    const key = KEYS.indexOf(e.code);
    if (key < 0 || e.repeat || typing || !selected) return;
    wake();
    held.add(60 + key);
    selected.channel.noteOn(60 + key, { pressedAt: e.timeStamp });
  });
  addEventListener('keyup', (e) => {
    // Sin esto, soltar el espacio pulsaría además el botón que tenga el foco.
    if (e.code === 'Space' && !isBox(e) && (!isTyping(e) || e.target === bpm)) e.preventDefault();
    const note = 60 + KEYS.indexOf(e.code);
    if (held.delete(note)) selected?.channel.noteOff(note, e.timeStamp);
  });
  // Al perder el foco no llega el keyup: sin esto, las notas se quedarían sonando.
  addEventListener('blur', releaseKeys);

  // Antes que la canción, para que encuentre los suyos.
  await plugins.load(env.pluginFolders).catch(console.error);
  await project.start();
  goOffline(project.settle);
  // Un archivo abierto desde el sistema, con mudio instalado.
  const open = (file: FileSystemFileHandle) => project.openFile(() => file.getFile(), file);
  (window as { launchQueue?: { setConsumer(open: (launch: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue?.setConsumer(({ files: [file] }) => {
    if (file) open(file);
  });
  connectDesktop({ open, saved: project.settle });
  assistant.sync();
  if (env.welcome) welcome();
  const lost = document.querySelectorAll('.channel.missing').length;
  if (lost > 0) hint(t('missing.left', { n: lost }));
  if (env.midi.cable && await midi.allowed()) void midi.connectCable().catch(console.error);
  if (audio.failed) showError(t('audio.output.failed', { name: audio.failed }));
  // Parado hasta el primer gesto: los navegadores lo exigen y así no gasta CPU.
  await ctx.suspend();
  started = true;
  system.keeper?.start({
    lost: () => showError(t('audio.lost')),
    back: () => showDone(t('audio.back')),
    fell: () => showError(t('audio.output.failed', { name: env.audio.output?.name ?? '' })),
  });
}
