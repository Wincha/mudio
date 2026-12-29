import type { AudioSystem } from '../engines/audio-system.ts';
import { clockText } from '../core/console.ts';
import { decodeSample } from '../core/decode.ts';
import { AUDIO_EXTENSIONS, isSound } from '../core/folders.ts';
import { createInstrument, DEFAULTS, type Instrument } from '../core/instrument.ts';
import { LiveLoudness } from '../core/loudness.ts';
import { ASIDE, type Mixer } from '../core/mixer.ts';
import { Balance, BANDS, heardLoudness, matchGain, tilt } from '../core/reference.ts';
import type { SampleData } from '../core/types.ts';
import { language, t, tag } from '../i18n/index.ts';
import type { Measured } from '../worklets/reference.worker.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { pickAny } from './files.ts';
import { nextFrame } from './frames.ts';
import { runJob } from './jobs.ts';
import { say } from './keyboard.ts';
import { createMover } from './mover.ts';
import { dropSound } from './sound-drag.ts';
import { wavePath } from './waveform.ts';
import { findWindow, openWindow } from './window.ts';

export interface ReferenceHost {
  system: AudioSystem;
  mixer: Mixer;
  report(work: Promise<unknown>): void;
}

interface Loaded extends Measured { name: string; sample: SampleData; seconds: number }
/** La última que se abrió, hasta que se recarga la página: no es de la canción, y no se guarda con ella. */
let loaded: Loaded | undefined;
/** Por dónde iba, en segundos. */
let place = 0;
let matched = true;

