import { correlation, loudest, peak, SCOPE, spectrum, trigger } from '../core/analyzer.ts';
import { readParams, type Effect } from '../core/effects.ts';
import { LiveLoudness } from '../core/loudness.ts';
import { t, tag } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { nextFrame } from './frames.ts';
import { noteName, pitchOf } from '../core/note-name.ts';

/** Lo más grave y lo más agudo que se pinta del espectro, en Hz. */
const LOWEST = 20;
const HIGHEST = 20000;
/** Cada cuánto cambia lo que se lee, en ms: más deprisa no da tiempo a leerlo. */
const READING = 150;

/** La nota (con C5 = 60) más cercana a una frecuencia. */
const noteOf = (hz: number) => noteName(Math.round(pitchOf(hz)));

/**
 * La ventana del analizador: el espectro, la onda o el estéreo de lo que pasa por su ranura y, debajo, lo que se lee
 * (la frecuencia que más suena con su nota, el pico o la correlación entre los lados).
 */
export function analyzerView(effect: Effect, rate: number): Control & { show(samples: Float32Array, frame: number): void } {
  const canvas = document.createElement('canvas');
  canvas.className = 'analyzer-view';
  canvas.setAttribute('aria-hidden', 'true');
  const reading = document.createElement('div');
  reading.className = 'analyzer-reading';
  const el = document.createElement('div');
  el.className = 'analyzer';
  el.append(canvas, reading);
  let samples: Float32Array = new Float32Array(2 * SCOPE);
  const db = new Float32Array(SCOPE / 2);
  /** El espectro que se ve: sube enseguida y baja según el suavizado. */
  const shown = new Float32Array(SCOPE / 2).fill(-Infinity);
  let frame = 0;
  let read = -Infinity;
  const settings = () => readParams(effect.id, effect.params);

  // La sonoridad necesita todo lo que pasa, sin huecos ni repetir: de cada foto, solo lo nuevo.
  let meter = new LiveLoudness(rate);
  let until = 0;
  canvas.onclick = () => {
    if (settings().view === 3) meter = new LiveLoudness(rate);
    refresh();
  };
  function hear(next: Float32Array, at: number): void {
    const fresh = until === 0 ? 0 : Math.min(SCOPE, at - until);
    until = at;
    if (fresh <= 0) return;
    const sides = [next.subarray(SCOPE - fresh, SCOPE), next.subarray(2 * SCOPE - fresh)] as const;
    // Con la pista callada no llega nada nuevo: la foto se repite, y es silencio.
    const still = next.every((x, i) => x === samples[i]);
    meter.push(still ? [new Float32Array(fresh), new Float32Array(fresh)] : sides);
  }

  function show(next: Float32Array, at: number): void {
    const { view, smoothing } = settings();
    if (view === 3) hear(next, at);
    else until = 0;
    samples = next;
    if (view === 0) {
      spectrum(samples, db);
      for (let i = 0; i < db.length; i++) shown[i] = db[i] >= shown[i] ? db[i] : shown[i] * smoothing + db[i] * (1 - smoothing);
    }
    frame ||= nextFrame(draw);
  }

  function draw(): void {
    frame = 0;
    const ratio = devicePixelRatio || 1;
    const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
    if (w === 0 || h === 0) return;
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    const g = canvas.getContext('2d')!;
    const style = getComputedStyle(canvas);
    g.clearRect(0, 0, w, h);
    g.lineWidth = ratio;
    g.strokeStyle = style.getPropertyValue('--line');
    g.fillStyle = g.strokeStyle;
    const { view, floor, span } = settings();
    const now = performance.now();
    const text = now - read >= READING ? (read = now, true) : false;
    const ink = style.color;
    if (view === 0) {
      const top = Math.min(HIGHEST, rate / 2);
      const xOf = (hz: number) => (Math.log(hz / LOWEST) / Math.log(top / LOWEST)) * w;
      // Las décadas y cada 12 dB.
      for (const hz of [100, 1000, 10000]) if (hz < top) g.fillRect(Math.round(xOf(hz)), 0, ratio, h);
      for (let level = -12; level > floor; level -= 12) g.fillRect(0, Math.round((level / floor) * h), w, ratio);
      const hzPerBin = rate / SCOPE;
      g.beginPath();
      const last = shown.length - 1;
      for (let x = 0; x <= w; x++) {
        const from = (LOWEST * (top / LOWEST) ** (x / w)) / hzPerBin;
        const to = (LOWEST * (top / LOWEST) ** ((x + 1) / w)) / hzPerBin;
        let level = -Infinity;
        if (to - from < 1) {
          // En los graves, una frecuencia ocupa varias columnas: entre las dos de al lado, para que no salgan escalones.
          const i = Math.min(last - 1, Math.floor(from));
          const [a, b] = [shown[i], shown[i + 1]];
          level = a === -Infinity || b === -Infinity ? Math.max(a, b) : a + (b - a) * (from - i);
        } else {
          // En los agudos caen varias en una columna: la más alta.
          for (let i = Math.ceil(from); i <= Math.min(last, Math.floor(to)); i++) level = Math.max(level, shown[i]);
        }
        const y = Math.min(1, Math.max(0, level / floor)) * h;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = g.fillStyle = ink;
      g.lineWidth = 1.5 * ratio;
      g.stroke();
      g.lineTo(w, h);
      g.lineTo(0, h);
      g.globalAlpha = 0.25;
      g.fill();
      g.globalAlpha = 1;
      if (text) {
        const loudest = peak(db, rate, floor);
        reading.textContent = loudest ? `${Math.round(loudest.hz)} Hz · ${noteOf(loudest.hz)} · ${loudest.db.toFixed(1)} dB` : '—';
      }
    } else if (view === 1) {
      const length = Math.min(SCOPE, Math.max(2, Math.round(span * rate)));
      const start = trigger(samples, length);
      g.fillRect(0, Math.round(h / 2), w, ratio);
      g.beginPath();
      for (let x = 0; x <= w; x++) {
        const i = start + Math.min(length - 1, Math.floor((x / w) * length));
        const mid = (samples[i] + samples[SCOPE + i]) / 2;
        const y = (1 - Math.max(-1, Math.min(1, mid))) * h / 2;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = ink;
      g.lineWidth = 1.5 * ratio;
      g.stroke();
      if (text) {
        // Por debajo del suelo es silencio (las ranuras suman una nada para no caer en números denormales).
        const level = loudest(samples);
        reading.textContent = level >= floor ? `${t('analyzer.peak')} ${level.toFixed(1)} dB` : '—';
      }
    } else if (view === 3) {
      // Los últimos dos minutos, de -36 a 0 LUFS, con una raya cada seis y otra donde lo piden las plataformas.
      const yOf = (lufs: number) => Math.min(1, Math.max(0, -lufs / 36)) * h;
      for (let level = -6; level > -36; level -= 6) g.fillRect(0, Math.round(yOf(level)), w, ratio);
      g.fillStyle = style.getPropertyValue('--accent');
      g.globalAlpha = 0.5;
      g.fillRect(0, Math.round(yOf(-14)), w, ratio);
      g.globalAlpha = 1;
      const past = meter.history.slice(-1200);
      g.beginPath();
      past.forEach((level, i) => g[i === 0 ? 'moveTo' : 'lineTo']((i / Math.max(300, past.length)) * w, yOf(level)));
      g.strokeStyle = ink;
      g.lineWidth = 1.5 * ratio;
      g.stroke();
      if (text) {
        const say = (x: number) => (x > -70 ? x.toFixed(1) : '−∞');
        reading.textContent = t('analyzer.loudness', { now: say(meter.now), short: say(meter.short), whole: say(meter.integrated) });
      }
    } else {
      // La izquierda y la derecha en diagonal: lo que está en el centro (mono) sube en vertical.
      const size = Math.min(w, h) / 2;
      g.beginPath();
      g.moveTo(w / 2 - size, h / 2 - size);
      g.lineTo(w / 2 + size, h / 2 + size);
      g.moveTo(w / 2 + size, h / 2 - size);
      g.lineTo(w / 2 - size, h / 2 + size);
      g.stroke();
      g.fillStyle = ink;
      g.globalAlpha = 0.6;
      for (let i = 0; i < SCOPE; i++) {
        const [l, r] = [samples[i], samples[SCOPE + i]];
        g.fillRect(w / 2 + ((r - l) / Math.SQRT2) * size, h / 2 - ((l + r) / Math.SQRT2) * size, ratio, ratio);
      }
      g.globalAlpha = 1;
      if (text) {
        const c = correlation(samples);
        reading.textContent = Number.isNaN(c) ? '—' : `${t('analyzer.correlation')} ${c >= 0 ? '+' : ''}${c.toFixed(2)}`;
      }
    }
  }

  let drawn = -1;
  tag(canvas, 'title', 'analyzer.reset');
  const refresh = () => {
    // Al cambiar de vista, lo de antes no vale.
    const { view } = settings();
    if (view !== drawn) {
      shown.fill(-Infinity);
      read = -Infinity;
      meter = new LiveLoudness(rate);
      until = 0;
      drawn = view;
      if (view === 3) tag(canvas, 'title', 'analyzer.reset');
      else canvas.removeAttribute('title');
    }
    frame ||= nextFrame(draw);
  };
  reading.textContent = '—';
  // Se pinta en cuanto tiene tamaño, y otra vez si cambia, aunque todavía no haya llegado nada.
  new ResizeObserver(() => { frame ||= nextFrame(draw); }).observe(canvas);
  return { el, refresh, show };
}
