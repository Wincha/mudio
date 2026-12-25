import { SCOPE, spectrum } from '../core/analyzer.ts';
import { paramsOf, readParams, valueAt, positionOf, type Effect, type ParamId } from '../core/effects.ts';
import { BAND_TYPES, BANDS, bandOf, GAIN, response, usesGain, usesQ, Q_MAX, Q_MIN, type Band } from '../core/parametric.ts';
import { t, tag } from '../i18n/index.ts';
import { div } from './dom.ts';
import type { Control } from './drag-value.ts';
import { nextFrame } from './frames.ts';
import { isMod } from './keys.ts';
import { onMenu } from './long-press.ts';
import { openMenu } from './popup.ts';

const [LOWEST, HIGHEST] = [20, 20000];
/** Lo que se ve por encima y por debajo de cero, y el suelo del espectro de detrás, en dB. */
const SHOWN = GAIN + 3;
const FLOOR = -90;

export interface ParametricHost {
  effect: Effect;
  rate: number;
  change(params: Partial<Record<ParamId, number>>): void;
  /** Los mandos de cada parámetro, los mismos de cualquier efecto: se ven los de la banda elegida. */
  control(id: ParamId): Control;
  hint(text: string): void;
}

/**
 * La ventana del ecualizador paramétrico: la curva que hacen las bandas, con lo que suena detrás. Cada banda es un punto que
 * se arrastra (con la rueda, su anchura; con doble clic, a cero; con el botón derecho, su tipo). Debajo, los mandos de la elegida.
 */
