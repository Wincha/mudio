import type { Channel } from '../core/channel.ts';
import { decodeSample } from '../core/decode.ts';
import { keepTable, ownTable } from '../core/own-tables.ts';
import { tablesOf } from '../core/synth.ts';
import { TABLES } from '../core/synth-spec.ts';
import { cutTable, readWav } from '../core/table-import.ts';
import { OSCILLATORS } from '../core/wave.ts';
import { FRAME, level, MAX_FRAMES } from '../core/wave-tables.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { pickAny } from './files.ts';
import { openMenu } from './popup.ts';
import { dropSound } from './sound-drag.ts';

const OWN = TABLES.indexOf('own');
/** Hasta dónde se dibuja, por arriba y por abajo. */
const TOP = 1.3;
const PAD = 8;
/** Muestras a cada lado que se promedian al suavizar. */
const SOFT = 24;

const FIGURES: [Key, (x: number) => number][] = [
  ['choice.sine', (x) => Math.sin(2 * Math.PI * x)],
  ['choice.triangle', (x) => 1 - 4 * Math.abs(((x + 0.25) % 1) - 0.5)],
  ['choice.saw', (x) => 1 - 2 * x],
  ['choice.square', (x) => (x < 0.5 ? 1 : -1)],
  ['choice.noise', () => Math.random() * 2 - 1],
];

const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

function key(label: Key, className: string, run: (b: HTMLButtonElement) => void, sign?: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `key ${className}`;
  if (sign) {
    b.textContent = sign;
    tag(tag(b, 'label', label), 'title', label);
  } else tag(b, 'text', label);
  b.onclick = () => run(b);
  return b;
}
function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}

/**
 * El editor de tablas de ondas: se dibuja la onda que suena, se añaden y se quitan ondas, o se saca la tabla de un
 * audio. Cambiar una de fábrica hace una copia propia. `shown` es el oscilador que se está viendo.
 */
