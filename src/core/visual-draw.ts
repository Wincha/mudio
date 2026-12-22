import { VISUALS, type Playing, type VisualId } from './visual.ts';

/** Un lienzo 2D, en la página o fuera de ella (para exportar). */
export type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Lo que necesita un plugin para pintar un fotograma. */
export interface Frame {
  width: number;
  height: number;
  /** Segundos desde que empezó a pintarse: para lo que se mueve solo. */
  time: number;
  /** La escena puesta y las acciones que están pasando. */
  scene: number;
  playing: readonly Playing[];
  /** La onda de lo que suena, de -1 a 1, y su espectro en bandas, de 0 a 1. */
  wave: Float32Array;
  bands: readonly number[];
  /** Título, autor y género del proyecto. */
  info: { title?: string; author?: string; genre?: string };
  params: Record<string, number>;
  /** Encima de otro: sin fondo propio. */
  over: boolean;
}

const color = (hue: number, light = 60, alpha = 1) => `hsla(${Math.round(hue * 360)}, 85%, ${light}%, ${alpha})`;

/** El visualizador: onda, barras o círculo del audio, con destellos, títulos, fundidos y sacudidas. */
function drawScope(g: Canvas2D, f: Frame): void {
  const { width: w, height: h, params } = f;
  const ids = VISUALS.scope.actions.map((a) => a.id);
  const now = (id: string) => f.playing.filter((p) => ids[p.action] === id);
  const gain = 0.2 + params.gain * 1.6;
  g.save();
  if (!f.over) {
    // Lo de antes se va borrando: la estela.
    g.fillStyle = `rgba(0, 0, 0, ${1 - params.trail * 0.9})`;
    g.fillRect(0, 0, w, h);
  }
  for (const p of now('shake')) {
    const amount = p.velocity * (1 - p.progress) * Math.min(w, h) * 0.04;
    g.translate((Math.random() - 0.5) * amount, (Math.random() - 0.5) * amount);
  }
  const hue = params.hue + f.time * 0.02;
  g.strokeStyle = color(hue);
  g.fillStyle = color(hue);
  g.lineWidth = Math.max(2, h / 180);
  g.lineJoin = 'round';
  const scene = ids[f.scene];
  if (scene === 'bars') {
    const n = f.bands.length;
    const gap = w / n;
    for (let i = 0; i < n; i++) {
      const tall = Math.min(1, f.bands[i] * gain) * h * 0.9;
      g.fillStyle = color(hue + i / n / 3);
      g.fillRect(i * gap + gap * 0.1, h - tall, gap * 0.8, tall);
    }
  } else if (scene === 'ring') {
    const [cx, cy, r] = [w / 2, h / 2, Math.min(w, h) * 0.22];
    g.beginPath();
    const n = f.bands.length;
    for (let i = 0; i <= n * 2; i++) {
      // Media vuelta con las bandas y la otra media al revés, para que cierre sin salto.
      const band = f.bands[i < n ? i : Math.max(0, 2 * n - 1 - i)] ?? 0;
      const angle = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
      const radius = r * (1 + Math.min(1.5, band * gain));
      g.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    }
    g.closePath();
    g.stroke();
  } else {
    g.beginPath();
    const n = f.wave.length;
    for (let i = 0; i < n; i++) g.lineTo((i / (n - 1)) * w, h / 2 - f.wave[i] * gain * h * 0.45);
    g.stroke();
  }
  g.restore();
  for (const p of now('flash')) {
    g.fillStyle = `rgba(255, 255, 255, ${p.velocity * (1 - p.progress) * 0.9})`;
    g.fillRect(0, 0, w, h);
  }
  for (const p of now('title')) {
    const alpha = Math.min(1, p.progress * 6, (1 - p.progress) * 6) * Math.min(1, p.velocity * 1.3);
    const lines = [f.info.title, f.info.author].filter((x): x is string => !!x);
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    lines.forEach((text, i) => {
      g.font = `${i === 0 ? 700 : 400} ${Math.round(h / (i === 0 ? 9 : 16))}px sans-serif`;
      g.fillText(text, w / 2, h / 2 + (i - (lines.length - 1) / 2) * h / 7);
    });
    g.restore();
  }
  for (const p of now('fade')) {
    g.fillStyle = `rgba(0, 0, 0, ${p.velocity * p.progress})`;
    g.fillRect(0, 0, w, h);
  }
}

export const DRAWERS: Record<VisualId, (g: Canvas2D, f: Frame) => void> = { scope: drawScope };
