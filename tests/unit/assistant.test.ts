import { describe, expect, it } from 'vitest';
import { runTool, type AssistantContext } from '../../src/core/assistant.ts';
import { defaultProject, type ProjectState } from '../../src/core/project-state.ts';
import { TOOLS } from '../../mcp/tools.ts';

const context = (state: ProjectState = defaultProject(), more: Partial<AssistantContext> = {}): AssistantContext => ({
  state, pattern: state.patterns[0].id, mode: 'pattern', playing: false,
  kit: ['Kick', 'Clap', 'Hat', 'Snare'], instrumentName: (id) => ({ trio: '3 Osc', wave: 'Wave Synth', kick: 'Kick Synth' })[id],
  ...more,
});

/** Aplica una herramienta y devuelve el estado que queda. */
const after = (name: string, args: unknown, state = defaultProject()) => {
  const out = runTool(name, args, context(state));
  expect(out.state).toBeDefined();
  return out.state!;
};

describe('herramientas para un asistente de IA', () => {
  it('cada herramienta que se anuncia está hecha, y al revés', () => {
    for (const { name } of TOOLS) expect(() => runTool(name, {}, context()), name).not.toThrow(/unknown tool/i);
    expect(() => runTool('nope', {}, context())).toThrow(/unknown tool/i);
  });

  it('get_project describe el proyecto con canales, patrones y playlist', () => {
    const state = defaultProject();
    state.patterns[0].notes = { 1: [[0, 0, 60, 0, 0.78, 0], [4, 0, 60, 0, 0.78, 0]] };
    state.clips = [{ pattern: 1, track: 0, start: 16 }];
    const { result, state: changed } = runTool('get_project', {}, context(state));
    expect(changed).toBeUndefined();
    expect(result).toMatchObject({
      bpm: 130, swing: 0, mode: 'pattern', playing: false, pattern: 1,
      channels: [{ channel: 1, name: 'Kick', instrument: 'sample', sample: 'kit:Kick' }, { name: 'Clap' }, { name: 'Hat' }, { name: 'Snare' }],
      patterns: [{ pattern: 1, steps: 16, notes: { Kick: 2 } }],
      playlist: [{ pattern: 1, track: 1, start: 16 }],
    });
  });

  it('write_notes escribe notas por número o por nombre, en el patrón elegido y en el canal por posición o por nombre', () => {
    const state = after('write_notes', { channel: 'hat', notes: [{ start: 2, length: 0 }, { start: 4.5, length: 2, note: 'F#4', velocity: 1, pan: -0.5 }] });
    expect(state.patterns[0].notes[3]).toEqual([[2, 0, 60, 0, 0.78, 0], [4.5, 2, 54, 0, 1, -0.5]]);
    const more = after('write_notes', { channel: 3, replace: false, notes: [{ start: 8, note: 72 }] }, state);
    expect(more.patterns[0].notes[3].map((n) => n[0])).toEqual([2, 4.5, 8]);
    expect(after('clear_notes', { channel: 3 }, more).patterns[0].notes[3]).toBeUndefined();
  });

  it('los datos que no valen se rechazan con un mensaje que dice por qué', () => {
    expect(() => runTool('write_notes', { channel: 9, notes: [] }, context())).toThrow(/channel/i);
    expect(() => runTool('write_notes', { channel: 1, notes: [{ start: -1 }] }, context())).toThrow(/start/);
    expect(() => runTool('write_notes', { channel: 1, notes: [{ start: 0, note: 'H2' }] }, context())).toThrow(/note/);
    expect(() => runTool('set_song', { bpm: 2000 }, context())).toThrow(/bpm/);
    expect(() => runTool('write_notes', { channel: 1, pattern: 5, notes: [] }, context())).toThrow(/pattern/);
  });

  it('add_channel añade un sample del kit o un sintetizador con su preset, en una pista libre del mixer', () => {
    const state = after('add_channel', { instrument: 'trio', preset: 'acid' });
    const added = state.channels[4];
    expect(added).toMatchObject({ id: 5, name: '3 Osc', sample: 'empty', mixerTrack: 5, synth: { id: 'trio' } });
    expect(added.synth!.params.resonance).toBeCloseTo(0.72);
    const kick = after('add_channel', { instrument: 'sample', sample: 'kick', name: 'Bombo' }, state).channels[5];
    expect(kick).toMatchObject({ id: 6, name: 'Bombo', sample: 'kit:Kick', mixerTrack: 6 });
    expect(() => runTool('add_channel', { instrument: 'trio', preset: 'nope' }, context())).toThrow(/preset/);
    const out = runTool('add_channel', { instrument: 'kick' }, context());
    expect(out.result).toMatchObject({ channel: 5 });
  });

  it('update_channel, remove_channel y set_song cambian lo que dicen', () => {
    let state = after('update_channel', { channel: 2, name: 'Palmas', volume: 0.5, pan: 0.25, muted: true, swing: 0.5, shift: 0.25, gate: 2 });
    expect(state.channels[1]).toMatchObject({ name: 'Palmas', volume: 0.5, pan: 0.25, muted: true, time: { swing: 0.5, shift: 0.25, gate: 2 } });
    state = after('update_channel', { channel: 2, gate: null }, state);
    expect(state.channels[1].time.gate).toBeUndefined();
    state = after('remove_channel', { channel: 'Palmas' }, state);
    expect(state.channels.map((c) => c.name)).toEqual(['Kick', 'Hat', 'Snare']);
    state = after('set_song', { bpm: 174, swing: 0.3, volume: 0.9 }, state);
    expect(state).toMatchObject({ bpm: 174, swing: 0.3, volume: 0.9 });
  });

  it('add_pattern lo crea y lo elige; select_pattern y set_playlist ordenan la canción', () => {
    const out = runTool('add_pattern', { name: 'Estribillo' }, context());
    expect(out.state!.patterns.at(-1)).toMatchObject({ id: 2, name: 'Estribillo' });
    expect(out.pattern).toBe(2);
    expect(runTool('select_pattern', { pattern: 2 }, context(out.state!)).pattern).toBe(2);
    const song = after('set_playlist', { clips: [{ pattern: 1, track: 1, start: 0 }, { pattern: 2, track: 2, start: 16 }] }, out.state!);
    expect(song.clips).toEqual([{ pattern: 1, track: 0, start: 0 }, { pattern: 2, track: 1, start: 16 }]);
  });

  it('play, stop, undo y export_audio piden a la aplicación que lo haga', () => {
    expect(runTool('play', { mode: 'song' }, context())).toMatchObject({ action: 'play', mode: 'song' });
    expect(runTool('stop', {}, context())).toMatchObject({ action: 'stop' });
    expect(runTool('undo', {}, context())).toMatchObject({ action: 'undo' });
    expect(runTool('export_audio', {}, context())).toMatchObject({ action: 'export' });
  });

  it('list_sounds enseña los samples del kit y los presets de cada sintetizador', () => {
    const { result } = runTool('list_sounds', {}, context()) as { result: { samples: string[]; instruments: { id: string; presets?: string[] }[] } };
    expect(result.samples).toEqual(['Kick', 'Clap', 'Hat', 'Snare']);
    expect(result.instruments.map((i) => i.id)).toEqual(['sample', 'trio', 'kick', 'wave']);
    expect(result.instruments[1].presets).toContain('acid');
  });
});