export function createTableEditor(channel: Channel, shown: { osc: number }, hint: (text: string) => void): Control {
  let line = false;
  /** Mientras se dibuja, lo que habrá al soltar. */
  let draft: Float32Array | undefined;

  const params = () => channel.synth?.params ?? {};
  const table = () => (channel.synth ? tablesOf(channel.synth)[shown.osc - 1] : undefined) ?? new Float32Array(FRAME);
  /** Qué onda se ve: la que suena con el mando de posición. */
  const place = (count: number) => Math.round((params()[`position${shown.osc}`] ?? 0) * (count - 1));
  const own = () => (params()[`table${shown.osc}`] === OWN ? ownTable(params()[`own${shown.osc}`]) : undefined);

  function go(frame: number, count: number): Record<string, number> {
    return { [`position${shown.osc}`]: count > 1 ? frame / (count - 1) : 0 };
  }
  function put(data: Float32Array, frame: number, name = own()?.name ?? t('synth.drawn')): void {
    channel.setSynth({ [`table${shown.osc}`]: OWN, [`own${shown.osc}`]: keepTable(name, data), ...go(frame, data.length / FRAME) });
  }
  /** Cambia la onda que se ve. */
  function change(make: (wave: Float32Array) => Float32Array): void {
    const data = table().slice();
    const at = place(data.length / FRAME);
    data.set(make(data.slice(at * FRAME, (at + 1) * FRAME)), at * FRAME);
    put(data, at);
  }

  async function load(name: string, read: () => Promise<ArrayBuffer>): Promise<void> {
    try {
      const bytes = await read();
      const wav = readWav(bytes);
      const pcm = wav?.data ?? (await decodeSample(new OfflineAudioContext(1, 1, 48000), bytes)).channels[0];
      const data = cutTable(pcm, wav?.frame);
      if (channel.synth?.id !== 'wave') return;
      put(data, 0, name.replace(/\.[^.]+$/, ''));
      hint(t('synth.tableLoaded', { name, n: data.length / FRAME }));
    } catch (e) {
      console.error(e);
      hint(t('sample.failed', { file: name }));
    }
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'table-canvas';
  canvas.setAttribute('role', 'img');
  tag(canvas, 'label', 'synth.editTable');
  const paint = (target: HTMLCanvasElement, wave: Float32Array, grid: boolean) => {
    const { clientWidth: w, clientHeight: h } = target;
    if (w === 0) return;
    target.width = w * devicePixelRatio;
    target.height = h * devicePixelRatio;
    const g = target.getContext('2d')!;
    const style = getComputedStyle(target);
    g.scale(devicePixelRatio, devicePixelRatio);
    const pad = grid ? PAD : 3;
    const y = (v: number) => h / 2 - (v / TOP) * (h / 2 - pad);
    if (grid) {
      g.strokeStyle = style.color;
      g.globalAlpha = 0.3;
      g.beginPath();
      for (let i = 0; i <= 8; i++) {
        const x = pad + (i / 8) * (w - 2 * pad);
        g.moveTo(x, pad);
        g.lineTo(x, h - pad);
      }
      for (const v of [-1, 0, 1]) {
        g.moveTo(pad, y(v));
        g.lineTo(w - pad, y(v));
      }
      g.stroke();
      g.globalAlpha = 1;
    }
    g.strokeStyle = style.accentColor;
    g.lineWidth = grid ? 2 : 1.2;
    g.lineJoin = 'round';
    g.beginPath();
    const points = Math.min(FRAME, Math.round(w * 2));
    for (let i = 0; i < points; i++) g.lineTo(pad + (i / (points - 1)) * (w - 2 * pad), y(wave[Math.round((i / (points - 1)) * (FRAME - 1))]));
    g.stroke();
  };

  let last: readonly [number, number] | undefined;
  let before: Float32Array | undefined;
  const at = (e: PointerEvent) => {
    const b = canvas.getBoundingClientRect();
    const x = clamp((e.clientX - b.left - PAD) / (b.width - 2 * PAD), 0, 1);
    const y = clamp(((b.top + b.height / 2 - e.clientY) / (b.height / 2 - PAD)) * TOP, -TOP, TOP);
    return [Math.round(x * (FRAME - 1)), y] as const;
  };
  /** Una recta de un punto a otro, en lo que se está dibujando. */
  function stroke(from: readonly [number, number], to: readonly [number, number]): void {
    const [a, b] = from[0] <= to[0] ? [from, to] : [to, from];
    for (let i = a[0]; i <= b[0]; i++) draft![i] = a[0] === b[0] ? to[1] : a[1] + ((b[1] - a[1]) * (i - a[0])) / (b[0] - a[0]);
    paint(canvas, draft!, true);
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const data = table();
    const start = place(data.length / FRAME) * FRAME;
    before = data.slice(start, start + FRAME);
    draft = before.slice();
    last = at(e);
    canvas.setPointerCapture(e.pointerId);
    stroke(last, last);
  };
  canvas.onpointermove = (e) => {
    if (!draft || !last) return;
    if (line) {
      draft = before!.slice();
      return stroke(last, at(e));
    }
    // El navegador junta los movimientos de cada cuadro: con todos, la línea no hace esquinas.
    const all = e.getCoalescedEvents?.() ?? [];
    for (const move of all.length > 0 ? all : [e]) {
      const next = at(move);
      stroke(last, next);
      last = next;
    }
  };
  const finish = (keep: boolean) => {
    const done = draft;
    draft = undefined;
    if (done && keep) change(() => done);
    else refresh();
  };
  canvas.onpointerup = () => finish(true);
  canvas.onpointercancel = () => finish(false);
  canvas.onpointerenter = () => hint(t('synth.drawTip'));
  canvas.onpointerleave = () => hint('');

  const oscillators = OSCILLATORS.map((n) => {
    const b = key('synth.oscillator', '', () => {
      shown.osc = n;
      refresh();
    });
    tag(b, 'text', 'synth.oscillator', { n });
    return b;
  });
  const name = div('table-name');
  const modes = ([['synth.free', false], ['synth.line', true]] as const).map(([label, value]) => {
    const b = key(label, '', () => {
      line = value;
      refresh();
    });
    return { b, value };
  });
  const figure = key('param.shape', '', (b) => {
    const { left, bottom } = b.getBoundingClientRect();
    openMenu(left, bottom, t('param.shape'), [[FIGURES.map(([label, f]) => ({
      label: t(label),
      run: () => change(() => {
        const wave = Float32Array.from({ length: FRAME }, (_, i) => f(i / FRAME));
        level(wave);
        return wave;
      }),
    }))]]);
  });
  const smooth = key('synth.smooth', '', () => change((wave) => wave.map((_, i) => {
    let sum = 0;
    for (let k = -SOFT; k <= SOFT; k++) sum += wave[(i + k + FRAME) % FRAME];
    return sum / (2 * SOFT + 1);
  })));
  const open = key('synth.loadTable', 'main', () => {
    void pickAny('audio/*,.wav,.flac,.ogg,.mp3').then((file) => { if (file) return load(file.name, () => file.arrayBuffer()); });
  });

  const frames = div('table-frames');
  frames.setAttribute('role', 'group');
  tag(frames, 'label', 'synth.table');
  const add = key('synth.addFrame', 'table-add', () => {
    const data = table();
    const i = place(data.length / FRAME);
    const next = new Float32Array(data.length + FRAME);
    next.set(data.subarray(0, (i + 1) * FRAME));
    // Una copia de la que se ve, detrás de ella.
    next.set(data.subarray(i * FRAME), (i + 1) * FRAME);
    put(next, i + 1);
  }, '+');
  const remove = key('synth.removeFrame', 'table-remove', () => {
    const data = table();
    const count = data.length / FRAME;
    const i = place(count);
    const next = new Float32Array(data.length - FRAME);
    next.set(data.subarray(0, i * FRAME));
    next.set(data.subarray((i + 1) * FRAME), i * FRAME);
    put(next, Math.min(i, count - 2));
  }, '×');

  let painted: Float32Array | undefined;
  let visible = -1;
  function refresh(): void {
    if (channel.synth?.id !== 'wave' || draft) return;
    const data = table();
    const count = data.length / FRAME;
    const current = place(count);
    oscillators.forEach((b, i) => b.setAttribute('aria-pressed', String(OSCILLATORS[i] === shown.osc)));
    for (const { b, value } of modes) b.setAttribute('aria-pressed', String(value === line));
    const id = TABLES[params()[`table${shown.osc}`]];
    name.textContent = `${own()?.name ?? t(`choice.${id === 'own' ? 'basic' : id}`)} · ${current + 1}/${count}`;
    add.disabled = count >= MAX_FRAMES;
    remove.disabled = count <= 1;
    const width = canvas.clientWidth;
    if (width === 0) return;
    paint(canvas, data.subarray(current * FRAME, (current + 1) * FRAME), true);
    if (painted !== data) {
      painted = data;
      visible = -1;
      frames.replaceChildren(...Array.from({ length: count }, (_, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'table-frame';
        b.setAttribute('aria-label', t('synth.frame', { n: i + 1 }));
        b.append(document.createElement('canvas'));
        b.onclick = () => channel.setSynth(go(i, count));
        return b;
      }));
      [...frames.children].forEach((b, i) => paint(b.firstElementChild as HTMLCanvasElement, data.subarray(i * FRAME, (i + 1) * FRAME), false));
    }
    [...frames.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === current)));
    if (visible !== current) {
      visible = current;
      // Solo esta lista: `scrollIntoView` movería también la ventana.
      const b = frames.children[current] as HTMLElement;
      if (b.offsetLeft < frames.scrollLeft || b.offsetLeft + b.offsetWidth > frames.scrollLeft + frames.clientWidth) {
        frames.scrollLeft = b.offsetLeft - frames.clientWidth / 2;
      }
    }
  }
  new ResizeObserver(() => {
    painted = undefined;
    refresh();
  }).observe(canvas);

  const el = div('box synth-group table-editor',
    div('table-head', ...oscillators, name, open),
    canvas,
    div('table-tools', ...modes.map((m) => m.b), figure, smooth),
    div('table-strip', frames, add, remove));
  el.setAttribute('role', 'group');
  tag(el, 'label', 'synth.tables');
  dropSound(el, ({ name: file, source }) => {
    // Los de fábrica son golpes: no hay de dónde sacar una onda.
    if (typeof source === 'string') return hint(t('sample.failed', { file }));
    void load(file, async () => (await source()).arrayBuffer());
  });
  return { el, refresh };
}
