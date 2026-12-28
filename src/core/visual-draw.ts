import type { ProjectInfo } from './project-state.ts';
import { LOOK_DRAWERS, LOOKS } from './dancer-looks.ts';
import { blendPoses, MOVES, placeOf, poseAt, skeleton } from './dancer.ts';
import { lyricsAt, type LyricLine } from './lyrics.ts';
import { fadeOf, FITS, LOOKS as FILTERS, MOTIONS, motionOf, placeMedia, type MediaMoment } from './media.ts';
import { drawRetouched, type ColorStep } from './retouch.ts';
import type { MelodyNote } from './singing.ts';
import { VISUALS, type Playing, type VisualId } from './visual.ts';

/** Un lienzo 2D, en la página o fuera de ella (para exportar). */
export type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Lo que necesita un plugin para pintar un fotograma. */
export interface Frame {
  width: number;
  height: number;
  /** Segundos desde que empezó a pintarse: para lo que se mueve solo. */
  time: number;
  /** La escena puesta, de cuál venía y cuánto lleva; y las acciones que están pasando. */
  scene: number;
  from: number;
  blend: number;
  playing: readonly Playing[];
  /** La onda de lo que suena, de -1 a 1, y su espectro en bandas, de 0 a 1. */
  wave: Float32Array;
  bands: readonly number[];
  /** La información del proyecto: título, autor, género… */
  info: ProjectInfo;
  /** La letra, y el paso de la canción que suena. */
  lyrics: readonly LyricLine[];
  songStep: number;
  /** La foto o el vídeo que toca, si toca alguno y ya está abierto. */
  media?: { source: CanvasImageSource; width: number; height: number; moment: MediaMoment };
  /** Lo que se está cantando, si se puntúa: solo en el visor. */
  singing?: Singing;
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
  } else if (scene === 'mirror') {
    // Las bandas desde el centro, a los cuatro lados.
    const n = f.bands.length;
    const gap = w / 2 / n;
    for (let i = 0; i < n; i++) {
      const tall = Math.min(1, f.bands[i] * gain) * h * 0.45;
      g.fillStyle = color(hue + i / n / 4, 55 + i);
      for (const x of [w / 2 + i * gap, w / 2 - (i + 1) * gap]) g.fillRect(x + gap * 0.1, h / 2 - tall, gap * 0.8, tall * 2);
    }
  } else if (scene === 'stars') {
    // Cada estrella sale del centro a su ritmo; con más volumen, más grandes.
    const level = Math.min(1, f.bands.reduce((a, b) => a + b, 0) / Math.max(1, f.bands.length) * gain * 2);
    for (let i = 0; i < STARS; i++) {
      const angle = hash(i) * Math.PI * 2;
      const z = fract(hash(i + 0.5) + f.time * (0.12 + hash(i + 0.25) * 0.2));
      const r = z * z * Math.hypot(w, h) / 2;
      const size = (1 + z * 3) * (1 + level * 2) * h / 600;
      g.fillStyle = color(hue + hash(i + 0.75) * 0.15, 70, Math.min(1, z * 2));
      g.fillRect(w / 2 + Math.cos(angle) * r - size / 2, h / 2 + Math.sin(angle) * r - size / 2, size, size);
    }
  } else if (scene === 'tunnel') {
    // Anillos que se acercan, cada uno con una banda.
    const n = 14;
    const far = Math.hypot(w, h) / 2;
    for (let k = 0; k < n; k++) {
      const depth = (k + fract(f.time * 0.6)) / n;
      const band = f.bands[Math.floor((1 - depth) * (f.bands.length - 1))] ?? 0;
      g.strokeStyle = color(hue + depth * 0.3, 60, depth);
      g.lineWidth = Math.max(1, depth * h / 60 * (1 + band * gain * 2));
      g.beginPath();
      g.arc(w / 2, h / 2, depth * depth * far, 0, Math.PI * 2);
      g.stroke();
    }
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

const STARS = 220;
const fract = (x: number) => x - Math.floor(x);
/** Un número de 0 a 1 que siempre es el mismo para cada estrella. */
const hash = (i: number) => fract(Math.sin(i * 127.1 + 311.7) * 43758.5453);

const TEXT = VISUALS.text.actions.map((a) => a.id);
const FIELDS = new Set(['title', 'author', 'genre', 'comments', 'url']);

/** Un rótulo que se ve: su texto (la primera línea del campo) y lo opaco que está. */
export interface Caption {
  text: string;
  alpha: number;
}

/** Qué rótulos se ven, en el orden de sus notas, y cómo se mueven. Sin ninguno, nada se mueve. */
export function captionsOf(playing: readonly Playing[], info: ProjectInfo): { lines: Caption[]; motion: { id: string; progress: number; velocity: number }[] } {
  const lines = playing
    .filter((p) => FIELDS.has(TEXT[p.action]))
    .sort((a, b) => a.action - b.action)
    .flatMap((p) => {
      const text = (info[TEXT[p.action] as keyof ProjectInfo] ?? '').split('\n')[0].trim();
      // Entra y sale fundido, en un octavo de lo que dura.
      const alpha = Math.min(1, p.progress * 8, (1 - p.progress) * 8) * Math.min(1, p.velocity * 1.3);
      return text ? [{ text, alpha }] : [];
    });
  if (!lines.length) return { lines, motion: [] };
  const motion = playing.filter((p) => TEXT[p.action] !== undefined && !FIELDS.has(TEXT[p.action]))
    .map((p) => ({ id: TEXT[p.action], progress: p.progress, velocity: p.velocity }));
  return { lines, motion };
}

/** Ida y vuelta de 0 a 1. */
const zigzag = (x: number) => 1 - Math.abs(fract(x / 2) * 2 - 1);

/** Los rótulos: los campos del proyecto, quietos o moviéndose. */
function drawText(g: Canvas2D, f: Frame): void {
  const { width: w, height: h, params } = f;
  if (!f.over) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
  }
  const { lines, motion } = captionsOf(f.playing, f.info);
  if (!lines.length) return;
  const moving = (id: string) => motion.find((m) => m.id === id);
  const [scroll, bounce, zoom, ripple] = ['scroll', 'bounce', 'zoom', 'ripple'].map(moving);
  const size = h * (0.05 + params.size * 0.16);
  const gap = size * 1.35;
  const block = gap * lines.length;
  g.save();
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.lineJoin = 'round';
  let cx = w / 2;
  let cy = h * (0.12 + params.place * 0.76);
  if (bounce) {
    // Rebota por toda la imagen, sin salirse.
    cx = w * (0.25 + 0.5 * zigzag(f.time * 0.31));
    cy = block / 2 + (h - block) * zigzag(f.time * 0.23);
  }
  if (zoom) {
    const scale = 0.4 + zoom.progress * 1.2;
    g.translate(cx, cy);
    g.scale(scale, scale);
    g.translate(-cx, -cy);
  }
  lines.forEach((line, i) => {
    const px = Math.round(size * (i === 0 ? 1 : 0.62));
    g.font = `${i === 0 ? 700 : 400} ${px}px sans-serif`;
    const width = g.measureText(line.text).width;
    // Quieto, lo que no cabe se encoge; desplazándose, cruza entero.
    const fit = scroll ? 1 : Math.min(1, (w * 0.92) / Math.max(1, width));
    const x = scroll ? w + width / 2 - (w + width) * scroll.progress : cx;
    const y = cy + (i - (lines.length - 1) / 2) * gap;
    g.globalAlpha = line.alpha;
    g.fillStyle = color(params.hue + i * 0.08, 65);
    g.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    g.lineWidth = Math.max(2, px / 10);
    g.save();
    g.translate(x, y);
    g.scale(fit, fit);
    if (!ripple) {
      g.strokeText(line.text, 0, 0);
      g.fillText(line.text, 0, 0);
    } else {
      // Letra a letra, cada una a su altura de la onda.
      let at = -width / 2;
      g.textAlign = 'left';
      [...line.text].forEach((ch, k) => {
        const dy = Math.sin(f.time * 6 + k * 0.6) * px * 0.3 * ripple.velocity;
        g.strokeText(ch, at, dy);
        g.fillText(ch, at, dy);
        at += g.measureText(ch).width;
      });
      g.textAlign = 'center';
    }
    g.restore();
  });
  g.restore();
}