const inDb = (x: number) => x.toLocaleString(language(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Lo que tarda en llegar el último trozo de lo otro después de cambiar, en milisegundos. */
const SETTLE = 400;
/** Cada cuánto se rehacen las cuentas a la vista. */
const EVERY = 500;

/**
 * Comparar la canción con otra ya acabada. La referencia suena en lugar de la canción, sin pasar por ningún efecto, y a su misma
 * sonoridad: lo que suena más alto parece siempre mejor.
 */
export function openReference({ system, mixer, report }: ReferenceHost): void {
  const opened = findWindow('reference');
  if (opened) return opened.raise();
  const { ctx } = system;
  const rate = ctx.sampleRate;
  let meter = new LiveLoudness(rate);
  let balance = new Balance(rate);
  let listening = false;
  let settled = 0;
  let instrument: Instrument | undefined;
  /** Cuándo empezó a sonar desde `place`. */
  let began = 0;
  let closed = false;
  let shown = 0;
  let frame = 0;

  const song = () => heardLoudness(meter.integrated, mixer.volume);
  const now = () => (listening && loaded ? (place + Math.max(0, ctx.currentTime - began)) % loaded.seconds : place);

  const stopTape = mixer.tape((sides) => {
    if (listening || performance.now() < settled) return;
    meter.push(sides);
    balance.push(sides);
    if (performance.now() - shown > EVERY) show();
  });

  const setGain = () => {
    if (!loaded || !instrument) return;
    const gain = matched ? matchGain(song(), loaded.loudness) : 1;
    instrument.setGains(gain, gain);
  };
  function start(): void {
    if (!instrument) return;
    instrument.stopAll();
    setGain();
    instrument.setParams({ start: place });
    began = ctx.currentTime;
    instrument.noteOn(DEFAULTS.root);
  }
  function listen(on: boolean): void {
    if (on === listening || (on && !instrument)) return;
    if (on) {
      void ctx.resume();
      listening = true;
      start();
    } else {
      place = now();
      listening = false;
      settled = performance.now() + SETTLE;
      // Se apaga ya callada, para que no chasquee.
      const old = instrument;
      setTimeout(() => { if (!listening) old?.stopAll(); }, 50);
    }
    mixer.listenAside(on);
    say(t(on ? 'reference.other' : 'reference.own'));
    show();
    move();
  }
  function seek(seconds: number): void {
    place = seconds;
    if (listening) start();
    show();
    move();
  }

  async function prepare({ sample }: Loaded): Promise<void> {
    const next = await createInstrument(ctx, sample, { loop: 'forward', declick: 'transient', mainPitch: false }, system.master);
    if (closed || loaded?.sample !== sample) return next.dispose();
    instrument?.dispose();
    instrument = next;
    next.route(ASIDE);
    if (listening) start();
    show();
  }
  async function load(name: string, read: () => Promise<File>): Promise<void> {
    if (!isSound(name)) throw new Error(t('reference.unreadable', { name }));
    const next = await runJob(t('reference.loading', { name }), async (signal) => {
      const sample = await decodeSample(ctx, await (await read()).arrayBuffer()).catch(() => { throw new Error(t('reference.unreadable', { name })); });
      signal.throwIfAborted();
      return { name, sample, seconds: sample.channels[0].length / sample.sampleRate, ...await measureIn(sample, signal) };
    });
    if (closed) return;
    loaded = next;
    place = 0;
    await prepare(next);
  }

  const wave = div('reference-wave');
  wave.tabIndex = 0;
  wave.setAttribute('role', 'slider');
  wave.setAttribute('aria-valuemin', '0');
  tag(wave, 'label', 'reference.place');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 1 1');
  svg.setAttribute('preserveAspectRatio', 'none');
  const path = svg.appendChild(document.createElementNS(svg.namespaceURI, 'path'));
  const head = div('reference-head');
  const mover = createMover(head, 'translateX(0)', 'translateX(100%)');
  const empty = tag(div('reference-empty'), 'text', 'reference.empty');
  wave.append(svg, head, empty);
  let drawn: SampleData | undefined;
  wave.onpointerdown = (e) => {
    if (!loaded) return report(pick());
    const { left, width } = wave.getBoundingClientRect();
    seek(Math.max(0, Math.min(0.999, (e.clientX - left) / width)) * loaded.seconds);
  };
  wave.onkeydown = (e) => {
    const by = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
    if (!loaded || (!by && e.key !== 'Home')) return;
    e.preventDefault();
    seek(by ? Math.max(0, Math.min(loaded.seconds - 0.1, now() + by)) : 0);
  };
  const pick = async () => {
    const file = await pickAny(AUDIO_EXTENSIONS.join(','));
    if (file) await load(file.name, async () => file);
  };

  const own = keyButton('reference.own', () => listen(false));
  const other = keyButton('reference.other', () => listen(true));
  const name = div('reference-name');
  const match = checkButton('reference.match', () => matched, (on) => {
    matched = on;
    setGain();
    show();
  });
  const result = div('reference-result');
  const parts = div('reference-parts');

  const curves = document.createElementNS(svg.namespaceURI, 'svg') as SVGSVGElement;
  curves.setAttribute('viewBox', '0 0 100 100');
  curves.setAttribute('preserveAspectRatio', 'none');
  curves.setAttribute('aria-hidden', 'true');
  const [otherLine, ownLine] = ['other', 'own'].map((kind) => {
    const line = curves.appendChild(document.createElementNS(svg.namespaceURI, 'path'));
    line.setAttribute('class', kind);
    return line;
  });
  /** La curva a igual sonoridad: de 10 dB por encima de ella a 50 por debajo. */
  const draw = (line: Element, levels: readonly number[], lufs: number) => {
    const points = Number.isFinite(lufs) ? levels.map((db, i) => `${(i / (BANDS.length - 1) * 100).toFixed(1)} ${(Math.max(0, Math.min(1, (10 - (db - lufs)) / 60)) * 100).toFixed(1)}`) : [];
    line.setAttribute('d', points.length > 0 ? `M${points.join('L')}` : '');
  };
  const scale = div('reference-scale', ...[50, 200, 1000, 4000, 10000].map((hz) => {
    const mark = document.createElement('span');
    mark.textContent = hz < 1000 ? String(hz) : `${hz / 1000}k`;
    mark.style.left = `${BANDS.indexOf(hz as (typeof BANDS)[number]) / (BANDS.length - 1) * 100}%`;
    return mark;
  }));

  function show(): void {
    shown = performance.now();
    own.setAttribute('aria-pressed', String(!listening));
    other.setAttribute('aria-pressed', String(listening));
    other.disabled = !instrument;
    match.refresh();
    name.textContent = loaded?.name ?? '';
    empty.hidden = loaded !== undefined;
    if (loaded && drawn !== loaded.sample) {
      drawn = loaded.sample;
      path.setAttribute('d', wavePath(drawn, 0, loaded.seconds, 600));
    }
    if (loaded) {
      wave.setAttribute('aria-valuemax', String(Math.round(loaded.seconds)));
      wave.setAttribute('aria-valuenow', String(Math.round(now())));
      wave.setAttribute('aria-valuetext', clockText(now()).time);
    }
    const lufs = meter.integrated;
    const heard = song();
    draw(ownLine, balance.levels(), lufs);
    draw(otherLine, loaded?.levels ?? [], loaded?.loudness.integrated ?? -Infinity);
    const texts = [
      Number.isFinite(heard) ? t('reference.song', { lufs: inDb(heard) }) : t('reference.play'),
      ...(loaded ? [t('reference.its', { lufs: inDb(loaded.loudness.integrated) })] : []),
    ];
    result.textContent = texts.join(' · ');
    if (loaded && Number.isFinite(heard)) {
      const more = tilt(balance.levels(), loaded.levels, lufs - loaded.loudness.integrated);
      const [low, mid, high] = more.map((db) => `${db >= 0.05 ? '+' : ''}${inDb(db)}`);
      parts.textContent = t('reference.parts', { low, mid, high });
    } else parts.textContent = '';
  }
  /** El cabezal, solo mientras suena la referencia. */
  function move(): void {
    frame = 0;
    if (closed || !loaded) return;
    mover.to(now() / loaded.seconds);
    if (listening) frame ||= nextFrame(move);
  }

  openWindow({
    id: 'reference', title: () => t('reference'), over: 'mixer',
    focus: () => other,
    onClose() {
      listen(false);
      closed = true;
      void stopTape();
      const old = instrument;
      setTimeout(() => old?.dispose(), 50);
    },
    tabs: [{
      id: 'reference', label: () => t('reference'), icon: '',
      createGui() {
        const el = div('tab-reference',
          div('reference-switch', own, other), div('line', keyButton('reference.open', () => report(pick())), name), wave,
          div('line', match.el), result, div('reference-curves', curves, scale), parts,
          tag(div('dim'), 'text', 'reference.tip'),
          div('melody-foot', keyButton('reference.again', () => {
            meter = new LiveLoudness(rate);
            balance = new Balance(rate);
            show();
          })));
        dropSound(el, ({ name: file, source }) => {
          if (typeof source !== 'string') report(load(file, source));
        });
        show();
        move();
        return el;
      },
    }],
  });
  if (loaded) report(prepare(loaded));
}

function measureIn(sample: SampleData, signal: AbortSignal): Promise<Measured> {
  const worker = new Worker(new URL('../worklets/reference.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Measured>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
    worker.onmessage = ({ data }: MessageEvent<Measured>) => resolve(data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage(sample);
  }).finally(() => worker.terminate());
}
