/**
 * Los retoques de una foto o un vídeo. Los hace el `filter` del lienzo, con la gráfica; Safari no lo tiene, y ahí van píxel a píxel
 * con las mismas cuentas (Filter Effects, del W3C).
 */

/** Uno de los de CSS, y cuánto. */
export type ColorStep = readonly [name: 'grayscale' | 'sepia' | 'invert' | 'brightness' | 'contrast' | 'saturate', amount: number];
export interface Retouch {
  /** Por orden. */
  color: readonly ColorStep[];
  /** En píxeles de lo que se pinta. */
  blur: number;
}
type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Por cada color, cuánto pone cada uno de los tres y cuánto se suma, de 0 a 255. */
type Matrix = readonly number[];
/** Cada color por su cuenta. */
const each = (by: number, plus: number): Matrix => [by, 0, 0, plus, 0, by, 0, plus, 0, 0, by, plus];
/** Del gris que dan esos pesos, con 0, al color de siempre, con 1. */
const from = ([r, g, b]: readonly number[], s: number): Matrix => [r, g, b].flatMap((_, row) => (
  [...[r, g, b].map((weight, i) => weight * (1 - s) + (i === row ? s : 0)), 0]));

function matrixOf([name, amount]: ColorStep): Matrix {
  switch (name) {
    case 'brightness': return each(amount, 0);
    case 'contrast': return each(amount, 127.5 * (1 - amount));
    case 'invert': return each(1 - 2 * amount, 255 * amount);
    case 'saturate': return from([0.213, 0.715, 0.072], amount);
    case 'grayscale': return from([0.2126, 0.7152, 0.0722], 1 - amount);
    case 'sepia': return [0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0].map((v, i) => v * amount + (i % 5 === 0 ? 1 - amount : 0));
  }
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
export function recolor(pixels: Uint8ClampedArray, steps: readonly ColorStep[]): void {
  const matrices = steps.map(matrixOf);
  for (let i = 0; i < pixels.length; i += 4) {
    let [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    for (const m of matrices) {
      const red = clamp(m[0] * r + m[1] * g + m[2] * b + m[3]);
      const green = clamp(m[4] * r + m[5] * g + m[6] * b + m[7]);
      b = clamp(m[8] * r + m[9] * g + m[10] * b + m[11]);
      [r, g] = [red, green];
    }
    [pixels[i], pixels[i + 1], pixels[i + 2]] = [r, g, b];
  }
}

/** Lo que coge la campana a cada lado. */
const reach = (sigma: number) => Math.ceil(sigma * 3);
/** Desenfoque gaussiano, primero a lo ancho y después a lo alto. */
export function soften(pixels: Uint8ClampedArray, width: number, height: number, sigma: number): void {
  const side = reach(sigma);
  const bell = Float32Array.from({ length: 2 * side + 1 }, (_, i) => Math.exp(-((i - side) ** 2) / (2 * sigma ** 2)));
  const all = bell.reduce((a, b) => a + b, 0);
  // Con el color ya multiplicado por lo opaco: si no, lo transparente, que es negro, ensucia los bordes.
  let now: Float32Array = Float32Array.from(pixels, (v, i) => (i % 4 === 3 ? v : v * pixels[i | 3] / 255));
  for (const [count, step, lines, jump] of [[width, 4, height, width * 4], [height, width * 4, width, 4]]) {
    const next = new Float32Array(now.length);
    for (let line = 0; line < lines; line++) for (let i = 0; i < count; i++) {
      const at = line * jump + i * step;
      for (let k = Math.max(-side, -i); k <= Math.min(side, count - 1 - i); k++) {
        const weight = bell[k + side] / all;
        for (let c = 0; c < 4; c++) next[at + c] += now[at + k * step + c] * weight;
      }
    }
    now = next;
  }
  for (let i = 0; i < pixels.length; i++) pixels[i] = i % 4 === 3 ? now[i] : now[i | 3] > 0 ? now[i] * 255 / now[i | 3] : 0;
}

const cssOf = ({ color, blur }: Retouch) => [...color.map(([name, amount]) => `${name}(${amount})`), ...(blur > 0 ? [`blur(${blur.toFixed(1)}px)`] : [])].join(' ');
/** La campana que se calcula de verdad: para una más ancha, se encoge la imagen. */
const NARROW = 1.2;
/** Lo que ya desenfoca encoger y volver a estirar, en píxeles de los encogidos. */
const RESIZED = 0.5;
/** De una foto, lo último: cada fotograma pediría lo mismo. */
const kept = new WeakMap<object, { key: string; canvas: OffscreenCanvas }>();

interface Picture { source: CanvasImageSource; width: number; height: number }
/** Con «boolean»: si TypeScript lo deduce, da por hecho que siempre está. */
const hasFilter = (g: object): boolean => 'filter' in g;
/** Pinta una imagen retocada en ese sitio. */
export function drawRetouched(g: Canvas2D, { source, ...natural }: Picture, x: number, y: number, width: number, height: number, retouch: Retouch): void {
  const plain = retouch.color.length === 0 && retouch.blur === 0;
  if (plain || hasFilter(g)) {
    if (!plain) g.filter = cssOf(retouch);
    g.drawImage(source, x, y, width, height);
    return;
  }
  // Con más píxeles de los que tiene la imagen, o de los que caben, no se gana nada.
  const detail = Math.min(natural.width, g.canvas.width) / natural.width;
  const blur = Math.round(retouch.blur * natural.width * detail / width * 10) / 10;
  const shrink = Math.max(1, blur / Math.hypot(NARROW, RESIZED));
  const sigma = shrink > 1 ? NARROW : blur;
  const edge = sigma > 0 ? reach(sigma) : 0;
  const [w, h] = [natural.width, natural.height].map((n) => Math.max(1, Math.round(n * detail / shrink)));
  const key = [w, h, blur, ...retouch.color.flat()].join();
  let canvas = kept.get(source)?.key === key ? kept.get(source)!.canvas : undefined;
  if (!canvas) {
    canvas = new OffscreenCanvas(w + 2 * edge, h + 2 * edge);
    const inside = canvas.getContext('2d', { willReadFrequently: true })!;
    inside.imageSmoothingQuality = 'high';
    inside.drawImage(source, edge, edge, w, h);
    const image = inside.getImageData(0, 0, canvas.width, canvas.height);
    recolor(image.data, retouch.color);
    if (sigma > 0) soften(image.data, canvas.width, canvas.height, sigma);
    inside.putImageData(image, 0, 0);
    // Un vídeo es siempre el mismo objeto, con otra imagen.
    if (source instanceof ImageBitmap) kept.set(source, { key, canvas });
  }
  const [px, py] = [width / w, height / h];
  if (shrink > 1) g.imageSmoothingQuality = 'high';
  g.drawImage(canvas, x - edge * px, y - edge * py, canvas.width * px, canvas.height * py);
}
