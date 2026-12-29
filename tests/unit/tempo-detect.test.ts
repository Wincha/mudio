import { expect, test } from 'vitest';
import { random } from '../../src/core/melody.ts';
import { detectTempo, leadIn, loopTempo, tapTempo } from '../../src/core/tempo-detect.ts';

const RATE = 22050;
/** Un ritmo: bombo en cada tiempo, caja en el dos y el cuatro y charles a corcheas, con un bajo sostenido debajo. */
function beat(bpm: number, seconds: number, { late = 0, bass = 0.2, offset = 0 } = {}): Float32Array {
  const x = new Float32Array(Math.round(seconds * RATE));
  const next = random(7);
  for (let i = 0; i < x.length; i++) x[i] = bass * Math.sin((2 * Math.PI * 55 * i) / RATE);
  const hit = (at: number, level: number, decay: number, noise: boolean) => {
    const from = Math.round((at + offset + (next() - 0.5) * late) * RATE);
    for (let i = Math.max(0, from); i < Math.min(x.length, from + decay * 5 * RATE); i++) {
      const t = (i - from) / RATE;
      x[i] += level * Math.exp(-t / decay) * (noise ? next() * 2 - 1 : Math.sin(2 * Math.PI * 60 * t));
    }
  };
  for (let b = 0; (b * 60) / bpm < seconds; b++) {
    hit((b * 60) / bpm, 0.8, 0.08, false);
    if (b % 2) hit((b * 60) / bpm, 0.4, 0.05, true);
    for (const half of [0, 0.5]) hit(((b + half) * 60) / bpm, 0.15, 0.015, true);
  }
  return x;
}

test('el tempo de un ritmo, sea cual sea, y aunque no empiece en el golpe ni sea exacto', () => {
  for (const bpm of [72, 90, 100, 120, 128, 140, 150, 174]) {
    const found = detectTempo(beat(bpm, 20, { offset: 0.13 }), RATE)!;
    // Por debajo y por encima de lo corriente vale también la mitad o el doble: es el mismo pulso.
    const same = [bpm, bpm * 2, bpm / 2].some((b) => Math.abs(found.bpm - b) < 0.2);
    expect(same, `${bpm}: ${found.bpm}`).toBe(true);
    if (bpm >= 90 && bpm <= 150) expect(Math.abs(found.bpm - bpm), `${bpm}: ${found.bpm}`).toBeLessThan(0.2);
  }
  expect(Math.abs(detectTempo(beat(117.4, 20, { late: 0.02 }), RATE)!.bpm - 117.4)).toBeLessThan(0.4);
});

test('un bucle de dos compases da su tempo justo por lo que dura', () => {
  for (const bpm of [93, 124.5, 132]) expect(detectTempo(beat(bpm, (8 * 60) / bpm), RATE)!.bpm).toBeCloseTo(bpm, 1);
});

test('sin golpes no hay tempo', () => {
  expect(detectTempo(new Float32Array(RATE * 5), RATE)).toBeUndefined();
  expect(detectTempo(new Float32Array(10), RATE)).toBeUndefined();
  const pad = Float32Array.from({ length: RATE * 8 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE));
  const found = detectTempo(pad, RATE);
  expect(found === undefined || found.sure < 0.4).toBe(true);
});

test('marcar el tempo a golpes: la media de los últimos, y una pausa empieza de nuevo', () => {
  expect(tapTempo([])).toBeUndefined();
  expect(tapTempo([3])).toBeUndefined();
  expect(tapTempo([0, 0.5, 1, 1.5])).toBeCloseTo(120);
  expect(tapTempo([0, 0.52, 0.99, 1.5, 2.01])).toBeCloseTo(120, -0.5);
  expect(tapTempo([0, 0.3, 0.6, 10, 10.6, 11.2])).toBeCloseTo(100);
  expect(tapTempo([0, 5])).toBeUndefined();
});

