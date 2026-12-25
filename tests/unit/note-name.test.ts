import { expect, it } from 'vitest';
import { exactNote, hertzOf, noteName, pitchOf } from '../../src/core/note-name.ts';
import { KICK_PRESETS } from '../../src/core/kick-presets.ts';

it('dice la nota de una frecuencia y lo que se aparta', () => {
  expect([noteName(60), noteName(61), noteName(0)]).toEqual(['C5', 'C#5', 'C0']);
  expect(exactNote(pitchOf(440))).toBe('A5');
  expect(exactNote(pitchOf(41))).toBe('E2 −9');
  expect(exactNote(pitchOf(hertzOf(24)))).toBe('C2');
});

it('los 808 que hacen de bajo están afinados a Do: C5 suena a Do', () => {
  for (const id of ['k808Long', 'k808Trap'] as const) expect(exactNote(pitchOf(KICK_PRESETS.machines[id].freq)), id).toMatch(/^C\d$/);
});
