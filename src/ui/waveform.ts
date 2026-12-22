import type { Channel } from '../core/channel.ts';
import type { SampleData } from '../core/types.ts';
import { t } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';

const BLOCK = 256;

interface Peaks {
  min: Float32Array;
  max: Float32Array;
}

const cache = new WeakMap<SampleData, Peaks>();

/** Mínimo y máximo de cada bloque, para dibujar samples largos sin recorrerlos enteros cada vez. */
function peaksOf(sample: SampleData): Peaks {
  let peaks = cache.get(sample);
  if (peaks) return peaks;
  const length = sample.channels[0].length;
  const blocks = Math.ceil(length / BLOCK);
  peaks = { min: new Float32Array(blocks).fill(Infinity), max: new Float32Array(blocks).fill(-Infinity) };
  const { min, max } = peaks;
  for (const pcm of sample.channels) {
    for (let b = 0; b < blocks; b++) {
      let lo = min[b];
      let hi = max[b];
      for (let i = b * BLOCK, end = Math.min(length, i + BLOCK); i < end; i++) {
        const x = pcm[i];
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      min[b] = lo;
      max[b] = hi;
    }
  }
  cache.set(sample, peaks);
  return peaks;
}

/** Trazado de la onda entre dos segundos del sample, con los dos lados juntos: de 0 a 1 de ancho y 1 de alto. */
export function wavePath(sample: SampleData, from: number, to: number, points: number): string {
  const { min, max } = peaksOf(sample);
  const block = (x: number) => ((from + (to - from) * x) * sample.sampleRate) / BLOCK;
  const [top, bottom]: [string[], string[]] = [[], []];
  for (let i = 0; i < points; i++) {
    const [first, last] = [Math.max(0, Math.floor(block(i / points))), Math.min(min.length, Math.ceil(block((i + 1) / points)))];
    let [lo, hi] = [0, 0];
    for (let b = first; b < last; b++) [lo, hi] = [Math.min(lo, min[b]), Math.max(hi, max[b])];
    const x = (i / points).toFixed(4);
    top.push(`${x} ${(0.5 - Math.min(1, hi) / 2 - 0.01).toFixed(3)}`);
    bottom.push(`${x} ${(0.5 - Math.max(-1, lo) / 2 + 0.01).toFixed(3)}`);
  }
  return `M${top.join('L')}L${bottom.reverse().join('L')}z`;
}

export interface Waveform extends Control {
  destroy(): void;
}

/** Las asas. Las del bucle solo se ven con él encendido. */
const HANDLES = ['start', 'end', 'loopStart', 'loopEnd'] as const;
type HandleId = (typeof HANDLES)[number];
const NAMES = { start: 'start', end: 'end', loopStart: 'loop.start', loopEnd: 'loop.end' } as const;
const isStart = (id: HandleId) => id === 'start' || id === 'loopStart';

/** Onda del sample: clic para escuchar, rueda para el zoom y asas para inicio, fin y bucle. */
export function createWaveform(channel: Channel, hint: (text: string) => void): Waveform {
  const el = document.createElement('div');
  el.className = 'wave';
  const canvas = document.createElement('canvas');
  const info = document.createElement('span');
  info.className = 'wave-info';
  const handles = Object.fromEntries(HANDLES.map((id): [HandleId, HTMLElement] => {
    const handle = document.createElement('div');
    handle.className = `handle ${isStart(id) ? 'start' : 'end'}${id.startsWith('loop') ? ' loop' : ''}`;
    return [id, handle];
  })) as Record<HandleId, HTMLElement>;
  el.append(canvas, info, ...Object.values(handles));

  let sample = channel.sample;
  let total = sample.channels[0].length;
  // Parte visible, en frames.
  let from = 0;
  let visible = total;
  let frame = 0;

  const limits = () => {
    const { start, end, loopStart, loopEnd } = channel.params;
    const until = Math.min(total, end * sample.sampleRate);
    return { start: start * sample.sampleRate, end: until, loopStart: loopStart * sample.sampleRate, loopEnd: Math.min(until, loopEnd * sample.sampleRate) };
  };

  function draw(): void {
    frame = 0;
    const ratio = devicePixelRatio;
    const width = Math.round(el.clientWidth * ratio);
    const height = Math.round(el.clientHeight * ratio);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const g = canvas.getContext('2d')!;
    const at = limits();
    const { start, end } = at;
    const theme = getComputedStyle(el);
    const [ink, dim, rule] = ['--accent', '--dim', '--line'].map((name) => theme.getPropertyValue(name));
    const middle = height / 2;
    const y = (x: number) => middle - x * middle * 0.94;
    const perPixel = visible / width;
    g.clearRect(0, 0, width, height);
    const { loop, loopFade } = channel.params;
    const x = (frames: number) => ((frames - from) / visible) * width;
    if (loop !== 'off' && at.loopEnd > at.loopStart) {
      g.fillStyle = ink;
      g.globalAlpha = 0.16;
      g.fillRect(x(at.loopStart), 0, x(at.loopEnd) - x(at.loopStart), height);
      if (loop === 'forward' && loopFade > 0) {
        // La cuña del fundido: crece hacia el final.
        g.beginPath();
        g.moveTo(x(at.loopEnd - loopFade * (at.loopEnd - at.loopStart)), height);
        g.lineTo(x(at.loopEnd), 0);
        g.lineTo(x(at.loopEnd), height);
        g.fill();
      }
      g.globalAlpha = 1;
    }
    g.fillStyle = rule;
    g.fillRect(0, middle, width, ratio);

    if (perPixel < 2) {
      // Muy de cerca se unen las muestras con una línea.
      g.lineWidth = 1.5 * ratio;
      g.strokeStyle = ink;
      for (const pcm of sample.channels) {
        g.beginPath();
        for (let i = Math.floor(from); i <= Math.min(total - 1, Math.ceil(from + visible)); i++) {
          g.lineTo((i - from) / perPixel, y(pcm[i]));
        }
        g.stroke();
      }
    } else {
      const blocks = perPixel >= BLOCK * 2 ? peaksOf(sample) : undefined;
      for (let px = 0; px < width; px++) {
        const a = Math.floor(from + px * perPixel);
        // Una muestra de más, para que las columnas vecinas se toquen.
        const b = Math.min(total, Math.floor(from + (px + 1) * perPixel) + 1);
        let lo = Infinity;
        let hi = -Infinity;
        if (blocks) {
          for (let k = Math.floor(a / BLOCK); k < Math.ceil(b / BLOCK); k++) {
            lo = Math.min(lo, blocks.min[k]);
            hi = Math.max(hi, blocks.max[k]);
          }
        } else {
          for (const pcm of sample.channels) {
            for (let i = a; i < b; i++) {
              if (pcm[i] < lo) lo = pcm[i];
              if (pcm[i] > hi) hi = pcm[i];
            }
          }
        }
        if (lo > hi) continue;
        g.fillStyle = a >= start && a < end ? ink : dim;
        g.fillRect(px, y(hi), 1, Math.max(ratio, y(lo) - y(hi)));
      }
    }
    for (const key of HANDLES) {
      const x = (at[key] - from) / visible;
      handles[key].hidden = x < 0 || x > 1 || (key.startsWith('loop') && loop === 'off');
      handles[key].style.left = `${x * 100}%`;
    }
  }
  const schedule = () => { frame ||= requestAnimationFrame(draw); };

  function refresh(): void {
    if (channel.sample !== sample) {
      sample = channel.sample;
      total = sample.channels[0].length;
      from = 0;
      visible = total;
    }
    info.textContent = `${t(sample.channels.length === 1 ? 'mono' : 'stereo')}, ${channel.seconds.toFixed(2)} s`;
    schedule();
  }

  for (const key of HANDLES) {
    const handle = handles[key];
    // Distancia del puntero a la línea, para que el asa no salte al cogerla.
    let grab = 0;
    handle.onpointerdown = (e) => {
      const box = handle.getBoundingClientRect();
      grab = e.clientX - (isStart(key) ? box.left : box.right);
      if (e.button === 0) handle.setPointerCapture(e.pointerId);
      if (e.button === 2) channel.setParams({ [key]: isStart(key) ? 0 : Infinity });
      e.stopPropagation();
    };
    handle.oncontextmenu = (e) => e.preventDefault();
    handle.onpointermove = (e) => {
      if (!handle.hasPointerCapture(e.pointerId)) return;
      const box = el.getBoundingClientRect();
      const at = from + ((e.clientX - grab - box.left) / box.width) * visible;
      const now = limits();
      const loop = key.startsWith('loop');
      // Un bucle necesita dos frames enteros.
      const [least, start, end] = loop ? [2, now.loopStart, now.loopEnd] : [1, now.start, now.end];
      const frames = loop ? Math.round(at) : at;
      if (isStart(key)) channel.setParams({ [key]: Math.max(0, Math.min(end - least, frames)) / sample.sampleRate });
      else channel.setParams({ [key]: at >= total ? Infinity : Math.max(start + least, frames) / sample.sampleRate });
      const value = limits()[key] / sample.sampleRate;
      hint(`${t(NAMES[key])}: ${value.toFixed(3)} s`);
    };
    handle.onpointerup = () => hint('');
  }
  // Hay que soltarla siempre: con bucle no acabaría nunca.
  let heard: number | undefined;
  const stop = (at = performance.now()) => {
    if (heard === undefined) return;
    heard = undefined;
    channel.noteOff(60, at);
  };
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || heard !== undefined) return;
    heard = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    channel.noteOn(60, { pressedAt: e.timeStamp, preview: true });
  };
  canvas.onlostpointercapture = (e) => { if (e.pointerId === heard) stop(e.timeStamp); };
  el.onpointerenter = () => hint(t('wave.tip'));
  el.onpointerleave = () => hint('');
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const box = el.getBoundingClientRect();
    const at = (e.clientX - box.left) / box.width;
    const sideways = e.deltaX || (e.shiftKey ? e.deltaY : 0);
    if (sideways) {
      from += Math.sign(sideways) * visible * 0.1;
    } else {
      const next = Math.min(total, Math.max(Math.min(32, total), visible * (e.deltaY > 0 ? 1.25 : 0.8)));
      from += (visible - next) * at;
      visible = next;
    }
    from = Math.max(0, Math.min(total - visible, from));
    schedule();
  }, { passive: false });

  const observer = new ResizeObserver(schedule);
  observer.observe(el);
  refresh();
  return {
    el, refresh,
    destroy() {
      stop();
      observer.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