export function parametricView({ effect, rate, change, control, hint }: ParametricHost): Control & { show(samples: Float32Array): void } {
  const canvas = document.createElement('canvas');
  canvas.className = 'parametric-view';
  canvas.setAttribute('aria-hidden', 'true');
  const plot = div('parametric-plot', canvas);
  const knobs = div('parametric-knobs');
  const el = div('parametric', plot, knobs);
  const db = new Float32Array(SCOPE / 2);
  const shown = new Float32Array(SCOPE / 2).fill(-Infinity);
  let chosen = 1;
  let frame = 0;

  const bands = () => {
    const params = readParams(effect.id, effect.params);
    return BANDS.map((n) => bandOf(params, n));
  };
  const top = Math.min(HIGHEST, rate / 2);
  const xOf = (hz: number) => Math.log(hz / LOWEST) / Math.log(top / LOWEST);
  const hzOf = (x: number) => LOWEST * (top / LOWEST) ** Math.min(1, Math.max(0, x));
  const yOf = (gain: number) => 0.5 - gain / (2 * SHOWN);
  /** Los que no tienen ganancia se quedan en la línea. */
  const levelOf = (b: Band) => (usesGain(b.type) ? b.gain : 0);
  /** Un valor que el mando puede tener. */
  const snap = (id: ParamId, value: number) => {
    const p = paramsOf(effect.id).find((x) => x.id === id)!;
    return valueAt(p, positionOf(p, Math.min(p.max, Math.max(p.min, value))));
  };
  const put = (n: number, to: Partial<Band>) => change(Object.fromEntries(Object.entries(to).map(([key, value]) => {
    const id = `${key}${n}` as ParamId;
    return [id, key === 'type' ? BAND_TYPES.indexOf(value as Band['type']) : snap(id, value as number)];
  })));

  // --- puntos ---
  const points = BANDS.map((n) => {
    const point = document.createElement('button');
    point.type = 'button';
    point.className = 'parametric-point';
    point.textContent = String(n);
    let from: { x: number; y: number; hz: number; gain: number } | undefined;
    point.onpointerdown = (e) => {
      choose(n);
      if (e.button !== 0) return;
      point.setPointerCapture(e.pointerId);
      const b = bands()[n - 1];
      from = { x: e.clientX, y: e.clientY, hz: b.freq, gain: b.gain };
    };
    point.onpointermove = (e) => {
      if (!from) return;
      const { width, height } = plot.getBoundingClientRect();
      const slow = isMod(e) ? 0.2 : 1;
      const b = bands()[n - 1];
      put(n, {
        freq: hzOf(xOf(from.hz) + (e.clientX - from.x) * slow / width),
        ...(usesGain(b.type) && { gain: from.gain - (e.clientY - from.y) * slow / height * 2 * SHOWN }),
      });
      say(n);
    };
    point.onlostpointercapture = () => { from = undefined; };
    point.ondblclick = () => put(n, { gain: 0 });
    point.onpointerenter = () => say(n);
    point.addEventListener('wheel', (e) => {
      e.preventDefault();
      choose(n);
      const { q, type } = bands()[n - 1];
      if (usesQ(type)) put(n, { q: Math.min(Q_MAX, Math.max(Q_MIN, q * 2 ** (-Math.sign(e.deltaY) / 4))) });
      say(n);
    }, { passive: false });
    point.onkeydown = (e) => {
      const [x, y] = [{ ArrowLeft: -1, ArrowRight: 1 }[e.key] ?? 0, { ArrowUp: 1, ArrowDown: -1 }[e.key] ?? 0];
      if ((!x && !y) || isMod(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const b = bands()[n - 1];
      put(n, x ? { freq: b.freq * 2 ** (x / 12) } : { gain: b.gain + y * 0.5 });
      say(n);
    };
    point.onfocus = () => choose(n);
    onMenu(point, (x, y) => {
      choose(n);
      const { type } = bands()[n - 1];
      openMenu(x, y, t('parametric.band', { n }), [[BAND_TYPES.map((b) => ({ label: t(`choice.${b}`), checked: b === type, run: () => put(n, { type: b }) }))]], true);
    });
    plot.append(point);
    return point;
  });
  const text = (n: number) => {
    const { type, freq, gain, q } = bands()[n - 1];
    return [t('parametric.band', { n }), t(`choice.${type}`), ...(type === 'off' ? [] : [
      freq < 1000 ? `${Math.round(freq)} Hz` : `${(freq / 1000).toFixed(2)} kHz`,
      ...(usesGain(type) ? [`${gain > 0 ? '+' : ''}${gain.toFixed(1)} dB`] : []), ...(usesQ(type) ? [`Q ${q.toFixed(2)}`] : [])])].join(' · ');
  };
  const say = (n: number) => hint(`${text(n)}. ${t('parametric.tip')}`);

  // --- mandos ---
  const sets = BANDS.map((n) => (['type', 'freq', 'gain', 'q'] as const).map((key) => ({ key, control: control(`${key}${n}`) })));
  /** Es de todas las bandas: se ve siempre. */
  const whole = control('place');
  const title = div('parametric-title');
  function choose(n: number): void {
    if (n === chosen && knobs.childElementCount > 0) return;
    chosen = n;
    knobs.replaceChildren(title, ...sets[n - 1].map((s) => s.control.el), whole.el);
    refresh();
  }

  function refresh(): void {
    const all = bands();
    points.forEach((point, i) => {
      const b = all[i];
      point.style.left = `${xOf(b.freq) * 100}%`;
      point.style.top = `${yOf(levelOf(b)) * 100}%`;
      point.classList.toggle('off', b.type === 'off');
      point.classList.toggle('chosen', i + 1 === chosen);
      point.setAttribute('aria-label', text(i + 1));
    });
    const now = all[chosen - 1];
    tag(title, 'text', 'parametric.band', { n: chosen });
    for (const { key, control } of sets[chosen - 1]) {
      control.refresh();
      // Sigue en su sitio, para que los demás no se muevan.
      control.el.classList.toggle('unused', (key === 'gain' && !usesGain(now.type)) || (key === 'q' && !usesQ(now.type)) || (key === 'freq' && now.type === 'off'));
    }
    frame ||= nextFrame(draw);
  }

  // --- dibujo ---
  function draw(): void {
    frame = 0;
    const ratio = devicePixelRatio || 1;
    const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
    if (w === 0 || h === 0) return;
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    const g = canvas.getContext('2d')!;
    const style = getComputedStyle(canvas);
    g.clearRect(0, 0, w, h);
    g.fillStyle = style.getPropertyValue('--line');
    for (const hz of [100, 1000, 10000]) if (hz < top) g.fillRect(Math.round(xOf(hz) * w), 0, ratio, h);
    for (const gain of [-12, 0, 12]) g.fillRect(0, Math.round(yOf(gain) * h), w, ratio);

    // Lo que suena, ya ecualizado.
    const perBin = rate / SCOPE;
    g.fillStyle = style.getPropertyValue('--dim');
    g.globalAlpha = 0.3;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += ratio) {
      const [from, to] = [hzOf(x / w) / perBin, hzOf((x + ratio) / w) / perBin];
      let level = -Infinity;
      if (to - from < 1) {
        const i = Math.min(shown.length - 2, Math.floor(from));
        level = shown[i] === -Infinity ? shown[i + 1] : shown[i] + (Math.max(FLOOR, shown[i + 1]) - shown[i]) * (from - i);
      } else for (let i = Math.ceil(from); i <= Math.min(shown.length - 1, Math.floor(to)); i++) level = Math.max(level, shown[i]);
      g.lineTo(x, Math.min(1, Math.max(0, level / FLOOR)) * h);
    }
    g.lineTo(w, h);
    g.fill();
    g.globalAlpha = 1;

    const steps = Math.max(2, Math.round(w / ratio / 2));
    const line = response(bands(), Float64Array.from({ length: steps + 1 }, (_, i) => hzOf(i / steps)), rate);
    g.beginPath();
    line.forEach((v, i) => g.lineTo((i / steps) * w, yOf(v) * h));
    g.strokeStyle = g.fillStyle = effect.on ? style.color : style.getPropertyValue('--dim');
    g.lineWidth = 2 * ratio;
    g.stroke();
    g.lineTo(w, yOf(0) * h);
    g.lineTo(0, yOf(0) * h);
    g.globalAlpha = 0.18;
    g.fill();
    g.globalAlpha = 1;
  }
  function show(samples: Float32Array): void {
    spectrum(samples, db);
    let moved = false;
    for (let i = 0; i < db.length; i++) {
      const next = Math.max(FLOOR, db[i] >= shown[i] ? db[i] : shown[i] * 0.8 + db[i] * 0.2);
      // En silencio no hay nada que volver a pintar.
      if (Math.abs(next - shown[i]) > 0.05) moved = true;
      shown[i] = next;
    }
    if (moved) frame ||= nextFrame(draw);
  }

  new ResizeObserver(() => { frame ||= nextFrame(draw); }).observe(canvas);
  choose(1);
  return { el, refresh, show };
}
