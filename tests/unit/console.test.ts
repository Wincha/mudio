import { expect, test } from 'vitest';
import { bands, clockText, LoadMeter, readTime } from '../../src/core/console.ts';

test('el reloj: minutos, segundos y centésimas, lo que ha pasado o lo que queda', () => {
  expect(clockText(0)).toEqual({ time: '0:00', hundredths: '00' });
  expect(clockText(61.239)).toEqual({ time: '1:01', hundredths: '23' });
  expect(clockText(600.999)).toEqual({ time: '10:00', hundredths: '99' });
  // Lo que queda va con un menos, y nunca por debajo de cero.
  expect(clockText(1.5, true)).toEqual({ time: '−0:01', hundredths: '50' });
  expect(clockText(-0.2, true)).toEqual({ time: '−0:00', hundredths: '00' });
});

test('el espectro: bandas repartidas como se oye, de 0 a 1', () => {
  // 48 kHz y 2048 puntos: cada punto, 23,4 Hz. Todo en silencio salvo un pico en 1 kHz.
  const db = new Float32Array(1024).fill(-120);
  db[Math.round(1000 / (48000 / 2048))] = -10;
  const out = bands(db, 48000, 16);
  expect(out).toHaveLength(16);
  const loud = out.findIndex((x) => x > 0.9);
  // Las bandas van de 30 Hz a 16 kHz con escala logarítmica: 1 kHz cae un poco por encima de la mitad.
  expect(loud).toBeGreaterThan(7);
  expect(loud).toBeLessThan(10);
  expect(out.filter((x) => x > 0)).toHaveLength(1);
  // Las bandas graves, más estrechas que un punto, no se quedan vacías: toman el punto que les toca.
  const low = new Float32Array(1024).fill(-120);
  low[1] = -10;
  expect(bands(low, 48000, 16)[0]).toBeGreaterThan(0.9);
});

test('la carga del audio: tiempo ocupado sobre el que hay, aunque el reloj vaya de milisegundo en milisegundo', () => {
  // 128 muestras a 48 kHz son 2,67 ms. Cada bloque tarda 0,7 ms de verdad, medido con un reloj que solo da milisegundos enteros.
  const meter = new LoadMeter(48000, 128, 0.5);
  const reports: number[] = [];
  let time = 0.37;
  for (let block = 0; block < 400; block++) {
    const start = Math.floor(time);
    time += 0.7;
    const load = meter.block(Math.floor(time) - start);
    if (load !== undefined) reports.push(load);
    time += 128 / 48 - 0.7;
  }
  // Medio segundo son 188 bloques.
  expect(reports).toHaveLength(2);
  for (const load of reports) expect(Math.abs(load - 0.2625)).toBeLessThan(0.02);
});

test('una hora se lee como se escriba', () => {
  for (const [text, seconds] of [['12,4', 12.4], ['12.4', 12.4], ['0:12,40', 12.4], ['1:02.5', 62.5], ['90', 90], [' 1:00:01 ', 3601], ['2:3', 123]] as const) {
    expect(readTime(text), text).toBeCloseTo(seconds, 6);
  }
  for (const bad of ['', 'doce', '1:', ':3', '1:75', '-4', '1:2:3:4', '3s4']) expect(readTime(bad), bad).toBeUndefined();
});
