import { Channel, DEFAULT_VOLUME } from '../core/channel.ts';
import { decodeSample, toAudioBuffer } from '../core/decode.ts';
import { buildDemo, DEMO_INFO, DEMOS } from '../core/demos.ts';
import { loadEnvironment, saveEnvironment } from '../core/environment.ts';
import { isEnvironment, isMixer, isSong, isTheme } from '../core/folders.ts';
import { audibleTime } from '../core/live-clock.ts';
import { createKit } from '../core/kit.ts';
import { Links } from '../core/midi/links.ts';
import { LivePlayer } from '../core/midi/live-player.ts';
import { MidiSender } from '../core/midi/sender.ts';
import { Midi } from '../core/midi/midi.ts';
import { handleOf, Knobs } from '../core/knobs.ts';
import { Metronome } from '../core/metronome.ts';
import { AudioInput } from '../core/audio-input.ts';
import { impulsesOf, MASTER, Mixer } from '../core/mixer.ts';
import { chordsIn, type ChordSpan } from '../core/chords.ts';
import { MEDIA_EXTENSIONS, mediaKind } from '../core/media.ts';
import { pickAny } from './files.ts';
import { MediaFiles } from './media.ts';
import type { LyricLine } from '../core/lyrics.ts';
import type { LyricsHost } from './lyrics.ts';
import { MAIN_PITCH, packArrangement, packNote, PROJECT_VERSION, readInfo, restoreSong, settingsOf, type Place, type ProjectInfo, type ProjectState } from '../core/project-state.ts';
import { isPreset, presetTarget, storedOf, type PresetFile, type PresetSample } from '../core/preset-file.ts';
import { paramsOf, type ParamId } from '../core/effects.ts';
import { DEFAULTS } from '../core/instrument.ts';
import { defaultSampleFx } from '../core/sample-fx.ts';
import { packCut, readCut, readWavLoop, WHOLE } from '../core/sample-loop.ts';
import { readSamplerValues, samplerValues } from '../core/sampler-preset.ts';
import { createSynth, readSynthParams } from '../core/synth.ts';
import { createVisual, isVisual } from '../core/visual.ts';
import { toggleVideo } from './video.ts';
import { EMPTY, SampleLibrary } from '../core/sample-library.ts';
import { mainTarget, packLanes, parseTarget, splitLanes } from '../core/automation.ts';
import { Song, type Clip, type Pattern } from '../core/song.ts';
import { Transport } from '../core/transport.ts';
import type { SampleData } from '../core/types.ts';
import { VERSION } from '../core/version.ts';
import { createMaster } from '../engines/worklet.ts';
import { onLanguage, setLanguage, t, tag } from '../i18n/index.ts';
import { openAudio } from './audio-settings.ts';
import { createBrowser, type Browser } from './browser.ts';
import { kindName, openAddMenu, openChannelMenu, type ChannelKind } from './channel-menu.ts';
import { createChannelRow, type ChannelRow } from './channel-row.ts';
import { toggleChannelWindow } from './channel-window.ts';
import { openChoice, openConfirm, openRename } from './forms.ts';
import { openCurve, refreshCurves } from './curve-window.ts';
import { createEvents, type EventsView } from './events.ts';
import { createAudioClips } from './audio-clips.ts';
import { createExport } from './export.ts';
import { createInfoEditor } from './project-info.ts';
import { knob, SETTLED } from './drag-value.ts';
import { connectKnobs, moving, show } from './knobs.ts';
import { secondsUntil, stepAfter, TEMPO_MAX, TEMPO_MIN } from '../core/tempo.ts';
import { createLinking } from './linking.ts';
import { createMissing } from './missing.ts';
import { STEPS } from '../core/notes.ts';
import { patternName, trackName } from './names.ts';
import { createSettings } from './settings.ts';
import { createClock, createLoad, createVisualizer } from './console.ts';
import { createGraphEditor, type GraphEditor } from './graph-editor.ts';
import { showHint as hint } from './hint.ts';
import { isCompact, onLayout } from './layout.ts';
import { onMenu } from './long-press.ts';
import { createMeter } from './meter.ts';
import { markOpened, pickPreset, readPresetFile, refreshPresets, usePresets } from './presets.ts';
import { createMixerFiles } from './mixer-files.ts';
import { createMixerView, freeTrack, type MixerView } from './mixer.ts';
import { makeMovable, workspace } from './movable.ts';
import { createPianoRoll, type PianoRoll } from './piano-roll.ts';
import { createPlaylist, type Playlist } from './playlist.ts';
import { openMenu } from './popup.ts';
import { createProject } from './project.ts';
import { createRecording, type Recording } from './recording.ts';
import { askAgreement } from './agreement.ts';
import { dropSound, soundOf, type Sound } from './sound-drag.ts';
import { createStepScroll } from './step-scroll.ts';
import { createRackEdge } from './rack-edge.ts';
import { shapeParamName } from './envelope-tab.ts';
import { synthParamName } from './synth.ts';
import { NOTE_KNOB_LABELS } from './note-fx.ts';
import { onTheme, showTheme } from './theme.ts';
import { runTool } from '../core/assistant.ts';
import { createAssistant } from './assistant.ts';
import { DICE, openMelody } from './melody.ts';
import { openFill } from './fill.ts';
import { openSession } from './session.ts';
import { createLauncher, type LauncherView } from './launcher.ts';
import type { Launcher } from '../core/launcher.ts';
import { openTranscribe } from './transcribe.ts';
import { soundOf as sessionSound, volumeOf, type ChannelSound, type Role, type StyleId } from '../core/session.ts';
import { synthPreset, type SynthPresetName } from '../core/synth-presets.ts';
import { openPitchEditor } from './pitch-editor.ts';
import { openSlicer } from './slicer.ts';
import { refreshTuner, tuning } from './tuner.ts';
import { closeWindows, findWindow, frontWindow, onFront, onPlaced, openWindow, setWindowPlaces, uncoverWindows, windowPlaces } from './window.ts';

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

