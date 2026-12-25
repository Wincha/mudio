import type { Channel } from '../core/channel.ts';
import { bands } from '../core/console.ts';
import type { ProjectInfo } from '../core/project-state.ts';
import type { Sequence } from '../core/step-sequencer.ts';
import { actionAt, playingAt, sceneOf, VISUALS, VISUAL_ROOT, type VisualId, type VisualParam } from '../core/visual.ts';
import { DRAWERS } from '../core/visual-draw.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Hint } from './channel-controls.ts';
import { melodyOf, SingingScore, type MelodyNote } from '../core/singing.ts';
import { a4Of } from '../core/pitch.ts';
import { listenPitch, MIC_ICON } from './mic.ts';
import { tuning } from './tuner.ts';
import { mediaAt } from '../core/media.ts';
import type { MediaFiles } from './media.ts';
import type { LyricLine } from '../core/lyrics.ts';
import { createLyricsEditor, type LyricsHost } from './lyrics.ts';
import { knob, labelled, type Control } from './drag-value.ts';
import { noteName } from '../core/note-name.ts';
import { createSelect } from './select.ts';
import { findWindow, openWindow, type WindowTab } from './window.ts';

const ICON = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/></svg>';

/** El nombre de una acción de un plugin de vídeo. */
export const actionName = (id: VisualId, action: number) => t(`visual.action.${VISUALS[id].actions[action].id}` as Key);

/** Lo que hace esa nota en un canal de vídeo, si hace algo. */
export function noteAction(channel: Channel, note: number): string | undefined {
  const id = channel.visual?.id;
  if (!id || !actionAt(id, note)) return undefined;
  return actionName(id, Math.round(note) - VISUAL_ROOT);
}

/** La pestaña de un canal de vídeo: sus ajustes, qué hace cada nota y el botón del visor. */
export function createVisualTab(channel: Channel, hint: Hint, use: (control: Control) => HTMLElement, openVideo: () => void, lyrics: LyricsHost, others: () => Channel[]): WindowTab {
  let leave = () => {};
  return {
    destroyGui: () => leave(),
    id: 'visual', label: () => t('video'), icon: ICON,
    createGui() {
      const el = document.createElement('div');
      el.className = 'tab-visual';
      const id = channel.visual!.id;
      const row = el.appendChild(document.createElement('div'));
      row.className = 'device-row';
      for (const p of VISUALS[id].params as readonly VisualParam[]) {
        const label = `visual.param.${p.id}` as Key;
        const set = (v: number) => {
          if (channel.visual) channel.setVisual({ ...channel.visual, params: { ...channel.visual.params, [p.id]: v } });
        };
        if (p.channel) {
          // Los que pueden llevar una melodía: los que suenan.
          const all = () => [{ value: 0, label: 'visual.melody.none' as Key },
            ...others().filter((c) => !c.visual).map((c) => ({ value: c.id, label: 'visual.melody.none' as Key, name: c.name }))];
          row.append(use(labelled(label, createSelect<number>(label, all, () => {
            const id = channel.visual?.params[p.id] ?? 0;
            return others().some((c) => c.id === id) ? id : 0;
          }, set))));
          continue;
        }
        if (p.choices) {
          row.append(use(labelled(label, createSelect(label, p.choices.map((c, i) => ({ value: i, label: `visual.choice.${c}` as Key })),
            () => channel.visual?.params[p.id] ?? p.reset, set))));
          continue;
        }
        row.append(use(labelled(label, knob({
          label, min: 0, max: 100, reset: Math.round(p.reset * 100), hint, format: (v) => `${v} %`,
          get: () => Math.round((channel.visual?.params[p.id] ?? p.reset) * 100),
          change: (v) => set(v / 100),
        }, 'big ring blue'))));
      }
      const open = row.appendChild(document.createElement('button'));
      open.type = 'button';
      open.className = 'key';
      tag(open, 'text', 'video.open');
      open.onclick = openVideo;
      const tip = el.appendChild(tag(document.createElement('p'), 'text', id === 'text' ? 'video.textTip' : id === 'dancer' ? 'video.danceTip' : id === 'karaoke' ? 'video.karaokeTip' : id === 'media' ? 'video.mediaTip' : 'video.tip'));
      tip.className = 'dim';
      if (id === 'karaoke') {
        const editor = createLyricsEditor(lyrics, hint);
        leave = editor.destroy;
        el.append(editor.el);
      }
      // Qué hace cada nota, para escribirlas en el piano roll.
      const list = el.appendChild(document.createElement('ul'));
      list.className = 'visual-actions';
      list.setAttribute('role', 'list');
      VISUALS[id].actions.forEach((a, i) => {
        const item = list.appendChild(document.createElement('li'));
        const note = item.appendChild(document.createElement('b'));
        note.textContent = noteName(VISUAL_ROOT + i);
        item.append(` ${actionName(id, i)}${'scene' in a && a.scene ? ` · ${t('video.scene')}` : ''}`);
      });
      return el;
    },
  };
}

