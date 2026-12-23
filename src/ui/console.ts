import { bands, clockText, VISUALIZERS } from '../core/console.ts';
import type { Environment } from '../core/environment.ts';
import type { Mixer } from '../core/mixer.ts';
import { tag, type Key } from '../i18n/index.ts';
import { div } from './dom.ts';
import { openPopup } from './popup.ts';

/** Cada cuánto se escribe el reloj mientras corre, en ms. */
const REWRITE = 50;

/**
 * Reloj de la consola: lo que ha pasado o lo que queda de lo que suena, la canción o el patrón.
 * Al pulsarlo cambia de modo; `changed` lo guarda.
 */
export function createClock(el: HTMLButtonElement, env: Environment, changed: () => void) {
  const time = document.createElement('span');
  const hundredths = document.createElement('small');
  el.append(time, hundredths);
  let elapsed = 0;
  let total = 0;
  let written = 0;
  function draw(): void {
    const remaining = env.console.clock === 'remaining';
    const text = clockText(remaining ? total - elapsed : elapsed, remaining);
    if (time.textContent !== text.time) time.textContent = text.time;
    if (hundredths.textContent !== `:${text.hundredths}`) hundredths.textContent = `:${text.hundredths}`;
  }
  el.onclick = () => {
    env.console.clock = env.console.clock === 'elapsed' ? 'remaining' : 'elapsed';
    draw();
    changed();
  };
  draw();
  return {
    /** En segundos: lo que ha pasado y lo que dura todo. `running`, si va a seguir llegando: entonces no hace falta escribir cada vez. */
    show(at: number, length: number, running = false): void {
      // Las centésimas pasan igual de deprisa a la vista sin escribirlas en cada fotograma.
      const now = performance.now();
      if (running && now - written < REWRITE) return;
      written = now;
      elapsed = at;
      total = length;
      draw();
    },
    refresh: draw,
  };
}

/** Lo menos que pasa entre dos dibujos, en ms: unos 30 por segundo. */
const HALF = 25;
/** Lo que cae una barra del espectro en un segundo, de toda la altura. */
const FALL = 1.5;

/**
 * Visualizador de la salida general: espectro, onda o nada. La FFT la hace el `AnalyserNode` del navegador, y solo
 * cuando se dibuja. Solo se dibuja mientras suena algo; apagado, ni siquiera se conecta.
 */
