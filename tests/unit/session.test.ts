import { describe, expect, test } from 'vitest';
import { chordsIn } from '../../src/core/chords.ts';
import { guessRole, guessStyle, playSession, ROLES, SESSION_DEFAULTS, SESSION_STYLES, soundOf, STYLE_IDS, styleChords, type Role, type SessionOptions } from '../../src/core/session.ts';
import { synthPreset, type SynthPresetName } from '../../src/core/synth-presets.ts';

const o = (change: Partial<SessionOptions> = {}): SessionOptions => ({ ...SESSION_DEFAULTS, human: 0, swing: 0, ...change });
const play = (change: Partial<SessionOptions> = {}, roles: readonly Role[] = ROLES, steps = 64) => {
  const options = o(change);
  return playSession(options, roles, styleChords(options, steps), steps);
};

describe('los estilos', () => {
  test('cada línea dura un compás y solo lleva lo que se entiende', () => {
    for (const id of STYLE_IDS) {
      for (const role of ROLES) {
        const allowed = role === 'bass' ? /^[ROFLrofl.-]{16}$/ : role === 'chords' ? /^[CcDdUu0-7.-]{16}$/ : /^[Xxo~2-9.]{16}$/;
        for (const line of SESSION_STYLES[id].lines[role]) expect(line, `${id} ${role}`).toMatch(allowed);
      }
    }
  });

  test('sus sonidos existen', () => {
    for (const id of STYLE_IDS) for (const role of ROLES) {
      const name = soundOf(role, id);
      if (!name.startsWith('kit:')) expect(name.startsWith(`${synthPreset(name as SynthPresetName).id}.`), name).toBe(true);
    }
  });

  test('todos dan algo, dentro del patrón y sin dos notas iguales a la vez', () => {
    for (const style of STYLE_IDS) for (const complexity of [0, 0.5, 1]) for (const seed of [1, 2, 3]) for (const steps of [12, 16, 48, 64]) {
      const parts = play({ style, complexity, seed, human: 1, swing: 1 }, ROLES, steps);
      for (const role of ['kick', 'bass', 'chords'] as const) expect(parts[role]!.length, `${style} ${role}`).toBeGreaterThan(0);
      for (const notes of Object.values(parts)) {
        const wrong = notes.filter((n) => n.start < 0 || n.start >= steps || n.start + n.length > steps + 1e-9
          || n.velocity <= 0 || n.velocity > 1 || n.note < 24 || n.note > 96);
        expect(wrong, style).toEqual([]);
        expect(new Set(notes.map((n) => `${n.start}/${n.note}`)).size).toBe(notes.length);
      }
    }
  });
});

test('con la misma semilla sale lo mismo, y quitar a un músico no cambia lo que tocan los demás', () => {
  const all = play({ seed: 7, complexity: 0.6 });
  expect(play({ seed: 7, complexity: 0.6 })).toEqual(all);
  expect(play({ seed: 8, complexity: 0.6 })).not.toEqual(all);
  const some = play({ seed: 7, complexity: 0.6 }, ROLES.filter((r) => r !== 'bass' && r !== 'perc'));
  expect(some.bass).toBeUndefined();
  expect(some.kick).toEqual(all.kick);
  expect(some.chords).toEqual(all.chords);
});

test('a más complejidad, más notas; al mínimo, solo lo que hace falta', () => {
  const count = (complexity: number) => Object.values(play({ complexity, fills: false })).flat().length;
  expect(count(0)).toBeLessThan(count(0.5));
  expect(count(0.5)).toBeLessThan(count(1));
  expect(play({ complexity: 0 }, ['kick'], 16).kick!.map((n) => n.start)).toEqual([0, 4, 8, 12]);
});

test('si falta uno, lo suyo lo toca otro: la caja por la palma y el charles por el abierto', () => {
  const steps = (role: Role, roles: Role[]) => play({ complexity: 0 }, roles, 16)[role]!.map((n) => n.start);
  expect(steps('clap', ['snare', 'clap'])).toEqual([4, 12]);
  expect(steps('snare', ['snare', 'clap'])).toEqual([]);
  expect(steps('snare', ['snare'])).toEqual([4, 12]);
  expect(steps('hat', ['hat'])).toEqual(expect.arrayContaining([2, 6, 10, 14]));
});

test('el redoble cierra el último compás: sube la caja y callan los platos', () => {
  const without = play({ style: 'rock', fills: false });
  const filled = play({ style: 'rock' });
  const end = (notes: { start: number }[]) => notes.filter((n) => n.start >= 60).length;
  expect(end(filled.snare!)).toBeGreaterThan(1);
  expect(end(filled.hat!)).toBe(0);
  expect(end(without.hat!)).toBeGreaterThan(0);
  // Lo de antes no cambia.
  const before = (notes: { start: number }[]) => notes.filter((n) => n.start < 56);
  expect(before(filled.hat!)).toEqual(before(without.hat!));
  // Con un compás no hay nada que cerrar.
  expect(play({ style: 'rock' }, ROLES, 16)).toEqual(play({ style: 'rock', fills: false }, ROLES, 16));
});