/** Un compás de 16 pasos por pieza: `x`, golpe. Con los charles sin fuerza, manda el dibujo del bombo. */
function loop(bpm: number, bars: number, kick: string, snare: string, hat: string): Float32Array {
  const step = 15 / bpm;
  const x = new Float32Array(Math.round(bars * 16 * step * RATE));
  const next = random(3);
  const lay = (steps: string, level: number, decay: number, noise: boolean) => {
    for (let i = 0; i < bars * 16; i++) {
      if (steps[i % steps.length] !== 'x') continue;
      const from = Math.round(i * step * RATE);
      for (let k = from; k < Math.min(x.length, from + decay * 5 * RATE); k++) {
        const t = (k - from) / RATE;
        x[k] += level * Math.exp(-t / decay) * (noise ? next() * 2 - 1 : Math.sin(2 * Math.PI * 60 * t));
      }
    }
  };
  lay(kick, 0.8, 0.08, false);
  lay(snare, 0.5, 0.05, true);
  lay(hat, 0.1, 0.015, true);
  return x;
}

test('un bucle justo con golpes a contratiempo no se confunde con el tempo de su dibujo', () => {
  for (const [bpm, bars] of [[90, 4], [90, 2], [86, 4], [94, 4], [140, 4], [120, 2]] as const) {
    for (const [kick, snare, hat] of [
      ['x..x..x...x.....', '....x.......x...', 'x.x.x.x.x.x.x.x.'], ['x.....x..x......', '....x.......x...', 'x..x..x..x..x.x.'],
      ['x..x..x..x..x...', '....x.......x...', '................'], ['x.....x...x..x..', '....x.......x..x', 'x.x.x.x.x.x.x.x.'],
    ]) {
      const found = detectTempo(loop(bpm, bars, kick, snare, hat), RATE)!.bpm;
      const same = [bpm, bpm * 2, bpm / 2].some((b) => Math.abs(found - b) < 0.3);
      expect(same, `${bpm} ${bars} ${kick}: ${found}`).toBe(true);
    }
  }
});

test('lo que puede medir un bucle, si dura compases justos', () => {
  expect(loopTempo((16 * 60) / 90)).toBeCloseTo(90);
  expect(loopTempo((8 * 60) / 140)).toBeCloseTo(140);
  expect(loopTempo((4 * 60) / 174)).toBeCloseTo(87);
  expect(loopTempo(0.3)).toBeUndefined();
});

test('una canción entera no se toma por un bucle: su tempo, justo hasta el final', () => {
  for (const [bpm, seconds, offset] of [[92.5, 180, 0.73], [87.3, 200, 0.2], [128, 180, 0]] as const) {
    const found = detectTempo(beat(bpm, seconds, { offset }), RATE)!.bpm;
    // En toda la canción, lo que se separa no llega a oírse.
    expect(Math.abs(seconds * (found / bpm - 1)), `${bpm}: ${found}`).toBeLessThan(0.03);
  }
}, 20_000);

test('el primer golpe, al principio de un compás, sin quitar más de lo que sobra', () => {
  for (const [bpm, offset] of [[92.5, 0.73], [140, 0.05], [120, 1.9]] as const) {
    expect(leadIn(beat(bpm, 20, { offset }), RATE, bpm), String(bpm)).toBeCloseTo(offset, 2);
  }
  // Con una introducción sin batería, se quedan sus compases enteros.
  const x = beat(100, 30, { offset: 0.4, bass: 0.02 });
  const intro = new Float32Array(Math.round(2 * 2.4 * RATE)).map((_, i) => 0.02 * Math.sin(i / 9));
  const both = new Float32Array(intro.length + x.length);
  both.set(intro);
  both.set(x, intro.length);
  expect(leadIn(both, RATE, 100)).toBeCloseTo(0.4, 2);
  expect(leadIn(beat(120, 8), RATE, 120)).toBe(0);
  expect(leadIn(new Float32Array(RATE), RATE, 120)).toBe(0);
});
