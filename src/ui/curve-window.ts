import { MAX_CURVE_POINTS } from '../core/curve.ts';
import type { Pattern, Song } from '../core/song.ts';
import { t, tag } from '../i18n/index.ts';
import { createCurveEditor } from './lfo-editor.ts';
import { patternName } from './names.ts';
import { findWindow, openWindow } from './window.ts';

export interface CurveWindowHost {
  song: Song;
  hint(text: string): void;
  /** El menú de lo que dura el patrón. */
  length(pattern: Pattern, x: number, y: number): void;
}

const shown = new Set<() => void>();
/** Ha cambiado la canción: las curvas abiertas se vuelven a pintar. */
export const refreshCurves = () => { for (const show of shown) show(); };

/** Abre el dibujo de un clip de automatización, o lo trae delante. */
export function openCurve(pattern: Pattern, { song, hint, length }: CurveWindowHost): void {
  const { id } = pattern;
  const window = `curve-${id}`;
  const opened = findWindow(window);
  if (opened) return opened.raise();
  // Al deshacer, el patrón es otro objeto: se busca cada vez.
  const now = () => song.patterns.find((p) => p.id === id && p.curve);
  let leave = () => {};
  openWindow({
    id: window, title: () => patternName(now() ?? pattern),
    tabs: [{
      id: window, label: () => t('curve'), icon: '',
      createGui() {
        const el = document.createElement('div');
        el.className = 'curve';
        const steps = () => song.patternLength(now() ?? pattern);
        const editor = createCurveEditor({
          read: () => now()?.curve?.points.slice(),
          write(points) {
            const p = now();
            if (p) song.setCurve(p, points);
          },
          label: () => patternName(now() ?? pattern), tip: 'curve.tip', max: MAX_CURVE_POINTS,
          // De tiempo en tiempo.
          columns: () => Math.max(1, Math.round(steps() / 4)),
          tell(x, y) {
            const at = x * steps();
            return `${Math.floor(at / 16) + 1}:${Math.floor((at % 16) / 4) + 1} · ${Math.round(y * 100)} %`;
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
        row.append(editor.figures, long);
        el.append(row, editor.el);
        const show = () => {
          if (now()) return editor.refresh();
          // Se ha quitado: esperar evita cerrar en medio de quien recorre las ventanas.
          queueMicrotask(() => { if (!now()) findWindow(window)?.close(); });
        };
        shown.add(show);
        leave = () => { shown.delete(show); };
        return el;
      },
      destroyGui: () => leave(),
    }],
  });
}
