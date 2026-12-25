import { MAX_CURVE_POINTS } from '../core/curve.ts';
import type { Pattern, Song } from '../core/song.ts';
import type { LfoPoint } from '../core/wave.ts';
import { t, tag } from '../i18n/index.ts';
import type { Knobs } from '../core/knobs.ts';
import { bpmOf, fractionOfBpm, tempoView } from '../core/tempo.ts';
import { mainTarget } from '../core/automation.ts';
import { knobText } from './knob-text.ts';
import { typeValue } from './knob-menu.ts';
import { createCurveEditor } from './lfo-editor.ts';
import { patternName } from './names.ts';
import { findWindow, openWindow } from './window.ts';

export interface CurveWindowHost {
  song: Song;
  knobs: Knobs;
  hint(text: string): void;
  /** El menú de lo que dura el patrón. */
  length(pattern: Pattern, x: number, y: number): void;
}

const shown = new Set<() => void>();
/** Ha cambiado la canción: las curvas abiertas se vuelven a pintar. */
export const refreshCurves = () => { for (const show of shown) show(); };

/** Abre el dibujo de un clip de automatización, o lo trae delante. */
export function openCurve(pattern: Pattern, { song, knobs, hint, length }: CurveWindowHost): void {
  const { id } = pattern;
  const window = `curve-${id}`;
  const opened = findWindow(window);
  if (opened) return opened.raise();
  // Al deshacer, el patrón es otro objeto: se busca cada vez.
  const now = () => song.patterns.find((p) => p.id === id && p.curve);
  let leave = () => {};
  openWindow({
    id: window, keep: () => (now() ? window : undefined), title: () => patternName(now() ?? pattern),
    tabs: [{
      id: window, label: () => t('curve'), icon: '',
      createGui() {
        const el = document.createElement('div');
        el.className = 'curve';
        const steps = () => song.patternLength(now() ?? pattern);
        const read = () => now()?.curve?.points.slice();
        const write = (points: LfoPoint[]) => {
          const p = now();
          if (p) song.setCurve(p, points);
        };
        const { target } = pattern.curve!;
        const told = (y: number) => knobText(knobs, target, y);
        /** El último punto tocado: su valor se puede escribir. */
        let picked = 0;
        const value = document.createElement('button');
        value.type = 'button';
        value.className = 'key curve-value';
        tag(value, 'title', 'curve.value');
        const point = () => read()?.[Math.min(picked, read()!.length - 1)];
        const showValue = () => { value.textContent = told(point()?.[1] ?? 0); };
        value.onclick = () => {
          const steps = knobs.scaleOf(target)?.steps ?? 100;
          const { left, bottom } = value.getBoundingClientRect();
          const put = (y: number) => write(read()!.map((p, i) => (i === picked ? [p[0], y, p[2]] : p)));
          typeValue({
            label: 'curve.value', min: 0, max: steps, reset: 0, hint, format: (v) => told(v / steps), change: (v) => put(v / steps),
            get: () => Math.round((point()?.[1] ?? 0) * steps),
          }, (v) => put(v / steps), left, bottom);
        };
        const editor = createCurveEditor({
          read, write,
          label: () => patternName(now() ?? pattern), tip: 'curve.tip', max: MAX_CURVE_POINTS,
          // De tiempo en tiempo.
          columns: () => Math.max(1, Math.round(steps() / 4)),
          tell(x, y) {
            const at = x * steps();
            return `${Math.floor(at / 16) + 1}:${Math.floor((at % 16) / 4) + 1} · ${told(y)}`;
          },
          scale: told,
          ...(target === mainTarget('tempo') && { view: (points: readonly LfoPoint[]) => tempoView(points.map((p) => bpmOf(p[1]))).map(fractionOfBpm) as [number, number] }),
          picked(index) {
            picked = index;
            showValue();
          },
        }, hint);
        const long = document.createElement('button');
        long.type = 'button';
        long.className = 'key';
        tag(long, 'text', 'pattern.length');
        long.onclick = () => {
          const p = now();
          const { left, bottom } = long.getBoundingClientRect();
          if (p) length(p, left, bottom);
        };
        const row = document.createElement('div');
        row.className = 'curve-row';
        row.append(editor.figures, value, long);
        el.append(row, editor.el);
        const show = () => {
          if (now()) {
            picked = Math.min(picked, now()!.curve!.points.length - 1);
            showValue();
            return editor.refresh();
          }
          // Se ha quitado: esperar evita cerrar en medio de quien recorre las ventanas.
          queueMicrotask(() => { if (!now()) findWindow(window)?.close(); });
        };
        show();
        shown.add(show);
        leave = () => { shown.delete(show); };
        return el;
      },
      destroyGui: () => leave(),
    }],
  });
}
