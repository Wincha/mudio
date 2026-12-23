import { describe, expect, it } from 'vitest';
import { describeChange, type ChangeName } from '../../src/core/change-names.ts';
import { History } from '../../src/core/history.ts';
import { defaultProject, type ProjectState } from '../../src/core/project-state.ts';

const name = (kind: ChangeName['kind']): ChangeName => ({ kind });

describe('History', () => {
  it('deshace y rehace, y no anota dos veces lo mismo', () => {
    const h = new History('a');
    h.push('b', 1);
    h.push('b', 1);
    h.push('c', 2);
    expect(h.undo()).toEqual({ state: 'b', pattern: 2 });
    expect(h.undo()).toEqual({ state: 'a', pattern: 1 });
    expect(h.undo()).toBeUndefined();
    expect(h.redo()).toMatchObject({ state: 'b', pattern: 1 });
    // Lo nuevo olvida lo deshecho.
    h.push('d', 3);
    expect(h.canRedo).toBe(false);
    expect(h.steps.map((s) => s.name.kind)).toEqual(['start', 'change', 'change']);
  });

  it('cada paso lleva su nombre y su hora, y se puede saltar a cualquiera', () => {
    let now = 1000;
    const h = new History('a', () => now);
    now = 2000;
    h.push('b', 1, name('tempo'));
    now = 3000;
    h.push('c', 2, name('swing'));
    h.push('d', 3, name('notes'));
    expect(h.steps).toEqual([
      { name: name('start'), time: 1000 }, { name: name('tempo'), time: 2000 },
      { name: name('swing'), time: 3000 }, { name: name('notes'), time: 3000 },
    ]);
    expect(h.position).toBe(3);
    // Hacia atrás, el patrón es el del cambio más cercano de los deshechos, como al deshacer de uno en uno.
    expect(h.goTo(1)).toEqual({ state: 'b', pattern: 2 });
    expect(h.position).toBe(1);
    expect(h.canRedo).toBe(true);
    expect(h.goTo(1)).toBeUndefined();
    expect(h.goTo(9)).toBeUndefined();
    // Hacia delante, el del último rehecho.
    expect(h.goTo(3)).toEqual({ state: 'd', pattern: 3 });
    expect(h.goTo(0)).toEqual({ state: 'a', pattern: 1 });
  });
});

describe('describeChange', () => {
  const change = (edit: (p: ProjectState) => void) => {
    const before = defaultProject();
    const after = structuredClone(before);
    edit(after);
    return describeChange(before, after);
  };

  it('dice qué ha cambiado y dónde', () => {
    expect(change((p) => { p.bpm = 140; })).toEqual({ kind: 'tempo' });
    expect(change((p) => { p.volume = 0.5; })).toEqual({ kind: 'volume' });
    expect(change((p) => { p.swing = 0.3; })).toEqual({ kind: 'swing' });
    expect(change((p) => { p.pitch = -200; })).toEqual({ kind: 'pitch' });
    expect(change((p) => { p.channels[1].volume = 0.2; })).toEqual({ kind: 'channel', channel: 'Clap' });
    expect(change((p) => { p.channels.push({ ...p.channels[0], id: 9, name: 'Bajo' }); })).toEqual({ kind: 'added', channel: 'Bajo' });
    expect(change((p) => { p.channels.splice(2, 1); })).toEqual({ kind: 'removed', channel: 'Hat' });
    expect(change((p) => { p.channels.reverse(); })).toEqual({ kind: 'order' });
    expect(change((p) => { p.patterns[0].notes['2'] = [[0, 0, 60, 1, 0]] as never; }))
      .toEqual({ kind: 'notes', channel: 'Clap', pattern: { id: 1, name: '' } });
    expect(change((p) => { p.patterns[0].name = 'Intro'; })).toEqual({ kind: 'pattern', pattern: { id: 1, name: 'Intro' } });
    expect(change((p) => { p.patterns[0].lanes = { 'v:1': [] } as never; })).toEqual({ kind: 'automation', pattern: { id: 1, name: '' } });
    expect(change((p) => { p.patterns.push({ id: 2, name: '', notes: {} }); p.lastPattern = 2; }))
      .toEqual({ kind: 'patternAdded', pattern: { id: 2, name: '' } });
    expect(change((p) => { p.patterns = []; })).toEqual({ kind: 'patternRemoved', pattern: { id: 1, name: '' } });
    expect(change((p) => { p.clips.push({ pattern: 1, track: 0, start: 0 }); })).toEqual({ kind: 'playlist' });
    expect(change((p) => { p.mutedTracks.push(3); })).toEqual({ kind: 'playlist' });
    expect(change((p) => { p.tracks.push({ track: 2, name: 'Bajos' }); })).toEqual({ kind: 'playlist' });
    expect(change((p) => { p.info.genre = 'House'; })).toEqual({ kind: 'info' });
    expect(change((p) => { p.lanes = { 'v:1': [] } as never; })).toEqual({ kind: 'automation' });
    expect(change((p) => { p.mixer.push({ track: 4, name: 'Voces' } as never); })).toEqual({ kind: 'mixer', track: { id: 4, name: 'Voces' } });
    expect(change((p) => { p.links.push({} as never); })).toEqual({ kind: 'links' });
    expect(change(() => {})).toEqual({ kind: 'change' });
  });
});

describe('un paso que se va rehaciendo', () => {
  it('se pone al día, y si queda como antes desaparece', () => {
    const h = new History('a');
    h.push('b', 1);
    h.push('c', 1);
    h.amend('d', 2, name('notes'));
    expect([h.state, h.before, h.steps.length]).toEqual(['d', 'b', 3]);
    h.amend('b', 2);
    expect([h.state, h.steps.length, h.canUndo]).toEqual(['b', 2, true]);
    // Sin paso que rehacer, o con algo deshecho delante, es uno nuevo.
    h.undo();
    h.amend('x', 1);
    expect([h.state, h.steps.length, h.canRedo]).toEqual(['x', 2, false]);
  });
});

it('un proyecto enorme guarda menos pasos, pero nunca menos de veinte', () => {
  const h = new History('0');
  const big = 'x'.repeat(5e6);
  for (let i = 1; i <= 40; i++) h.push(`${i}${big}`, 1);
  expect(h.steps.length).toBe(21);
  expect(h.state.startsWith('40x')).toBe(true);
  const small = new History('0');
  for (let i = 1; i <= 300; i++) small.push(String(i), 1);
  expect(small.steps.length).toBe(201);
});
