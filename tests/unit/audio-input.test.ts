import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioInput } from '../../src/core/audio-input.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Un equipo con un micro que se puede quitar. */
function rig() {
  const state = { there: true, asked: [] as string[], closed: 0, failed: 0, leave: () => {} };
  const input = new AudioInput({
    async openInput(device, lost) {
      state.asked.push(device);
      if (!state.there) throw new Error('no está');
      state.leave = () => {
        state.there = false;
        lost();
      };
      return { latency: 0.02, close: () => { state.closed++; } };
    },
  }, () => { state.failed++; });
  return { state, input };
}
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

it('una entrada que se va se vuelve a abrir al volver, tarde lo que tarde', async () => {
  const { state, input } = rig();
  input.set('cascos');
  await seconds(0);
  expect(input.latency).toBe(0.02);
  state.leave();
  await seconds(20);
  expect(state.asked.length).toBeGreaterThan(5);
  expect(input.latency).toBe(0);
  state.there = true;
  await seconds(3);
  expect(input.latency).toBe(0.02);
  const { length } = state.asked;
  await seconds(20);
  expect(state.asked).toHaveLength(length);
  // Ni cada intento es un aviso, ni se queda abierta la de antes.
  expect(state).toMatchObject({ failed: 0, closed: 1 });
});

it('si ya no la escucha nadie, deja de buscarla', async () => {
  const { state, input } = rig();
  input.set('cascos');
  await seconds(0);
  state.leave();
  await seconds(3);
  input.set(undefined);
  const { length } = state.asked;
  state.there = true;
  await seconds(20);
  expect(state.asked).toHaveLength(length);
});

it('la que no se puede abrir de primeras lo dice, y no insiste', async () => {
  const { state, input } = rig();
  state.there = false;
  input.set('cascos');
  await seconds(20);
  expect(state).toMatchObject({ failed: 1, asked: ['cascos'] });
});