const DANCER = VISUALS.dancer.actions.map((a) => a.id);

/** El bailarín, con los pasos que suenan juntos y entrando y saliendo suave de cada uno. */
function drawDancer(g: Canvas2D, f: Frame): void {
  const { width: w, height: h, params } = f;
  if (!f.over) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
  }
  const moves = f.playing.filter((p) => DANCER[p.action] in MOVES);
  const pose = moves.length
    ? blendPoses(moves.map((p) => {
      const done = p.progress * p.length;
      // Medio paso para entrar y otro para salir: sin saltos de una postura a otra.
      return { pose: poseAt(DANCER[p.action], done / 4), weight: Math.min(1, done * 2, (p.length - done) * 2) * Math.min(1, p.velocity * 1.3) };
    }))
    : poseAt('', 0);
  // Quieto, respira.
  if (!moves.length) pose.y += 0.004 * Math.sin(f.time * 2.2) + 0.006;
  // Al cambiar de sitio va andando: un pie y luego el otro.
  if (f.blend < 1 && f.from !== f.scene) {
    const walk = Math.sin(f.blend * Math.PI * 4) * 0.045;
    pose.leftLift += Math.max(0, walk);
    pose.rightLift += Math.max(0, -walk);
  }
  const tall = h * (0.4 + params.size * 0.5);
  const body = skeleton(pose, tall);
  const u = tall / 8;
  const x0 = w / 2 + (placeOf(f) + (params.offset - 0.5) * 0.6) * w;
  const ground = h * 0.94;
  g.save();
  g.translate(x0, ground);
  // La sombra, más pequeña cuanto más alto salta.
  const lift = Math.max(0, -pose.y * 4);
  g.fillStyle = color(params.hue, 35, 0.45);
  g.beginPath();
  g.ellipse(body.hip.x, 0, u * 1.6 * (1 - lift * 0.5), u * 0.3, 0, 0, Math.PI * 2);
  g.fill();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  LOOK_DRAWERS[LOOKS[Math.round(params.look ?? 0)] ?? 'mannequin']({ g, body, pose, u, hue: params.hue, time: f.time });
  g.restore();
}