test('el bajo y los acordes siguen a los de la canción, y donde no hay, callan', () => {
  const spans = chordsIn([{ step: 0, kind: 'chord', name: 'Am' }, { step: 16, kind: 'chord', name: 'F' }], 0, 32);
  for (const style of STYLE_IDS) {
    const { bass, chords } = playSession(o({ style, complexity: 0 }), ['bass', 'chords'], spans, 32);
    const first = (from: number) => bass!.find((n) => n.start >= from)!.note % 12;
    expect([first(0), first(16)], style).toEqual([9, 5]);
    const names = (from: number) => chords!.filter((n) => n.start >= from && n.start < from + 16).map((n) => n.note % 12);
    // Las quintas del rock llevan además el Do del Fa, que también es suyo.
    expect(names(0).every((n) => [9, 0, 4].includes(n)), style).toBe(true);
    expect(names(16).every((n) => [5, 9, 0].includes(n)), style).toBe(true);
    expect([...bass!, ...chords!].filter((n) => n.start < 16).every((n) => n.start + n.length <= 16), style).toBe(true);
  }
  const late = chordsIn([{ step: 16, kind: 'chord', name: 'C' }], 0, 32);
  expect(playSession(o(), ['bass'], late, 32).bass!.every((n) => n.start >= 16)).toBe(true);
});

test('un acorde que entra a mitad de una nota tenida la vuelve a tocar', () => {
  const spans = chordsIn([{ step: 0, kind: 'chord', name: 'C' }, { step: 3, kind: 'chord', name: 'G' }], 0, 16);
  const { bass } = playSession(o({ style: 'ballad', complexity: 0 }), ['bass'], spans, 16);
  expect(bass!.slice(0, 2).map((n) => [n.start, n.length, n.note % 12])).toEqual([[0, 3, 0], [3, expect.any(Number), 7]]);
});

test('la guitarra rasguea: hacia abajo desde la más grave, y hacia arriba, solo las agudas y más flojo', () => {
  const spans = chordsIn([{ step: 0, kind: 'chord', name: 'G' }, { step: 16, kind: 'chord', name: 'Am7' }], 0, 32);
  const { chords } = playSession(o({ style: 'folk', complexity: 0, seed: 2 }), ['chords'], spans, 32);
  const strum = (from: number) => chords!.filter((n) => n.start >= from && n.start < from + 1).sort((a, b) => a.start - b.start);
  // El Sol de una guitarra: seis cuerdas, una detrás de otra.
  const down = strum(0);
  expect(down.map((n) => n.note)).toEqual([43, 50, 55, 59, 62, 67]);
  expect(down[5].start).toBeGreaterThan(0.2);
  expect(down[5].start).toBeLessThan(0.6);
  // Acaban todas a la vez.
  expect(new Set(down.map((n) => (n.start + n.length).toFixed(3))).size).toBe(1);
  const up = chords!.find((n) => n.start % 1 === 0 && n.start > 0 && n.start < 16 && n.note === 67)!;
  const rising = strum(up.start);
  expect(rising.map((n) => n.note)).toEqual([67, 62, 59, 55]);
  expect(rising[0].velocity).toBeLessThan(down[0].velocity);
  // Con séptima, la lleva en medio.
  expect(strum(16).map((n) => n.note)).toEqual([45, 52, 55, 60, 64]);
});

test('sin acordes en la canción, la progresión en su tónica, a uno por compás', () => {
  expect(styleChords(o({ progression: 'pop', root: 7 }), 64).map((c) => [c.name, c.start, c.end])).toEqual([['G', 0, 16], ['D', 16, 32], ['Em', 32, 48], ['C', 48, 64]]);
  expect(styleChords(o(), 128)).toHaveLength(8);
  // En 3/4, los compases son de doce pasos.
  expect(styleChords(o(), 24).map((c) => c.end)).toEqual([12, 24]);
});

test('«humano» solo toca la fuerza, y el swing, los pasos impares', () => {
  const plain = play({ style: 'techno', complexity: 1 }).hat!;
  const human = play({ style: 'techno', complexity: 1, human: 1 }).hat!;
  expect(human.map((n) => n.start)).toEqual(plain.map((n) => n.start));
  expect(human.map((n) => n.velocity)).not.toEqual(plain.map((n) => n.velocity));
  const swung = play({ style: 'techno', complexity: 1, swing: 1 }).hat!;
  plain.forEach((n, i) => expect(swung[i].start - n.start).toBeCloseTo(n.start % 2 === 1 ? 1 / 3 : 0));
});

test('por el nombre del canal o por su instrumento se sabe qué toca', () => {
  const names = { Kick: 'kick', 'Bombo 2': 'kick', Snare: 'snare', Caja: 'snare', Clap: 'clap', Hat: 'hat', 'Open Hat': 'open', 'Charles abierto': 'open', Shaker: 'perc', 'Reese Bass': 'bass', Bajo: 'bass', Pad: 'chords', Acordes: 'chords', Lead: undefined };
  for (const [name, role] of Object.entries(names)) expect(guessRole(name), name).toBe(role);
  expect([guessRole('Pum', 'kick'), guessRole('Una', 'guitar'), guessRole('3 Osc', 'trio')]).toEqual(['kick', 'chords', undefined]);
});

test('se propone el estilo del género de la canción o, si no dice ninguno, el del tempo más cercano', () => {
  expect(guessStyle(74)).toBe('ballad');
  expect(guessStyle(125)).toBe('house');
  expect(guessStyle(125, 'Lo-Fi hip hop')).toBe('lofi');
  expect(guessStyle(173, 'Bachata')).toBe('dnb');
});
