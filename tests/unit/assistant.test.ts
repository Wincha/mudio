import { describe, expect, it } from 'vitest';
import { runTool, type AssistantContext } from '../../src/core/assistant.ts';
import { defaultProject, type ProjectState } from '../../src/core/project-state.ts';
import { TOOLS } from '../../mcp/tools.ts';
import { ARP_MODES } from '../../src/core/note-fx.ts';

const context = (state: ProjectState = defaultProject(), more: Partial<AssistantContext> = {}): AssistantContext => ({
  state, pattern: state.patterns[0].id, mode: 'pattern', playing: false,
  kit: ['Kick', 'Clap', 'Hat', 'Snare'], instrumentName: (id) => ({ trio: '3 Osc', wave: 'Wave Synth', kick: 'Kick Synth', guitar: 'Guitar Synth', voice: 'Voice', multi: 'Multisample', fm: 'FM Synth', drum: 'Drum Synth', grain: 'Granular', plugin: 'Plugin' })[id],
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

  it('write_notes y get_notes llevan la probabilidad de cada nota, que solo se guarda si no es segura', () => {
    const state = after('write_notes', { channel: 1, notes: [{ start: 0, chance: 0.5 }, { start: 1, chance: 1 }, { start: 2 }] });
    expect(state.patterns[0].notes[state.channels[0].id]).toEqual([[0, 0, 60, 0, 0.78, 0, 0.5], [1, 0, 60, 0, 0.78, 0], [2, 0, 60, 0, 0.78, 0]]);
    const read = runTool('get_notes', { channel: 1 }, context(state)).result as { notes: { chance: number }[] };
    expect(read.notes.map((n) => n.chance)).toEqual([0.5, 1, 1]);
    expect(() => runTool('write_notes', { channel: 1, notes: [{ start: 0, chance: 2 }] }, context())).toThrow(/chance/);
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
    // La información se cambia campo a campo; vacío, se quita.
    state = after('set_song', { info: { title: 'Mi tema', genre: 'House' } }, state);
    state = after('set_song', { info: { genre: 'Techno', title: '' } }, state);
    expect(state.info).toEqual({ genre: 'Techno' });
    expect((runTool('get_project', {}, context(state)).result as { info: object }).info).toEqual({ genre: 'Techno' });
  });

  it('update_channel cambia el arpegiador y el eco, y solo lo que se le da', () => {
    let state = after('update_channel', { channel: 1, arpeggio: { mode: 'upDown', time: 0.5 }, echo: { count: 3, ping_pong: true } });
    expect(state.channels[0].noteFx.arp).toEqual({ mode: 'upDown', time: 0.5, gate: 0.5, range: 1, repeat: 1 });
    expect(state.channels[0].noteFx.echo).toMatchObject({ count: 3, pingPong: true, time: 3 });
    state = after('update_channel', { channel: 1, arpeggio: { range: 2 } }, state);
    expect(state.channels[0].noteFx.arp).toMatchObject({ mode: 'upDown', range: 2 });
    expect(() => runTool('update_channel', { channel: 1, arpeggio: { mode: 'sideways' } }, context())).toThrow(/mode must be one of/);
    expect(() => runTool('update_channel', { channel: 1, echo: { count: 99 } }, context())).toThrow(/echo.count must be/);
    const spec = TOOLS.find((t) => t.name === 'update_channel')!.inputSchema.properties as Record<string, { properties: { mode: { enum: string[] } } }>;
    expect(spec.arpeggio.properties.mode.enum).toEqual([...ARP_MODES]);
    const described = runTool('get_project', {}, context(state)).result as { channels: { arpeggio: string; echoes: number }[] };
    expect(described.channels[0]).toMatchObject({ arpeggio: 'upDown', echoes: 3 });
  });

  it('add_pattern lo crea y lo elige; select_pattern y set_playlist ordenan la canción', () => {
    const out = runTool('add_pattern', { name: 'Estribillo' }, context());
    expect(out.state!.patterns.at(-1)).toMatchObject({ id: 2, name: 'Estribillo' });
    expect(out.pattern).toBe(2);
    expect(runTool('select_pattern', { pattern: 2 }, context(out.state!)).pattern).toBe(2);
    const song = after('set_playlist', { clips: [{ pattern: 1, track: 1, start: 0 }, { pattern: 2, track: 2, start: 16 }] }, out.state!);
    expect(song.clips).toEqual([{ pattern: 1, track: 0, start: 0 }, { pattern: 2, track: 1, start: 16 }]);
    // Un trozo del patrón, silenciado: se ve igual al leer el proyecto.
    const part = after('set_playlist', { clips: [{ pattern: 1, track: 3, start: 32, length: 8, offset: 4, muted: true, repeats: true }], replace: false }, song);
    expect(part.clips.at(-1)).toEqual({ pattern: 1, track: 2, start: 32, length: 8, offset: 4, muted: true, repeats: true });
    const { result } = runTool('get_project', {}, context(part)) as { result: { playlist: object[] } };
    expect(result.playlist.at(-1)).toEqual({ pattern: 1, track: 3, start: 32, length: 8, offset: 4, muted: true, repeats: true });
  });

  it('set_playlist pone el sample de un canal de clip de audio, y no el de un instrumento', () => {
    const put = after('set_playlist', { clips: [{ channel: 2, track: 3, start: 8, length: 4, skip: 0.5 }] });
    expect(put.clips).toEqual([{ audio: put.channels[1].id, seconds: 0, track: 2, start: 8, length: 4, skip: 0.5 }]);
    const { result } = runTool('get_project', {}, context(put)) as { result: { playlist: object[] } };
    expect(result.playlist).toEqual([{ channel: 2, seconds: 0, track: 3, start: 8, length: 4, skip: 0.5 }]);
    expect(() => after('set_playlist', { clips: [{ channel: 99, track: 1, start: 0 }] })).toThrow(/does not exist/);
    expect(() => after('set_playlist', { clips: [{ channel: 1, pattern: 1, track: 1, start: 0 }] })).toThrow(/not both/);
  });

  it('automate dibuja un clip de automatización, y se va con su canal', () => {
    const made = after('automate', { channel: 1, param: 'volume', points: [{ step: 8, value: 0 }, { step: 16, value: 1, bend: 0.5 }], start: 32, length: 32 });
    const curve = made.patterns.at(-1)!;
    expect(curve).toMatchObject({ length: 32, curve: { target: `c${made.channels[0].id}.volume`, points: [[0, 0], [0.25, 0], [0.5, 1, 0.5], [1, 1]] } });
    expect(made.clips.at(-1)).toMatchObject({ pattern: curve.id, start: 32 });
    expect(after('automate', { param: 'tempo', points: [{ step: 0, value: 0.3 }] }).patterns.at(-1)!.curve!.target).toBe('main.tempo');
    expect(() => after('automate', { channel: 1, param: 'nope', points: [{ step: 0, value: 0 }] })).toThrow(/sampler\./);
    expect(() => after('automate', { channel: 1, param: 'pan', points: [{ step: 9, value: 0 }, { step: 2, value: 0 }] })).toThrow(/order/);
    const gone = after('remove_channel', { channel: 1 }, made);
    expect(gone.patterns.some((p) => p.curve)).toBe(false);
    expect(gone.clips).toEqual([]);
  });

  it('set_chords pone los acordes de la canción sin tocar los demás marcadores', () => {
    const state = { ...defaultProject(), markers: [{ step: 0, kind: 'jump' as const, name: 'A' }, { step: 0, kind: 'chord' as const, name: 'C' }] };
    const put = after('set_chords', { chords: [{ step: 0, name: 'Am' }, { step: 16, name: 'F' }] }, state);
    expect(put.markers).toEqual([{ step: 0, kind: 'jump', name: 'A' }, { step: 0, kind: 'chord', name: 'Am' }, { step: 16, kind: 'chord', name: 'F' }]);
    expect(() => after('set_chords', { chords: [{ step: 0, name: 'X9' }] })).toThrow(/not a chord/);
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
    expect(result.instruments.map((i) => i.id)).toEqual(['sample', 'trio', 'kick', 'wave', 'guitar', 'voice', 'fm', 'drum']);
    expect(result.instruments[1].presets).toContain('acid');
  });
});
