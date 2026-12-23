import { describe, expect, it } from 'vitest';
import { CHAINS, chainEffects, type ChainId } from '../../src/core/chains.ts';
import { paramsOf, SLOTS, type EffectId } from '../../src/core/effects.ts';

describe('cadenas de efectos', () => {
  const all: [string, readonly (readonly [string, object, number?])[]][] = Object.values(CHAINS).flatMap((group) => Object.entries(group));

  it('cada efecto lleva los ajustes que tiene, dentro de sus topes', () => {
    for (const [name, steps] of all) {
      expect(steps.length, name).toBeLessThanOrEqual(SLOTS);
      const effects = chainEffects(name as ChainId);
      steps.forEach(([id, params], i) => {
        const known = new Set<string>(paramsOf(id as EffectId).map((p) => p.id));
        for (const [param, value] of Object.entries(params as Record<string, number>)) {
          expect(known.has(param), `${name}: ${id}.${param}`).toBe(true);
          expect((effects[i].params as Record<string, number>)[param], `${name}: ${id}.${param}`).toBeCloseTo(value, 6);
        }
      });
    }
  });

  it('las de masterizar acaban en el limitador y el medidor', () => {
    for (const id of Object.keys(CHAINS.master)) expect(chainEffects(id as ChainId).slice(-2).map((e) => e.id), id).toEqual(['limiter', 'analyzer']);
  });
});