export interface VideoHost {
  /** Los canales de vídeo, en el orden del rack: el primero, debajo. */
  layers(): Channel[];
  /** El paso del transporte que se oye en esa secuencia, o donde está parada. */
  step(sequence: Sequence): number;
  info(): ProjectInfo;
  lyrics(): readonly LyricLine[];
  /** El paso de la canción que se oye o, parada, donde empezará. */
  songStep(): number;
  media: MediaFiles;
  /** Segundos desde el principio de la vuelta hasta ese paso de ella. */
  seconds(step: number): number;
  /** Todos los canales: de uno sale la melodía del karaoke. */
  channels(): Channel[];
  playing(): boolean;
  /** Lo que dura un paso ahora, en segundos. */
  stepSeconds(): number;
  /** El micro elegido, o vacío, el del sistema. */
  device(): string;
  /** Lo que suena, para la onda y el espectro. */
  source: AudioNode;
}

/** Lo que pasa entre dos dibujos con la música parada, en ms. */
const STILL = 80;

/** Abre el visor del vídeo o, si ya estaba abierto, lo cierra. */
export function toggleVideo(host: VideoHost): void {
  const opened = findWindow('video');
  if (opened) {
    if (!opened.rescue()) opened.close();
    return;
  }
  let stop = () => {};
  openWindow({
    id: 'video', keep: () => 'video', title: () => t('video'),
    tabs: [{
      id: 'video', label: () => t('video'), icon: ICON,
      createGui() {
        const view = document.createElement('div');
        view.className = 'video-view';
        const canvas = view.appendChild(document.createElement('canvas'));
        tag(canvas, 'label', 'video');
        canvas.setAttribute('role', 'img');
        const empty = view.appendChild(tag(document.createElement('p'), 'text', 'video.empty'));
        empty.className = 'video-empty';
        const g = canvas.getContext('2d')!;
        const analyser = host.source.context.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.6;
        host.source.connect(analyser);
        const wave = new Float32Array(analyser.fftSize);
        const spectrum = new Float32Array(analyser.frequencyBinCount);
        const heights: number[] = [];
        const begun = performance.now();
        let frame = 0;
        // Puntuar: el micro contra la melodía del canal que diga el karaoke.
        const score = new SingingScore();
        let melody: { events: Float64Array; notes: MelodyNote[] } | undefined;
        let release: (() => void) | undefined;
        let asked = 0;
        const guide = () => {
          const id = host.layers().find((c) => c.visual?.id === 'karaoke' && !c.muted)?.visual?.params.melody;
          return id ? host.channels().find((c) => c.id === id && !c.visual) : undefined;
        };
        const notesOf = (channel: Channel) => {
          const { events } = channel.compiled;
          if (melody?.events !== events) melody = { events, notes: melodyOf(events.length ? channel.compiled : { events }) };
          return melody.notes;
        };
        /** Por dónde va la vuelta de ese canal. */
        const lapStep = (channel: Channel) => {
          const { offset, length } = channel.compiled;
          const at = host.step(channel.compiled) - offset;
          return at - Math.floor(at / length) * length;
        };
        const sing = view.appendChild(document.createElement('button'));
        sing.type = 'button';
        sing.className = 'tuner-mic video-sing';
        sing.innerHTML = MIC_ICON;
        sing.append(tag(document.createElement('span'), 'text', 'karaoke.score'));
        tag(sing, 'title', 'karaoke.score.tip');
        sing.setAttribute('aria-pressed', 'false');
        const status = view.appendChild(document.createElement('p'));
        status.className = 'video-status';
        status.setAttribute('role', 'status');
        const quiet = () => {
          asked++;
          release?.();
          release = undefined;
          sing.setAttribute('aria-pressed', 'false');
        };
        sing.onclick = async () => {
          status.textContent = '';
          if (sing.getAttribute('aria-pressed') === 'true') return quiet();
          sing.setAttribute('aria-pressed', 'true');
          score.reset();
          const mine = ++asked;
          try {
            const leave = await listenPitch(host.source.context as AudioContext, (hz, late) => {
              const channel = guide();
              if (!channel || !host.playing()) return;
              const at = lapStep(channel) - late / host.stepSeconds();
              if (at >= 0) score.update(at, hz === undefined ? undefined : 69 + 12 * Math.log2(hz / a4Of(tuning.cents)), notesOf(channel));
            }, host.device());
            if (mine !== asked) leave();
            else release = leave;
          } catch {
            if (mine !== asked) return;
            quiet();
            status.textContent = t('tuner.denied');
          }
        };
        let painted = 0;
        const draw = () => {
          frame = requestAnimationFrame(draw);
          // Con la música parada solo se mueve lo que va por su cuenta: con unos pocos fotogramas basta.
          const now = performance.now();
          if (!host.playing() && now - painted < STILL) return;
          painted = now;
          const ratio = devicePixelRatio || 1;
          const width = Math.max(1, Math.round(view.clientWidth * ratio));
          const height = Math.max(1, Math.round(view.clientHeight * ratio));
          if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
          const layers = host.layers().filter((c) => c.visual && !c.muted);
          empty.hidden = layers.length > 0;
          if (!layers.length) {
            sing.hidden = true;
            if (release) quiet();
            g.fillStyle = '#000';
            g.fillRect(0, 0, width, height);
            return;
          }
          analyser.getFloatTimeDomainData(wave);
          analyser.getFloatFrequencyData(spectrum);
          bands(spectrum, analyser.context.sampleRate, 32, heights);
          const info = host.info();
          const lead = guide();
          sing.hidden = !lead;
          if (!lead && release) quiet();
          const percent = score.percent;
          sing.dataset.score = String(percent ?? '');
          const singing = lead && release ? { notes: notesOf(lead), trail: score.trail, percent, step: lapStep(lead) } : undefined;
          const [lyrics, songStep] = [host.lyrics(), host.songStep()];
          layers.forEach((channel, i) => {
            const { id, params } = channel.visual!;
            const sequence = channel.playing;
            const { media: file } = channel.visual!;
            const moment = file && mediaAt({ clips: channel.playingClips, notes: sequence, total: file.seconds, seconds: host.seconds, step: host.step(sequence) });
            const source = file && host.media.live(channel.id, file, moment, host.playing());
            const media = source && moment ? { source, width: file.width, height: file.height, moment } : undefined;
            DRAWERS[id](g, {
              width, height, time: (performance.now() - begun) / 1000, ...sceneOf(id, sequence, host.step(sequence)),
              playing: playingAt(sequence, host.step(sequence)), wave, bands: heights, info, lyrics, songStep, singing, media, params, over: i > 0,
            });
          });
        };
        draw();
        stop = () => {
          quiet();
          host.media.rest();
          cancelAnimationFrame(frame);
          host.source.disconnect(analyser);
        };
        return view;
      },
      destroyGui: () => stop(),
    }],
  });
}
