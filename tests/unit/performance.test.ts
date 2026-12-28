import { expect, test } from 'vitest';
import { inLanes, lanes, readPerformance } from '../../src/core/performance.ts';

test('cuántos cálculos van a la vez sale de los núcleos y de lo que se haya elegido', () => {
  expect([1, 2, 4, 8, 32].map((n) => lanes('auto', n))).toEqual([1, 1, 2, 4, 4]);
  expect([1, 2, 4, 8, 32].map((n) => lanes('all', n))).toEqual([1, 1, 3, 7, 8]);
  expect(lanes('one', 32)).toBe(1);
});

test('lo que va a la vez llega en su orden, nunca más de los que caben, y un fallo para lo demás', async () => {
  let [now, most] = [0, 0];
  const work = async (n: number) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 12 - n));
    now--;
    return n * 2;
  };
  expect(await inLanes(3, [1, 2, 3, 4, 5, 6, 7], work)).toEqual([2, 4, 6, 8, 10, 12, 14]);
  expect(most).toBe(3);
  const begun: number[] = [];
  await expect(inLanes(2, [0, 1, 2, 3, 4, 5], async (n) => {
    begun.push(n);
    await Promise.resolve();
    if (n === 1) throw new Error('no');
  })).rejects.toThrow('no');
  expect(begun.length).toBeLessThan(5);
});

test('lo que no se conoce es lo de fábrica', () => {
  expect(readPerformance({ cores: 'one', smooth: 'low' })).toEqual({ cores: 'one', smooth: 'low' });
  expect(readPerformance({ cores: 9 })).toEqual({ cores: 'auto', smooth: 'auto' });
  expect(readPerformance(undefined)).toEqual({ cores: 'auto', smooth: 'auto' });
});
