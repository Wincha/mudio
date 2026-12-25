import { expect, test } from '@playwright/test';
import type { Retouch } from '../../src/core/retouch.ts';

test('sin «filter» en el lienzo, como en Safari, los retoques de una foto salen iguales', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'No lo tiene: no hay con qué comparar');
  await page.goto('/bench.html');
  const looks: Record<string, Retouch> = {
    gris: { color: [['grayscale', 1]], blur: 0 },
    sepia: { color: [['sepia', 1]], blur: 0 },
    negativo: { color: [['invert', 1]], blur: 0 },
    'claro, con contraste y color': { color: [['brightness', 1.4], ['contrast', 0.7], ['saturate', 1.8]], blur: 0 },
    'poco desenfoque': { color: [], blur: 1 },
    'medio desenfoque': { color: [], blur: 4 },
    'mucho desenfoque, en gris': { color: [['grayscale', 1]], blur: 18 },
  };
  const off = await page.evaluate(async (looks) => {
    // Una rampa de colores con un hueco transparente y una barra blanca.
    const picture = new OffscreenCanvas(320, 180);
    const p = picture.getContext('2d')!;
    for (let x = 0; x < 320; x += 2) {
      p.fillStyle = `hsl(${x * 1.5}, 70%, ${20 + x / 6}%)`;
      p.fillRect(x, 0, 2, 180);
    }
    p.clearRect(60, 40, 70, 60);
    p.fillStyle = '#fff';
    p.fillRect(200, 0, 24, 180);
    const source = await createImageBitmap(picture);
    const paint = (retouch: Retouch) => {
      const g = new OffscreenCanvas(480, 270).getContext('2d', { willReadFrequently: true })!;
      g.fillStyle = '#246';
      g.fillRect(0, 0, 480, 270);
      window.studio.drawRetouched(g, { source, width: 320, height: 180 }, 30, 20, 400, 225, retouch);
      return g.getImageData(0, 0, 480, 270).data;
    };
    const native = Object.entries(looks).map(([name, look]) => [name, paint(look)] as const);
    Reflect.deleteProperty(OffscreenCanvasRenderingContext2D.prototype, 'filter');
    return native.map(([name, want]) => {
      const got = paint(looks[name]);
      let [sum, most] = [0, 0];
      for (let i = 0; i < want.length; i++) {
        const d = Math.abs(want[i] - got[i]);
        sum += d;
        most = Math.max(most, d);
      }
      return { name, mean: sum / want.length, most };
    });
  }, looks);
  for (const { name, mean, most } of off) {
    expect.soft(mean, name).toBeLessThan(name.startsWith('mucho') ? 2 : 1);
    // Aquí se retoca antes de estirar: donde un color llega al tope, el borde sale algo distinto.
    expect.soft(most, name).toBeLessThan(['gris', 'negativo'].includes(name) ? 4 : 24);
  }
});