interface Entry {
  /** No se repite en el proyecto, aunque se eliminen canales. */
  id: number;
  channel: Channel;
  row: ChannelRow;
}

const windowOf = (entry: Entry) => `channel-${entry.id}`;

/** Monta la aplicación. */
export async function startApp(): Promise<void> {
  const env = await loadEnvironment();
  showTheme(env);
  await setLanguage(env.language);
  $('version').textContent = `v${VERSION}`;
  await askAgreement(env);
  const audio = await openAudio(env.audio);
  const { ctx } = audio;
  const transport = new Transport(ctx);
  const song = new Song();
  /** Dónde empieza el patrón, si se ha elegido en la regla del piano roll. Como el de la canción, no va en el proyecto. */
  let patternStart = 0;
  song.position = () => {
    const s = transport.segment;
    return s && Math.max(s.step, transport.positionAt(ctx.currentTime));
  };

  const master = await createMaster(ctx);
  const mixer = new Mixer(master);
  // El micro o la entrada de la tarjeta, abiertos solo mientras alguna pista los escucha.
  const audioInput = new AudioInput(ctx, master, (e) => {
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
  let recording: Recording | undefined;
  let mixerView: MixerView | undefined;
  $('meter').append(createMeter(ctx, mixer, hint));
  const library = new SampleLibrary(ctx);
  const media = new MediaFiles(library);
  let started = false;
  const wake = () => { if (started && ctx.state !== 'running') void ctx.resume(); };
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
    applyTempo(transport.playing ? transport.bpmAt(heardPosition()) : value);
    exporter.refresh();
    if (!transport.playing) showClock(paused);
    project.touch();
  }
  const tempoHandle = { get bpm() { return transport.bpm; }, set bpm(value: number) { setBpm(value); } };
  const knobs = new Knobs({ song, now: () => transport.positionAt(audibleTime(ctx, performance.now())), handle: (id) => handleOf(id, mixer, channelOf, song, tempoHandle) });
  connectKnobs(knobs);
  /** El nombre completo de un mando, con lo que lleva delante. */
  function describe(id: string): string {
    const target = parseTarget(id);
    if (!target) return id;
    const { param } = target;
    if ('main' in target) return t(param === 'volume' ? 'main.volume' : param === 'tempo' ? 'tempo' : 'swing');
    if ('channel' in target) {
      const channel = channelOf(target.channel);
      const own = param.startsWith('synth.') ? channel?.synth && synthParamName(channel.synth.id, param.slice(6))
        : param.startsWith('sampler.') ? shapeParamName(param.slice(8))
        : param in NOTE_KNOB_LABELS ? t(NOTE_KNOB_LABELS[param])
        : { volume: t('volume'), pan: t('pan'), pitch: t('pitch'), muted: t('on') }[param];
      return `${channel?.name ?? '?'} · ${own ?? param}`;
    }
    const { track, slot } = target;
    const name = trackName(track, mixer.tracks[track].name);
    if (slot === undefined) return `${name} · ${{ volume: t('volume'), pan: t('pan'), separation: t('mixer.separation'), muted: t('on') }[param] ?? param}`;
    const effect = mixer.tracks[track].effects[slot];
    const own = param === 'mix' ? t('effect.mix') : effect && paramsOf(effect.id).some((p) => p.id === param) ? t(`param.${param as ParamId}`) : param;
    return `${name} · ${effect ? t(`effect.${effect.id}`) : slot + 1} · ${own}`;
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

  /** Pone el canal en el rack, en esa posición. */
  function add(channel: Channel, at = entries.length, id = ++created): void {
    channel.setTempo(applied);
    channel.songTempo = transport.bpm;
    channel.mainPitch = pitch;
    const entry: Entry = {
      id,
      channel,
      row: createChannelRow(channel, {
        select: () => { if (selected !== entry) select(entry); },
        open() {
          select(entry);
          toggleChannelWindow(windowOf(entry), channel, { hint, isEmpty: () => isEmpty(channel), load: (sound) => load(entry, sound),
            openPreset: (preset) => openPreset(entry, preset), presetSample: () => presetSample(channel), devices, stepSeconds: () => 15 / transport.bpm, video: openVideo, lyrics: lyricsHost, others: () => entries.map((e) => e.channel).filter((c) => c !== channel) });
        },
        menu(x, y) {
          select(entry);
          openChannelMenu(channel, x, y, {
            load: (file) => report(load(entry, soundOf(file))),
            openPreset: () => pickPreset((preset) => openPreset(entry, preset)),
            insert: (kind) => report(insertNew(kind, entry)),
            replace: (kind) => report(replace(entry, kind)),
            newTrack: freeTrack(mixer, entries.map((e) => e.channel)) === MASTER ? undefined : () => {
              const track = freeTrack(mixer, entries.map((e) => e.channel));
              mixer.change(track, { name: channel.name, color: channel.color });
              channel.mixerTrack = track;
            },
            clone: () => report(channel.clone().then((copy) => add(copy, entries.indexOf(entry) + 1))),
            remove: () => remove(entry),
            fill: () => openFill(channel, { hint, hold: project.hold, color: colorOf(entry) }),
            toPlaylist: channel.clipSeconds > 0 && !isEmpty(channel) ? () => audioClips.toPlaylist(channel) : undefined,
            freeze: channel.midi || channel.visual || isEmpty(channel) ? undefined : () => report(audioClips.freeze(channel)),
            slice: channel.synth || channel.midi || isEmpty(channel) ? undefined
              : () => openSlicer(channel, { hint, hold: project.hold, tempo: () => transport.bpm }),
            others: entries.filter((e) => e !== entry).map((e) => ({ id: e.id, name: e.channel.name })),
            retune: channel.synth || channel.midi || channel.visual || isEmpty(channel) ? undefined
              : () => openPitchEditor(channel, { ctx, hint, report, hold: project.hold }),
            transcribe: !channel.visual && channel.clipSeconds > 0 && !isEmpty(channel)
              ? () => openTranscribe(channel, { song, hint, report, hold: project.hold, tempo: () => transport.bpm, create: newChannel }, x, y) : undefined,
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
        hint,
        fixed: () => song.current.length,
      }),
    };
    channel.id = id;
    channel.onChange(tint);
    channel.onPlay = (note, velocity, at) => recording?.play(channel, note, velocity, at);
    channel.onSend = (to, data, time) => sender.send(to, data, time);
    channel.onWheel = (turned) => recording?.wheel(channel, turned);
    channel.onRelease = (note, at) => recording?.release(channel, note, at);
    channel.onChange(() => mixerView?.refresh());
    $('channels').insertBefore(entry.row.el, entries[at]?.row.el ?? null);
    entries.splice(at, 0, entry);
    entry.row.setVisible(isCompact() ? STEPS : env.rackSteps);
    entry.row.scrollTo(first);
    channel.onChange(project.touch);
    song.addChannel(channel);
    // Si ya está sonando, entra en el compás.
    for (const s of transport.segments) channel.follow(s);
    select(entry);
  }

  function remove(entry: Entry): void {
    const at = entries.indexOf(entry);
    if (at < 0) return;
    if (selected === entry) select(entries[at + 1] ?? entries[at - 1]);
    findWindow(windowOf(entry))?.close();
    entries.splice(at, 1);
    entry.row.el.remove();
    song.removeChannel(entry.channel);
    rename((id) => {
      const target = parseTarget(id);
      return target && 'channel' in target && target.channel === entry.id ? undefined : id;
    });
    for (const { channel } of entries) if (channel.receives === entry.id) channel.receives = undefined;
    entry.channel.dispose();
    tint();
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
  };
  function capture(): ProjectState {
    return {
      version: PROJECT_VERSION,
      info,
      ...(lyrics.length > 0 && { lyrics }),
      bpm: transport.bpm,
      volume: mixer.volume,
      swing: song.swing,
      pitch,
      channels: entries.map(({ id, channel }) => {
        const { params, ...settings } = channel.settings;
        return { id, sample: library.idOf(channel.source), ...settings, params: { ...params, ...packCut(params) } };
      }),
      patterns: song.patterns.map(({ id, name, color, notes, lanes, length, curve }) => ({
        id, name, color, ...(curve && { curve }), ...(lanes.size > 0 && { lanes: packLanes(lanes) }), ...(length !== undefined && { length }),
        notes: Object.fromEntries(entries.flatMap(({ id, channel }) => {
          const own = notes.get(channel);
          return own?.length ? [[id, own.map(packNote)]] : [];
        })),
      })),
      lastPattern: song.lastPattern,
      ...packArrangement(song.arrangement),
      ...((song.arrangements.length > 1 || song.arrangement.name) && { arrangements: {
        at: song.arrangements.indexOf(song.arrangement), name: song.arrangement.name,
        others: song.arrangements.filter((a) => a !== song.arrangement).map((a) => ({ name: a.name, ...packArrangement(a) })),
      } }),
      mixer: mixer.state,
      links: links.list,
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
      halt();
      opened++;
    }
    for (const e of [...entries]) if (!channels.includes(e.channel)) remove(e);
    channels.forEach((channel, i) => {
      const { id } = state.channels[i];
      if (!known.has(id)) add(channel, i, id);
      channel.restore(settingsOf(state.channels[i]));
    });
    created = Math.max(created, ...state.channels.map((c) => c.id));

    mixer.restore(state.mixer);
    mixer.volume = state.volume;
    mainVolume.refresh();
    setPitch(state.pitch);
    mainPitch.refresh();
    links.list = state.links;
    info = state.info;
    setLyrics(state.lyrics ?? []);
    infoEditor.refresh();
    restoreSong(song, state, channels, pattern);
    transport.bpm = state.bpm;
    applied = NaN;
    applyTempo(state.bpm);
    showTempo();
    showClock();
    if (fresh) {
      song.start = 0;
      patternStart = 0;
      playlist?.setPosition(0);
      select(entries[0]);
      // En pantallas pequeñas, lo abierto se enseña.
      if (isCompact()) findWindow('browser')?.close();
      if (state.windows) placeWindows(state.windows);
    }
    markSilent();
  }
  /** Las ventanas y el rack, donde estaban en ese proyecto. */
  function placeWindows({ rack: at, ...windows }: Record<string, Place>): void {
    setWindowPlaces(windows);
    if (!at) return;
    rack.place(workspace().left + at.left, at.top);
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
    capture, apply, settle: () => recording?.stop(), pattern: () => song.current.id, isTyping, hint,
    opened: () => void missing.check(), missing: () => missingNow().length, showMissing: () => missing.open(), exportAudio: () => exporter.open(),
    editInfo: () => infoEditor.open(), arranged, filesChanged: () => browser?.refresh(),
    // El rack, desde el borde del espacio de trabajo: se mueve con él al abrir o cerrar el panel.
    layout: () => ({ ...windowPlaces(), ...(placed && { rack: { left: rack.left - workspace().left, top: rack.top, width: 0 } }) }),
  }, library, env);
  onPlaced(project.keepLayout);
  mixer.onChange(project.touch);
  usePresets(env, () => report(saveEnvironment(env)));
  const midi = new Midi();
  const sender = new MidiSender({
    outputs: () => midi.outputs, transport, parts: () => entries.map((e) => e.channel),
    heard: () => audibleTime(ctx, performance.now()), now: () => performance.now(),
  });
  sender.clock = env.midi.clock;
  const devices = {
    names: () => [...new Set(midi.outputs.map((o) => o.name))],
    connect() {
      const opened = findWindow('settings');
      if (opened) opened.raise();
      else settings.toggle();
      // Cuando la ventana ya tiene su tamaño: antes no hay nada que desplazar.
      requestAnimationFrame(() => document.querySelector('.box.midi')?.scrollIntoView({ block: 'center' }));
    },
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
  const player = new LivePlayer(() => selected?.channel);
  const resting = new Map<string, ReturnType<typeof setTimeout>>();
  links.onMove = (id, value) => {
    knobs.move(id, value);
    hint(`${describe(id)}: ${Math.round(value * 100)} %`);
    // Un mando MIDI no dice cuándo se suelta: se da por suelto cuando deja de moverse.
    clearTimeout(resting.get(id));
    resting.set(id, setTimeout(() => knobs.release(id), SETTLED));
  };
  links.onChange = () => {
    project.touch();
    settings.refresh();
  };
  const linking = createLinking({ links, describe });
  midi.onMessage = ({ message, time }) => {
    // Tocar un teclado MIDI no cuenta como gesto: el sonido sigue parado hasta el primero en la página.
    if (message.type === 'on' && ctx.state !== 'running') {
      wake();
      hint(t('midi.click'));
    }
    if (!links.receive(message)) player.receive(message, time);
  };
  midi.onLost = () => player.reset();
  midi.onChange = () => {
    settings.refresh();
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
  /** Si el playlist y el piano roll siguen la reproducción. Es del programa: va en el entorno. */
  const follow = {
    get: () => env.follow,
    set(on: boolean) {
      env.follow = on;
      report(saveEnvironment(env));
    },
  };
  const assistant = createAssistant(env, useTool);
  const settings = createSettings(env, {
    hint, midi, assistant,
    linking: {
      ...linking,
      start() {
        // Taparía los mandos.
        findWindow('settings')?.close();
        linking.start();
      },
    },
    onChange() {
      listen();
      sender.clock = env.midi.clock;
      clock.refresh();
      visualizer.refresh();
      browser?.refresh();
      refreshPresets();
    },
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
    capture, sampleRate: ctx.sampleRate, sample: (id) => library.get(id), media,
    pattern: () => ({ id: song.current.id, name: patternName(song.current) }),
    name: () => project.name || t('file.untitled'),
    missing: () => missingNow().length,
  });
  const isEmpty = (channel: Channel) => !channel.visual?.media && !channel.synth && !channel.midi && library.idOf(channel.source) === EMPTY;
  /** Señala los canales que no suenan, porque están vacíos o les falta el sample. */
  function markSilent(): void {
    for (const { channel, row } of entries) {
      row.el.classList.toggle('missing', library.missingOf(filesOf(channel)).length > 0);
      row.el.classList.toggle('empty', isEmpty(channel));
    }
    browser?.refresh();
  }

  const report = (work: Promise<void>) => void work.catch((e: Error) => hint(e.message));
  const title = ({ name }: Sound) => name.replace(/\.[^.]+$/, '');

  /** Espera a que se lea ese archivo y, si no se puede, lo cuenta en cristiano. */
  async function decoding(file: { name: string }, work: Promise<SampleData>): Promise<SampleData> {
    try {
      return await work;
    } catch (e) {
      console.error(e);
      throw new Error(t('sample.failed', { file: file.name }));
    }
  }
  /** Lo lee y lo deja en la biblioteca del proyecto. */
  const read = (sound: Sound) => decoding(sound,
    typeof sound.source === 'string' ? library.get(sound.source) : sound.source().then((file) => library.add(file)));

  /** El preset de un archivo, si ese sonido lo es. */
  const presetIn = async ({ name, source }: Sound) =>
    (typeof source !== 'string' && isPreset(name) ? readPresetFile(await source()) : undefined);

  /** Los puntos de bucle que traiga su archivo. Quedan puestos, sin encender el bucle. */
  function loopOf(sample: SampleData) {
    const file = library.filesOf([library.idOf(sample)]).at(0);
    return (file && readWavLoop(file.bytes)) ?? {};
  }

  async function load(entry: Entry, sound: Sound): Promise<void> {
    if (mediaKind(sound.name)) return audioClips.addMedia(sound);
    const preset = await presetIn(sound);
    if (preset) return openPreset(entry, preset);
    const sample = await read(sound);
    await entry.channel.load(title(sound), sample);
    entry.channel.setParams(loopOf(sample));
    markSilent();
    if (entries.includes(entry)) select(entry);
  }

  /** Pone un preset en un canal. Si es de otro instrumento, el canal pasa a ser ese, con su nombre. */
  async function openPreset(entry: Entry, { kind, name, values, sample }: PresetFile): Promise<void> {
    const { channel } = entry;
    const target = presetTarget(kind)!;
    const other = { root: DEFAULTS.root, ...WHOLE };
    if (target.type === 'effect') throw new Error(t('presets.forSlot', { name }));
    if (target.type === 'synth') {
      const params = readSynthParams(target.id, values);
      if (channel.synth?.id !== target.id) {
        // El sample que hubiera no se queda en el proyecto, y su nota base tampoco.
        if (!channel.synth && !channel.midi) await channel.load(name, await library.get(EMPTY), defaultSampleFx());
        if (!entries.includes(entry)) return;
        channel.describe(name, channel.color);
        channel.fineTune = 0;
        channel.setParams(other);
      }
      channel.setSynth(params, target.id);
      markOpened(channel, kind, name, params);
    } else {
      const { fx, params } = readSamplerValues(values);
      if (sample) {
        const { id, size, root, fineTune } = sample;
        const stored = storedOf(sample);
        // Con la misma clave es el mismo sonido: no se guarda dos veces.
        if (stored && library.filesOf([id]).length === 0) library.store([stored]);
        else if (!stored && !id.startsWith('kit:')) library.store([], [{ id, name: sample.name, size }]);
        await channel.load(name, await library.get(id), fx);
        if (!entries.includes(entry)) return;
        channel.fineTune = fineTune;
        channel.setParams({ ...params, root, ...readCut({ ...sample }) });
      } else {
        if (channel.synth || channel.midi) await channel.load(name, await library.get(EMPTY), fx);
        if (!entries.includes(entry)) return;
        channel.setFx(fx);
        channel.setParams(params);
      }
      markOpened(channel, kind, name, samplerValues(channel.fx, channel.params));
    }
    markSilent();
    select(entry);
  }

  /**
   * El canal pasa a ser otro instrumento, vacío y con su nombre. Conserva las notas, la mezcla, el tiempo,
   * los efectos de nota, los grupos de corte, las voces y la zona de teclas: lo que no es del instrumento.
   */
  async function replace(entry: Entry, kind: ChannelKind): Promise<void> {
    if (kind === 'media') return pickMedia();
    const { channel } = entry;
    const { cutGroup, cutBy, cutSelf, polyphony, keyFrom, keyTo } = channel.params;
    // El sample que hubiera no se queda en el proyecto.
    if (kind === 'sample' || !channel.synth) await channel.load(kindName(kind), await library.get(EMPTY), defaultSampleFx());
    if (!entries.includes(entry)) return;
    if (kind === 'device') channel.setMidi({ output: devices.names()[0] ?? '', channel: 0 });
    else if (isVisual(kind)) channel.setVisual(createVisual(kind));
    else if (kind !== 'sample') channel.setSynth(createSynth(kind).params, kind);
    channel.describe(kindName(kind), channel.color);
    channel.fineTune = 0;
    channel.setParams({ ...DEFAULTS, ...WHOLE, cutGroup, cutBy, cutSelf, polyphony, keyFrom, keyTo });
    markSilent();
    select(entry);
  }

  /** El sample de un canal, con su archivo si es del usuario. */
  function presetSample(channel: Channel): PresetSample | undefined {
    const id = library.idOf(channel.source);
    if (id === EMPTY) return undefined;
    const file = library.filesOf([id]).at(0);
    const { root } = channel.params;
    return {
      id, name: file?.name ?? library.missingOf([id]).at(0)?.name ?? channel.name,
      size: file?.bytes.byteLength ?? library.missingOf([id]).at(0)?.size ?? 0, bytes: file?.bytes,
      root, fineTune: channel.fineTune, ...packCut(channel.params),
    };
  }

  /** Canal nuevo con ese sample, antes de `before` o al final. */
  async function insert(name: string, sample: SampleData, before?: Entry, kind: ChannelKind = 'sample'): Promise<void> {
    const channel = await Channel.create(ctx, name, sample, master);
    if (kind === 'device') channel.setMidi({ output: devices.names()[0] ?? '', channel: 0 });
    else if (isVisual(kind)) channel.setVisual(createVisual(kind));
    else if (kind !== 'sample') channel.setSynth({}, kind);
    else channel.setParams(loopOf(sample));
    // Ni los equipos ni el vídeo suenan: no necesitan pista.
    if (kind !== 'device' && !isVisual(kind)) channel.mixerTrack = freeTrack(mixer, entries.map((e) => e.channel));
    const at = before ? entries.indexOf(before) : -1;
    add(channel, at < 0 ? entries.length : at);
    markSilent();
  }
  const audioClips = createAudioClips({
    ctx, song, mixer, project, hint, report, capture,
    channels: () => entries.map((e) => e.channel),
    async insert(sound) {
      await insertSound(sound);
      return entries[entries.length - 1].channel;
    },
    insertMedia,
    sample: (id) => library.get(id), opened: () => opened, latency: () => audioInput.latency,
    showPlaylist: () => { if (!playlist) $('open-playlist').click(); },
  });
  /** Una foto o un vídeo: su canal y, si tiene sonido, otro que lo toca. Los dos usan el mismo archivo. */
  async function insertMedia(sound: Sound): Promise<Channel[]> {
    const kind = mediaKind(sound.name);
    if (!kind || typeof sound.source === 'string') throw new Error(t('media.failed', { file: sound.name }));
    const file = await sound.source();
    const about = await MediaFiles.describe(file, sound.name, kind).catch((e: unknown) => {
      console.error(e);
      throw new Error(t('media.failed', { file: sound.name }));
    });
    const audio = kind === 'video' ? await library.add(file).catch(() => undefined) : undefined;
    const id = audio ? library.idOf(audio) : await library.keep(file);
    await insert(title(sound), await library.get(EMPTY), undefined, 'media');
    const seen = entries[entries.length - 1].channel;
    seen.setVisual({ ...createVisual('media'), media: { id, ...about } });
    markSilent();
    if (!audio) return [seen];
    await insert(title(sound), audio);
    return [seen, entries[entries.length - 1].channel];
  }
  async function insertSound(sound: Sound): Promise<void> {
    if (mediaKind(sound.name)) return audioClips.addMedia(sound);
    const preset = await presetIn(sound);
    if (!preset) return insert(title(sound), await read(sound));
    // Antes de crear el canal, para no dejar uno vacío.
    if (presetTarget(preset.kind)?.type === 'effect') throw new Error(t('presets.forSlot', { name: preset.name }));
    await insert(preset.name, await library.get(EMPTY));
    await openPreset(entries[entries.length - 1], preset);
  }
  /** Un canal vacío, en el que cargar un sample, o un sintetizador. */
  const insertNew = async (kind: ChannelKind, before?: Entry) => (kind === 'media' ? pickMedia() : insert(kindName(kind), await library.get(EMPTY), before, kind));
  /** Pide el archivo: un canal de foto o vídeo sin ninguno no sería nada. */
  async function pickMedia(): Promise<void> {
    const file = await pickAny(MEDIA_EXTENSIONS.join(','));
    if (file) await audioClips.addMedia(soundOf(file));
  }
  $('add').onclick = () => {
    const { left, bottom } = $('add').getBoundingClientRect();
    // Si no cabe debajo, el menú se recoloca solo.
    openAddMenu(left, bottom, (kind) => report(insertNew(kind)));
  };

  // Lo que se oye al pulsar un sonido del navegador. No entra en el proyecto.
  let heard: AudioBufferSourceNode | undefined;
  let previews = 0;
  function stopPreview(): void {
    previews++;
    heard?.stop();
    heard = undefined;
  }
  async function preview(sound: Sound): Promise<void> {
    stopPreview();
    const mine = previews;
    const { source } = sound;
    const sample = await decoding(sound, typeof source === 'string' ? library.get(source)
      : source().then(async (file) => decodeSample(ctx, await file.arrayBuffer())));
    if (mine !== previews) return;
    heard = new AudioBufferSourceNode(ctx, { buffer: toAudioBuffer(sample) });
    // Como sonaría en un canal nuevo, y por la pista Master.
    const level = new GainNode(ctx, { gain: DEFAULT_VOLUME ** 2 });
    heard.connect(level).connect(master);
    heard.onended = () => level.disconnect();
    heard.start();
  }

  /** Carga en el canal elegido. Si ya suena a algo, pregunta antes. */
  function use(sound: Sound, x: number, y: number): void {
    const entry = selected;
    const put = (work: Promise<void>) => report(work.then(() =>
      hint(t('browser.used', { name: sound.name, channel: selected?.channel.name ?? '' }))));
    if (!entry) return put(insertSound(sound));
    if (isEmpty(entry.channel)) return put(load(entry, sound));
    openChoice(t('browser.replace', { channel: entry.channel.name, name: sound.name }), [
      { label: t('browser.overwrite'), run: () => put(load(entry, sound)) },
      { label: t('browser.new'), run: () => put(insertSound(sound)) },
    ], x, y);
  }

  dropSound($('workspace'), (sound) => report(insertSound(sound)));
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
  const visibleSteps = () => (isCompact() ? STEPS : env.rackSteps);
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
    // Sin título, el botón del graph editor va en el pie.
    if (isCompact()) $('add').after($('open-graph'));
    else $('rack-title').append($('open-graph'));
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
    }
    graph?.refresh();
  }
  onLayout(layOut);
  let edge = $('workspace').getBoundingClientRect().left;
  browser = createBrowser(env, {
    files: project.files, factory: createKit().map(({ name }) => ({ name, source: `kit:${name}` })),
    preview: (sound) => report(preview(sound)), use, hint,
    openSong: ({ open, handle }) => project.openFile(open, handle),
    demos: DEMOS.map((id) => ({
      name: `demo.${id}` as const,
      genre: DEMO_INFO[id].genre,
      open: () => project.openState(buildDemo(id, kitNames, t(`demo.${id}`)), t(`demo.${id}`), arranged),
    })),
    addFolder: settings.addFolder, allow: settings.allow,
    moved() {
      const { left } = $('workspace').getBoundingClientRect();
      if (isCompact() || left === edge) return;
      // El rack se mueve con el espacio de trabajo: así vuelve a su sitio al cerrar el panel.
      if (placed) rack.place(rack.left + left - edge, rack.top);
      edge = left;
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
  const visualizer = createVisualizer($<HTMLButtonElement>('visualizer'), master, mixer, env, () => {
    settings.refresh();
    report(saveEnvironment(env));
  });
  createLoad($('cpu'), mixer);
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
      seconds: (step) => lyricsHost.secondsOf(step + (song.mode === 'song' ? song.loopStart : 0)),
      channels: () => entries.map((e) => e.channel), playing: () => transport.playing,
      stepSeconds: () => 15 / applied, device: () => env.audio.input?.id ?? '',
      source: master,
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
  const heardPosition = () => (heardStep = Math.max(heardStep, transport.positionAt(audibleTime(ctx, performance.now()))));
  transport.onSegment = (segment) => {
    metronome.follow(segment);
    entries.forEach(({ channel }) => channel.follow(segment));
    mixer.follow(segment);
    sender.follow(segment);
    sendAhead();
  };
  /** Con `live`, lo que se lance en él, en vez del patrón o la canción. */
  function start(delay = 0, from = startIndex(), live?: Launcher): void {
    recording?.stop();
    launcher?.tick();
    if (transport.playing) transport.stop();
    song.live = live;
    song.rewind(from);
    transport.play(from, delay);
    paused = undefined;
    heardStep = -Infinity;
    shown = from;
    frame ||= requestAnimationFrame(showPosition);
    play.setAttribute('aria-pressed', 'true');
  }
  /** Para. Con `at`, en pausa ahí; si no, vuelve al principio. */
  function halt(at?: number): void {
    recording?.stop();
    launcher?.tick();
    if (transport.playing) transport.stop();
    song.live = undefined;
    paused = at;
    play.setAttribute('aria-pressed', 'false');
    cancelAnimationFrame(frame);
    showPosition();
  }
  /** Sigue donde se dejó, o empieza. */
  async function resume(): Promise<void> {
    await ctx.resume();
    start(0, paused ?? startIndex());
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
    applyTempo(transport.playing ? transport.bpmAt(position) : transport.bpm);
    // Con un bucle, parado, se ve dónde empezará: dentro de él.
    playlist?.setPosition(song.mode === 'song' && !song.live ? exact ?? startIndex() : song.start);
    launcher?.tick();
    // Parado, en el piano roll se ve dónde empezará el patrón, si no es al principio.
    roll?.setPosition(song.mode === 'pattern' && !song.live ? exact ?? stoppedRoll() : undefined);
    events?.setPosition(song.live ? undefined : exact);
    // Hasta que suena el primer paso, el reloj se queda donde empieza.
    showClock(exact ?? (transport.playing ? song.indexAt(shown) : startIndex()));
    shown = heard;
    if (transport.playing) frame = requestAnimationFrame(showPosition);
  }
  play.onclick = () => void (!transport.playing ? resume() : noStop() ? halt() : pause());
  $('stop').onclick = () => halt();

  const modes = { pattern: $('mode-pattern'), song: $('mode-song') };
  /** Lo que se abre hecho se oye entero: en modo canción y con el playlist a la vista. */
  function arranged(): void {
    setMode('song');
    if (!findWindow('playlist')) $('open-playlist').click();
  }
  function setMode(mode: 'pattern' | 'song'): void {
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

  /** Los acordes de la canción en el patrón elegido: los de donde se toca por primera vez. */
  function patternChords(steps = song.patternLength(song.current)): ChordSpan[] {
    const first = song.clips.filter((c) => c.pattern === song.current).reduce<Clip | undefined>((a, b) => (a && a.start <= b.start ? a : b), undefined);
    const from = first?.pattern ? first.start - (first.offset ?? 0) : 0;
    return chordsIn(song.markers, from, from + steps);
  }
  const editCurve = (pattern: Pattern) => openCurve(pattern, { song, hint, length: lengthMenu });
  /** Un clip de automatización para ese mando, en el compás donde empieza la canción, listo para dibujar. */
  function addCurve(id: string): void {
    const { pattern } = song.addCurve(id, knobs.fixedOf(id) ?? 0, describe(id), Math.floor(song.start / 16) * 16);
    project.touch();
    if (!playlist) $('open-playlist').click();
    song.select(pattern);
    editCurve(pattern);
  }
  /** Un canal nuevo que ya suena a eso, al final del rack. */
  async function newChannel(name: string, sound: ChannelSound): Promise<Channel> {
    const kit = sound.startsWith('kit:');
    await insert(name, await library.get(kit ? sound : EMPTY));
    const { channel } = entries[entries.length - 1];
    if (!kit) setPreset(channel, sound as SynthPresetName);
    return channel;
  }
  function setPreset(channel: Channel, preset: SynthPresetName): void {
    const { id, params } = synthPreset(preset);
    channel.setSynth(params, id);
    markSilent();
  }
  /** Los músicos de sesión tocan en ese patrón. */
  function playSession(pattern: Pattern): void {
    song.select(pattern);
    const sound = (channel: Channel, role: Role, style: StyleId) => {
      const preset = sessionSound(role, style);
      if (!preset.startsWith('kit:')) setPreset(channel, preset as SynthPresetName);
      channel.volume = volumeOf(role, style) ?? DEFAULT_VOLUME;
    };
    openSession({
      hint, hold: project.hold, sound,
      channels: () => entries.map((e) => e.channel).filter((c) => !c.visual),
      length: () => song.current.length,
      chords: patternChords,
      async create(role, style) {
        const channel = await newChannel(t(`session.${role}`), sessionSound(role, style));
        channel.volume = volumeOf(role, style) ?? DEFAULT_VOLUME;
        return channel;
      },
      remove(channel) {
        const entry = entries.find((e) => e.channel === channel);
        if (entry) remove(entry);
      },
      report,
    });
  }
  function patternMenu(pattern: Pattern, x: number, y: number): void {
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
      [{ label: t('pattern.length'), run: () => lengthMenu(pattern, x, y) }],
      [
        { label: t('menu.clone'), run: () => song.select(song.clonePattern(pattern)) },
        {
          label: t('menu.remove'), disabled: song.patterns.length === 1,
          run: () => openConfirm(t('pattern.remove', { name: patternName(pattern) }), t('remove'), x, y,
            () => song.removePattern(pattern)),
        },
      ],
    ]]);
  }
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
  const current = $('pattern');
  current.onclick = () => {
    const box = current.getBoundingClientRect();
    openMenu(box.left, box.bottom, t('patterns'), [[song.patterns.map((p) => (
      { label: patternName(p), checked: p === song.current, run: () => song.select(p) }))]]);
  };
  onMenu(current, (x, y) => patternMenu(song.current, x, y));
  const turnPattern = (by: number) => {
    const next = song.patterns[song.patterns.indexOf(song.current) + by];
    if (next) song.select(next);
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
    }
    $('open-graph').setAttribute('aria-pressed', String(graph !== undefined));
  }
  $('open-graph').onclick = toggleGraph;

  /** `open`: solo abrirlo, sin cerrarlo si ya lo está. */
  function toggleRoll(open = false): void {
    const opened = findWindow('piano-roll');
    if (opened) {
      if (!opened.rescue() && !open) opened.close();
      return;
    }
    if (!selected) return;
    openWindow({
      id: 'piano-roll', title: () => t('roll'), subtitle: () => `${selected?.channel.name}, ${patternName(song.current)}`,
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
            if (selected) openMelody(selected.channel, { hint, hold: project.hold, chords: patternChords });
          };
          roll = createPianoRoll(selected!.channel, {
            hint, chords: patternChords,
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
      id: 'mixer', title: () => t('mixer'),
      tabs: [{
        id: 'mixer', label: () => t('mixer'), icon: '',
        createGui() {
          mixerView = createMixerView(mixer, { ctx, hint, freeze: (track, name) => report(audioClips.freezeStrip(track, name)), compression: () => env.compression, channels: () => entries.map((e) => e.channel), selected: () => selected?.channel });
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
      id: 'events', title: () => t('events'), subtitle: () => (song.mode === 'song' ? t('song') : patternName(song.current)),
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
  $('open-playlist').onclick = () => {
    const opened = findWindow('playlist');
    if (opened) {
      if (!opened.rescue()) opened.close();
      return;
    }
    openWindow({
      id: 'playlist', title: () => t('playlist'), subtitle: () => patternName(song.current),
      tabs: [{
        id: 'playlist', label: () => t('playlist'), icon: '',
        createGui() {
          playlist = createPlaylist(song, {
            hint, patternMenu, editCurve, follow, launch: openLauncher,
            newCurve: () => (knobs.last ? { name: describe(knobs.last), make: () => addCurve(knobs.last!) } : undefined),
            audio(player) {
              const channel = player as Channel;
              const { start: from, end } = channel.params;
              return { name: channel.name, color: colorOf(entries.find((e) => e.channel === channel)!), sample: channel.sample, from, to: Math.min(end, channel.seconds),
                ...(channel.visual?.media && { thumb: media.thumb(channel.visual.media) }) };
            },
            audioMenu(player, x, y) { entries.find((e) => e.channel === player)?.row.menu(x, y); },
            drop: (sound, track, start) => report(audioClips.dropClip(sound, track, start)),
            seek: seekSong,
          });
          return playlist.el;
        },
        destroyGui: () => { playlist = undefined; },
      }],
    });
  };

  let launcher: LauncherView | undefined;
  function openLauncher(): void {
    openWindow({
      id: 'launcher', title: () => t('launcher'),
      tabs: [{
        id: 'launcher', label: () => t('launcher'), icon: '',
        createGui() {
          launcher = createLauncher({
            song, hint, report, halt,
            now: () => transport.positionAt(ctx.currentTime), heard: heardPosition, stepSeconds: () => 15 / transport.bpm,
            async play(live) {
              await ctx.resume();
              start(0, 0, live);
            },
          });
          return launcher.el;
        },
        destroyGui: () => { launcher = undefined; },
      }],
    });
  }

  // Pestañas de las pantallas pequeñas: cada una trae su ventana y la del rack las cierra.
  const tabs = { browser: $('tab-browser'), 'piano-roll': $('tab-roll'), playlist: $('tab-playlist'), mixer: $('tab-mixer'), settings: $('tab-settings') };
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
  $('tab-rack').onclick = closeWindows;
  for (const [id, b] of Object.entries(tabs)) {
    const open = { browser: $('open-browser'), 'piano-roll': $('open-roll'), playlist: $('open-playlist'), mixer: $('open-mixer'), settings: $('settings') }[id]!;
    b.onclick = () => { if (frontWindow() !== id) open.click(); };
  }

  recording = createRecording({
    ctx, transport, song, metronome, knobs, options: env.record, hint, openEvents: () => toggleEvents(true),
    saved: () => report(saveEnvironment(env)),
    selected: () => selected?.channel,
    has: (channel) => entries.some((e) => e.channel === channel),
    play(delay) {
      start(delay);
    },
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
    refreshCurves();
    launcher?.refresh();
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
    roll?.drawChords();
    exporter.refresh();
    if (!transport.playing) showClock(paused);
    project.touch();
  };

  const readAgain = () => {
    mixerView?.refresh();
    // Elegir otra vez el mismo patrón hace que canales, ventanas y playlist se vuelvan a leer.
    song.select(song.current);
    project.refresh();
  };
  onLanguage(readAgain);
  onTheme(readAgain);

  // Panel de ayuda: dice qué es lo que hay bajo el ratón. Los mandos ponen además su valor.
  const named = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[title]') : null);
  addEventListener('pointerover', (e) => {
    // Con el dedo saldría al tocar cada botón, cuando ya se ha pulsado.
    const el = e.pointerType === 'touch' ? null : named(e);
    if (el) hint(el.title);
  });
  addEventListener('pointerout', (e) => { if (named(e)) hint(''); });

  const bpm = $<HTMLInputElement>('bpm');
  const bpmValid = () => bpm.value !== '' && bpm.validity.valid;
  /** Lo que enseña el campo: mientras suena, el tempo que se mueve solo. */
  function showTempo(): void {
    show(bpm, tempo, showTempo);
    if (document.activeElement !== bpm) bpm.value = String(tempo.get());
  }
  // Se graba y se mueve solo como cualquier mando: es `main.tempo`.
  const tempo = moving({ min: TEMPO_MIN, max: TEMPO_MAX, get: () => transport.bpm, change: setBpm, target: () => mainTarget('tempo') });
  bpm.oninput = () => {
    if (bpmValid()) tempo.change(bpm.valueAsNumber);
  };
  bpm.onchange = () => {
    if (!bpmValid()) bpm.value = String(transport.bpm);
    tempo.release();
  };
  showTempo();

  const held = new Set<number>();
  function releaseKeys(): void {
    for (const note of held) selected?.channel.noteOff(note);
    held.clear();
  }
  addEventListener('keydown', (e) => {
    const turn = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (turn && e.ctrlKey && e.shiftKey && !isTyping(e)) {
      e.preventDefault();
      selected?.channel.rotate(turn);
      return;
    }
    if (e.ctrlKey && e.code === 'KeyK' && !isTyping(e)) {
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
    if (e.ctrlKey && e.code === 'KeyM' && !e.shiftKey && !isTyping(e)) {
      e.preventDefault();
      if (!e.repeat) recording?.toggleMetronome();
      return;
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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'F6') {
      e.preventDefault();
      return toggleRack();
    }
    if (e.code === 'F7') {
      e.preventDefault();
      return toggleRoll();
    }
    if (e.code === 'F9') {
      e.preventDefault();
      return toggleMixer();
    }
    const typing = isTyping(e);
    if (typing && e.target !== bpm) return;
    // Con el sample sonando entero al soltar, hace falta una forma de callarlo.
    if (e.code === 'Escape') {
      stopPreview();
      entries.forEach(({ channel }) => channel.silence());
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) void togglePlay();
      return;
    }
    if (e.code === 'KeyL' && !typing && !e.repeat) return setMode(song.mode === 'song' ? 'pattern' : 'song');
    const key = KEYS.indexOf(e.code);
    if (key < 0 || e.repeat || typing || !selected) return;
    wake();
    held.add(60 + key);
    selected.channel.noteOn(60 + key, { pressedAt: e.timeStamp });
  });
  addEventListener('keyup', (e) => {
    // Sin esto, soltar el espacio pulsaría además el botón que tenga el foco.
    if (e.code === 'Space' && (!isTyping(e) || e.target === bpm)) e.preventDefault();
    const note = 60 + KEYS.indexOf(e.code);
    if (held.delete(note)) selected?.channel.noteOff(note, e.timeStamp);
  });
  // Al perder el foco no llega el keyup: sin esto, las notas se quedarían sonando.
  addEventListener('blur', releaseKeys);

  await project.start();
  assistant.sync();
  const lost = document.querySelectorAll('.channel.missing').length;
  if (lost > 0) hint(t('missing.left', { n: lost }));
  if (env.midi.cable && await midi.allowed()) void midi.connectCable().catch(console.error);
  if (audio.failed) hint(t('audio.output.failed', { name: audio.failed }));
  // Parado hasta el primer gesto: los navegadores lo exigen y así no gasta CPU.
  await ctx.suspend();
  started = true;
}