export function createVisualizer(el: HTMLButtonElement, source: AudioNode, mixer: Mixer, env: Environment, changed: () => void) {
  const canvas = el.appendChild(document.createElement('canvas'));
  const g = canvas.getContext('2d')!;
  const analyser = source.context.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.7;
  const spectrum = new Float32Array(analyser.frequencyBinCount);
  const wave = new Float32Array(analyser.fftSize);
  const heights: number[] = [];
  /** Lo dibujado: cada barra sube de golpe y cae despacio. */
  const shown: number[] = [];
  let drawn = 0;
  let connected = false;
  let frame = 0;
  let heard = -Infinity;

  function connect(): void {
    const on = env.console.visualizer !== 'off';
    if (on !== connected) {
      if (on) source.connect(analyser);
      else source.disconnect(analyser);
      connected = on;
    }
    el.dataset.mode = env.console.visualizer;
  }
  function draw(): void {
    frame = 0;
    // Con la mitad de fotogramas se ve igual de vivo.
    if (performance.now() - drawn < HALF && performance.now() - heard < 500) {
      frame = requestAnimationFrame(draw);
      return;
    }
    const ratio = devicePixelRatio || 1;
    const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    g.clearRect(0, 0, w, h);
    const mode = env.console.visualizer;
    // Tras un rato en silencio se deja en blanco.
    const live = performance.now() - heard < 500;
    if (mode === 'off' || !live || w === 0) {
      shown.length = 0;
      return;
    }
    const now = performance.now();
    const fall = Math.min(1, (now - drawn) / 1000) * FALL;
    drawn = now;
    g.fillStyle = g.strokeStyle = getComputedStyle(canvas).color;
    if (mode === 'spectrum') {
      analyser.getFloatFrequencyData(spectrum);
      const step = 4 * ratio;
      bands(spectrum, analyser.context.sampleRate, Math.floor(w / step), heights);
      heights.forEach((x, i) => {
        const y = shown[i] = Math.max(x, (shown[i] ?? 0) - fall);
        if (y > 0) g.fillRect(i * step, h - y * h, step - ratio, y * h);
      });
    } else {
      analyser.getFloatTimeDomainData(wave);
      g.lineWidth = 1.5 * ratio;
      g.beginPath();
      for (let x = 0; x <= w; x++) {
        const y = (1 - Math.max(-1, Math.min(1, wave[Math.min(wave.length - 1, Math.floor((x / w) * wave.length))]))) * h / 2;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    frame = requestAnimationFrame(draw);
  }
  mixer.onLevels(() => {
    heard = performance.now();
    if (env.console.visualizer !== 'off') frame ||= requestAnimationFrame(draw);
  });
  el.onclick = () => {
    const { visualizer } = env.console;
    env.console.visualizer = VISUALIZERS[(VISUALIZERS.indexOf(visualizer) + 1) % VISUALIZERS.length];
    refresh();
    changed();
  };
  function refresh(): void {
    connect();
    cancelAnimationFrame(frame);
    drawn = 0;
    draw();
  }
  connect();
  return { refresh };
}

/** Lo que tarda en calcularse el audio, sobre lo que tiene. */
export function createLoad(el: HTMLElement, mixer: Mixer): void {
  const history: number[] = [];
  /** La gráfica, si está abierta. */
  let draw: (() => void) | undefined;
  const value = el.appendChild(document.createElement('span'));
  const show = (load: number) => {
    value.textContent = `${Math.round(load * 100)} %`;
    el.classList.toggle('high', load > 0.8);
  };
  show(0);
  mixer.onLoad((load) => {
    history.push(load);
    if (history.length > HISTORY) history.shift();
    show(load);
    draw?.();
  });
  el.tabIndex = 0;
  const open = () => {
    const { left, bottom } = el.getBoundingClientRect();
    const graph = loadGraph(mixer.node.context as AudioContext, history);
    draw = () => {
      if (graph.el.isConnected) graph.draw();
      else draw = undefined;
    };
    openPopup(graph.el, left, bottom + 4);
    graph.draw();
  };
  el.onclick = open;
  el.onkeydown = (e) => { if (e.key === 'Enter') open(); };
}

/** Medidas que se recuerdan: el último minuto, a dos por segundo. */
const HISTORY = 120;

/** La carga del último minuto y lo que la rodea: frecuencia, retraso de salida y memoria. */
function loadGraph(ctx: AudioContext, history: readonly number[]): { el: HTMLElement; draw(): void } {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${HISTORY - 1} 100`);
  svg.setAttribute('preserveAspectRatio', 'none');
  const line = svg.appendChild(document.createElementNS(NS, 'path'));
  const rows = div('load-rows');
  const row = (label: Key) => {
    const value = document.createElement('b');
    rows.append(tag(document.createElement('span'), 'text', label), value);
    return value;
  };
  const [average, highest, rate, latency] = [row('load.average'), row('load.highest'), row('load.rate'), row('load.latency')];
  // Solo lo dice Chromium.
  const heap = () => (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  const memory = heap() === undefined ? undefined : row('load.memory');
  const el = div('load-panel', tag(document.createElement('strong'), 'text', 'load.title'), svg, rows);
  el.setAttribute('role', 'dialog');
  tag(el, 'label', 'load.title');
  return {
    el,
    draw() {
      const percent = (load: number) => `${Math.round(load * 100)} %`;
      const start = HISTORY - history.length;
      line.setAttribute('d', history.map((load, i) => `${i ? 'L' : 'M'}${start + i} ${100 - Math.min(1, load) * 100}`).join(''));
      average.textContent = percent(history.reduce((a, b) => a + b, 0) / Math.max(1, history.length));
      highest.textContent = percent(Math.max(0, ...history));
      rate.textContent = `${ctx.sampleRate / 1000} kHz`;
      latency.textContent = `${Math.round((ctx.baseLatency + (ctx.outputLatency || 0)) * 1000)} ms`;
      if (memory) memory.textContent = `${Math.round(heap()! / 2 ** 20)} MB`;
    },
  };
}
