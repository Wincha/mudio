import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { isSilent, SEPARATIONS, stemBits, STEMS } from '../../src/core/separate.ts';
import { stepNote } from '../../src/core/notes.ts';
import { Song, type Clip, type Player } from '../../src/core/song.ts';

test('las pistas van en el orden del motor, y cada opción deja lo que no separa en lo demás', () => {
  const rust = readFileSync('crates/dsp/src/fx/separate.rs', 'utf8').match(/pub enum Stem \{([^}]*)\}/)![1];
  expect(rust.match(/\w+/g)!.map((s) => s.toLowerCase())).toEqual([...STEMS]);
  expect(stemBits(SEPARATIONS.all)).toBe(0b1111);
  expect(stemBits(SEPARATIONS.voice)).toBe(0b1001);
  for (const stems of Object.values(SEPARATIONS)) expect(stems).toContain('other');
  expect(isSilent({ sampleRate: 8000, channels: [new Float32Array(9)] })).toBe(true);
  expect(isSilent({ sampleRate: 8000, channels: [new Float32Array(9), new Float32Array(9).fill(-0.1)] })).toBe(false);
});

const player = (): Player => ({
  notes: [], length: 16, clipSeconds: 2, onNotesChange() {}, showNotes(notes) { this.notes = notes; }, setSequence() {}, setClips() {},
});

test('otros canales pasan a tocar lo mismo que uno: sus notas y sus clips, donde quepan', () => {
  const s = new Song();
  // Un paso, 0,1 s: cada clip, 20 pasos.
  s.bpm = 150;
  const [first, voice, drums, busy] = [player(), player(), player(), player()];
  for (const p of [first, voice, drums, busy]) s.addChannel(p);
  expect(s.follow(first, [voice, drums])).toBe(false);

  s.current.notes.set(first, [stepNote(4)]);
  const put = (audio: Player, track: number, start: number, more: Partial<Clip> = {}) => s.clips.push({ audio, track, start, ...more } as Clip);
  put(first, 0, 0, { skip: 0.5 });
  put(first, 0, 40, { muted: true });
  put(first, 1, 40, { take: 1 });
  put(busy, 2, 50);
  const other = s.addArrangement();
  put(first, 3, 8);
  expect(s.follow(first, [voice, drums])).toBe(true);

  expect(voice.notes).toEqual([stepNote(4)]);
  expect(voice.notes[0]).not.toBe(first.notes[0]);
  const of = (p: Player, clips: Clip[]) => clips.filter((c) => c.audio === p).map(({ audio: _, ...c }) => c);
  // Dos pistas cada uno: la 2 tiene algo encima, así que empiezan en la 3.
  expect(of(voice, s.arrangements[0].clips)).toEqual([{ track: 3, start: 0, skip: 0.5 }, { track: 3, start: 40, muted: true }, { track: 4, start: 40, take: 2 }]);
  expect(of(drums, s.arrangements[0].clips).map((c) => [c.track, c.start])).toEqual([[5, 0], [5, 40], [6, 40]]);
  expect(of(voice, other.clips)).toEqual([{ track: 4, start: 8 }]);
  expect(of(drums, other.clips)).toEqual([{ track: 5, start: 8 }]);
});