/** La melodía que hay que cantar, la estela de lo cantado, la cuenta y por dónde va, en pasos de la vuelta. */
export interface Singing {
  notes: readonly MelodyNote[];
  trail: readonly { step: number; note: number }[];
  percent?: number;
  step: number;
}

/** Pasos que se ven de la melodía, antes y después de ahora. */
const [BEFORE, AFTER] = [8, 24];

/** La melodía pasando, lo cantado encima y la puntuación. Al otro lado de la letra. */
function drawSinging(g: Canvas2D, { width: w, height: h, params }: Frame, { notes, trail, percent, step }: Singing): void {
  const top = params.place < 0.5 ? h * 0.6 : h * 0.12;
  const tall = h * 0.28;
  const pitches = notes.map((n) => n.note);
  const [low, high] = [Math.min(...pitches) - 3, Math.max(...pitches) + 3];
  const x = (at: number) => ((at - step + BEFORE) / (BEFORE + AFTER)) * w;
  const y = (note: number) => top + tall * (1 - (note - low) / (high - low));
  const thick = Math.max(4, Math.min(h * 0.03, (tall / (high - low)) * 1.2));
  g.save();
  for (const n of notes) {
    if (n.end < step - BEFORE || n.start > step + AFTER) continue;
    const now = n.start <= step && step < n.end;
    g.fillStyle = `rgba(255, 255, 255, ${now ? 0.75 : 0.35})`;
    g.beginPath();
    g.roundRect(x(n.start), y(n.note) - thick / 2, Math.max(2, x(n.end) - x(n.start) - 2), thick, thick / 2);
    g.fill();
  }
  g.fillStyle = color(params.hue, 60);
  for (const p of trail) {
    if (p.step < step - BEFORE) continue;
    g.beginPath();
    g.arc(x(p.step), y(p.note), thick * 0.4, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = 'rgba(255, 255, 255, 0.5)';
  g.fillRect(x(step), top, Math.max(1, w / 600), tall);
  if (percent !== undefined) {
    g.font = `700 ${Math.round(h * 0.09)}px sans-serif`;
    g.textAlign = 'right';
    g.textBaseline = 'top';
    g.fillStyle = color(params.hue, 60);
    g.fillText(String(percent), w - h * 0.04, h * 0.03);
  }
  g.restore();
}

/** Desde cuántos pasos antes se ve la línea que viene, y los tiempos que se cuentan con puntos. */
const [READY, COUNT] = [16, 3];

/** El karaoke: la línea que se canta, iluminándose, y debajo la siguiente. Tras un silencio, la que viene con su cuenta atrás. */
function drawKaraoke(g: Canvas2D, f: Frame): void {
  const { width: w, height: h, params } = f;
  if (!f.over) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
  }
  if (f.playing.some((p) => VISUALS.karaoke.actions[p.action]?.id === 'hide')) return;
  if (f.singing?.notes.length) drawSinging(g, f, f.singing);
  const { now, sung, next, wait } = lyricsAt(f.lyrics, f.songStep);
  const main = now ?? (wait <= READY ? next : undefined);
  if (!main) return;
  const size = h * (0.05 + params.size * 0.1);
  const y = h * (0.12 + params.place * 0.76);
  g.save();
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.lineJoin = 'round';
  const line = (text: string, cy: number, px: number, alpha: number, done: number) => {
    g.font = `700 ${Math.round(px)}px sans-serif`;
    // Lo que no cabe se encoge.
    const fit = Math.min(1, (w * 0.92) / Math.max(1, g.measureText(text).width));
    g.font = `700 ${Math.max(1, Math.floor(px * fit))}px sans-serif`;
    const width = g.measureText(text).width;
    const x = (w - width) / 2;
    g.globalAlpha = alpha;
    g.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    g.lineWidth = Math.max(2, px / 8);
    g.strokeText(text, x, cy);
    g.fillStyle = '#fff';
    g.fillText(text, x, cy);
    if (done <= 0) return;
    // Lo cantado, letra a letra y sin saltos: hasta la última entera, más su parte de la que va.
    const letters = done * text.length;
    const whole = Math.floor(letters);
    const [from, to] = [g.measureText(text.slice(0, whole)).width, g.measureText(text.slice(0, whole + 1)).width];
    g.save();
    g.beginPath();
    g.rect(x - px, cy - px, px + from + (to - from) * (letters - whole), px * 2);
    g.clip();
    g.fillStyle = color(params.hue, 60);
    g.fillText(text, x, cy);
    g.restore();
  };
  line(main.text, y, size, 1, now ? sung : 0);
  if (now && next && wait <= READY * 2) line(next.text, y + size * 1.25, size * 0.6, 0.6, 0);
  const dots = Math.ceil(wait / 4);
  if (!now && dots <= COUNT) {
    g.fillStyle = color(params.hue, 60);
    for (let i = 0; i < dots; i++) {
      g.beginPath();
      g.arc(w / 2 + (i - (dots - 1) / 2) * size * 0.6, y - size, size * 0.14, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();
}

/** Lo más que duran los fundidos, en segundos. */
const LONGEST_FADE = 3;
const TINTS: Record<(typeof FILTERS)[number], ColorStep[]> = { normal: [], mono: [['grayscale', 1]], sepia: [['sepia', 1]], negative: [['invert', 1]] };

/** Una foto o un vídeo, en su sitio, con su movimiento, sus fundidos y sus retoques. */
function drawMedia(g: Canvas2D, { width: w, height: h, params, over, media }: Frame): void {
  if (!over) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
  }
  if (!media) return;
  const { moment } = media;
  const alpha = fadeOf(moment, params.fade * LONGEST_FADE) * params.opacity;
  if (alpha <= 0) return;
  const box = placeMedia(media.width, media.height, w, h, FITS[params.fit]);
  const motion = motionOf(MOTIONS[params.motion], moment.done / (moment.done + moment.left));
  const scale = motion.scale * params.scale * 2;
  const [width, height] = [box.width * scale, box.height * scale];
  const x = w / 2 - width / 2 + motion.x * box.width + (params.offset - 0.5) * w;
  const y = h / 2 - height / 2 + motion.y * box.height + (params.place - 0.5) * h;
  // Cada retoque obliga a otra pasada: solo los que cambian algo.
  const steps: ColorStep[] = [['brightness', params.brightness * 2], ['contrast', params.contrast * 2], ['saturate', params.saturation * 2]];
  g.save();
  g.globalAlpha = alpha;
  drawRetouched(g, media, x, y, width, height, { color: [...TINTS[FILTERS[params.filter]], ...steps.filter(([, amount]) => amount !== 1)], blur: params.blur * h / 20 });
  g.restore();
}

export const DRAWERS: Record<VisualId, (g: Canvas2D, f: Frame) => void> = { scope: drawScope, text: drawText, dancer: drawDancer, karaoke: drawKaraoke, media: drawMedia };
