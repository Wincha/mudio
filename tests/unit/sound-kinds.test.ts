import { expect, test } from 'vitest';
import { SOUND_KINDS, soundsOf } from '../../src/core/sound-kinds.ts';
import { synthPresets } from '../../src/core/synth-presets.ts';
import { playsSample, SYNTHS, type SynthId } from '../../src/core/synth.ts';

const names = (kind: (typeof SOUND_KINDS)[number]) => soundsOf(kind).flatMap((g) => g.presets.map((p) => p.name));

test('cada preset de fábrica está una vez, y ninguna clase se queda vacía', () => {
  const all = SOUND_KINDS.flatMap(names);
  expect(new Set(all).size).toBe(all.length);
  // Los que tocan el sample de su canal no suenan a nada por sí solos.
  const every = (Object.keys(SYNTHS) as SynthId[]).filter((id) => !playsSample(id)).flatMap((id) => synthPresets(id).flatMap((g) => g.presets.map((p) => p.name)));
  expect(new Set(all)).toEqual(new Set(every));
  for (const kind of SOUND_KINDS) expect(names(kind).length, kind).toBeGreaterThan(2);
});

test('se buscan por lo que son, sea cual sea su instrumento', () => {
  expect(names('basses')).toEqual(expect.arrayContaining(['trio.sub', 'fm.slap', 'trio.makinaBass1']));
  expect(names('kicks').some((n) => n.startsWith('kick.'))).toBe(true);
  expect(names('guitars').some((n) => n.startsWith('guitar.')) && names('guitars').some((n) => n.startsWith('wave.'))).toBe(true);
  // Los numerados son muchos: van aparte, después de los que tienen nombre.
  expect(soundsOf('basses').findIndex((g) => g.of)).toBe(soundsOf('basses').length - 2);
});

test('cada clase dice con qué notas se prueba', () => {
  for (const kind of SOUND_KINDS) {
    for (const { notes, seconds } of soundsOf(kind)) {
      expect(notes.length).toBeGreaterThan(0);
      expect(seconds).toBeGreaterThan(0.1);
    }
  }
});
