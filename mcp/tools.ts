/**
 * Lo que mudio deja hacer a un asistente de IA por MCP. Lo usan el servidor (`server.ts`) y la
 * aplicación (`src/core/assistant.ts`), que es quien lo hace. Las descripciones son para el
 * asistente, y van en inglés.
 *
 * Sin dependencias: Node lo ejecuta tal cual, quitando los tipos.
 */

/** Donde escucha el servidor si no se dice otro. */
export const DEFAULT_PORT = 7377;

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, object>; required?: string[]; additionalProperties?: boolean };
}

export const INSTRUCTIONS = [
  'mudio is a music workstation (DAW) running in the user\'s browser; these tools change the project that is open there, and the user hears it at once.',
  'Time is in steps: 16 steps = 1 bar of 4/4, 4 steps = 1 beat. Positions start at 0 and may have decimals.',
  'Notes are MIDI numbers or names: 60 = C5 (middle C), "F#4" = 54, "Bb3" = 46.',
  'Channels live in the rack and are named by their position from 1 or by name. Patterns hold the notes of every channel; the playlist arranges patterns into a song.',
  'Every change is one undo step in mudio. Call get_project first to see what there is.',
].join(' ');

const channel = { type: ['integer', 'string'], description: 'Channel: its position in the rack, from 1, or its name.' };
const pattern = { type: 'integer', minimum: 1, description: 'Pattern number. Default: the selected pattern.' };
const unit = (what: string) => ({ type: 'number', minimum: 0, maximum: 1, description: what });

const tool = (name: string, description: string, properties: Record<string, object> = {}, required: string[] = []): ToolSpec =>
  ({ name, description, inputSchema: { type: 'object', properties, ...(required.length > 0 && { required }), additionalProperties: false } });

export const TOOLS: readonly ToolSpec[] = [
  tool('get_project', 'Describe the open project: tempo, swing, channels, patterns (with how many notes each channel has), playlist, the selected pattern and whether it is playing.'),
  tool('list_sounds', 'List the instruments a channel can be (sample or a synth), the presets of each synth and the samples of the built-in kit.'),
  tool('get_notes', 'Read the notes of a channel in a pattern.', { channel, pattern }, ['channel']),
  tool('write_notes', 'Write notes for a channel in a pattern. By default they replace the ones there were.', {
    channel, pattern,
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: { type: 'number', minimum: 0, description: 'In steps from the start of the pattern.' },
          length: { type: 'number', minimum: 0, description: 'In steps. 0 (default) is a rack step: a drum hit that plays the whole sound.' },
          note: { type: ['integer', 'string'], description: 'MIDI number or name. Default 60 (C5).' },
          velocity: unit('Default 0.78.'),
          pan: { type: 'number', minimum: -1, maximum: 1, description: '-1 left, 1 right. Default 0.' },
          fine: { type: 'number', minimum: -100, maximum: 100, description: 'Fine tune in cents. Default 0.' },
          chance: unit('Probability that the note plays on each pass of the loop, the same passes every time. Default 1 (always).'),
          text: { type: 'string', description: 'Only for a voice channel: the syllable it sings, read in the language of the channel (its synth parameter language: 0 Spanish, 1 Catalan, 2 Galician, 3 Basque, 4 Italian, 5 Portuguese, 6 French, 7 English, 8 Japanese). Put a hyphen before the ones that continue a word: ho, -la.' },
          slide: { type: 'boolean', description: 'Makes no sound of its own: it bends whatever is sounding on the channel to its pitch, over its length. Default false.' },
        },
        required: ['start'],
        additionalProperties: false,
      },
    },
    replace: { type: 'boolean', description: 'false to add to the notes there are. Default true.' },
  }, ['channel', 'notes']),
  tool('clear_notes', 'Delete the notes of a channel in a pattern, or of every channel if no channel is given.', { channel, pattern }),
  tool('add_channel', 'Add a channel at the end of the rack. A synth may start from one of its presets (see list_sounds).', {
    instrument: { type: 'string', enum: ['sample', 'trio', 'kick', 'drum', 'wave', 'fm', 'voice', 'guitar'], description: 'sample, trio (3 Osc, a subtractive synth), kick (Kick Synth), drum (Drum Synth: snares, claps, hats, cymbals, toms and percussion), wave (Wave Synth, wavetables), fm (FM Synth, four operators: electric pianos, bells, basses, brass), voice (a singer: its notes carry the syllables) or guitar (Guitar Synth, plucked strings: acoustic, electric, bass, harp…).' },
    sample: { type: 'string', description: 'For a sample channel: a sample of the built-in kit.' },
    preset: { type: 'string', description: 'For a synth: one of its presets.' },
    name: { type: 'string', description: 'Default: the preset, the sample or the instrument.' },
  }, ['instrument']),
  tool('update_channel', 'Change a channel. Only what is given changes.', {
    channel,
    name: { type: 'string' },
    volume: unit('Default 0.78.'),
    pan: { type: 'number', minimum: -1, maximum: 1 },
    muted: { type: 'boolean' },
    mixer_track: { type: 'integer', minimum: 0, maximum: 125, description: 'Mixer track it plays through: 0 is Master.' },
    swing: unit('How much of the song swing this channel gets. Default 1.'),
    shift: unit('Delay of all its notes, in steps.'),
    gate: { type: ['number', 'null'], minimum: 0.0625, maximum: 8, description: 'Longest a note may last, in steps; null for no limit.' },
    arpeggio: {
      type: 'object',
      description: 'Arpeggiator: plays the notes that sound together one at a time. Only what is given changes.',
      properties: {
        mode: { type: 'string', enum: ['off', 'up', 'down', 'upDown', 'upDownBoth', 'random'], description: 'upDownBoth plays the highest and lowest notes twice.' },
        time: { type: 'number', minimum: 0.125, maximum: 4, description: 'Steps from one note to the next. Default 1.' },
        gate: { type: 'number', minimum: 0.05, maximum: 1, description: 'How much of that time each note lasts. Default 0.5.' },
        range: { type: 'integer', minimum: 1, maximum: 4, description: 'Octaves it climbs. Default 1.' },
        repeat: { type: 'integer', minimum: 1, maximum: 8, description: 'Times each note plays before the next. Default 1.' },
      },
      additionalProperties: false,
    },
    echo: {
      type: 'object',
      description: 'Note echo: repeats each note, softer each time. Only what is given changes.',
      properties: {
        count: { type: 'integer', minimum: 0, maximum: 10, description: 'How many echoes; 0 turns it off.' },
        feed: unit('Velocity each echo keeps from the one before. Default 0.5.'),
        pan: { type: 'number', minimum: -1, maximum: 1, description: 'How far each echo moves the pan.' },
        pitch: { type: 'integer', minimum: -12, maximum: 12, description: 'Semitones each echo shifts.' },
        time: { type: 'number', minimum: 0.125, maximum: 16, description: 'Steps between echoes. Default 3.' },
        ping_pong: { type: 'boolean', description: 'Echoes alternate left and right.' },
      },
      additionalProperties: false,
    },
  }, ['channel']),
  tool('remove_channel', 'Delete a channel and its notes.', { channel }, ['channel']),
  tool('set_song', 'Change tempo, swing, main volume or the song info.', {
    bpm: { type: 'number', minimum: 10, maximum: 522 },
    swing: unit('Delays every second step of each pair: 1 is half a step.'),
    volume: unit('Main volume.'),
    info: {
      type: 'object',
      description: 'Only the fields given change; empty text removes one.',
      properties: Object.fromEntries(['title', 'author', 'genre', 'comments', 'url'].map((field) => [field, { type: 'string' }])),
      additionalProperties: false,
    },
  }),
  tool('set_lyrics', 'Replace the lyrics, shown by a karaoke video channel. Lines without a step are text the user still has to place.', {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'One sung line. Empty text with a step clears the screen.' },
          step: { type: 'number', minimum: 0, description: 'Where it starts, in steps from the start of the song (16 per bar).' },
          words: { type: 'array', items: { type: 'number' }, description: 'Where each word starts, in the same steps; the first equals step.' },
        },
        required: ['text'],
        additionalProperties: false,
      },
    },
  }, ['lines']),
  tool('automate', 'Move a knob along the song: draw a curve and place it in the playlist as an automation clip. It overrides the knob while it lasts.', {
    channel: { ...channel, description: `${channel.description} Without it, param is one of the song: volume, swing or tempo.` },
    param: { type: 'string', description: 'volume, pan, pitch, muted, synth.<id> (synth channels) or sampler.<id> (sample channels). An unknown one lists those there are.' },
    points: {
      type: 'array', minItems: 1,
      items: {
        type: 'object',
        properties: {
          step: { type: 'number', minimum: 0, description: 'From the start of the clip, in steps.' },
          value: { type: 'number', minimum: 0, maximum: 1, description: 'From one end of the knob to the other.' },
          bend: { type: 'number', minimum: -1, maximum: 1, description: 'Curves the line to the next point: positive changes later, negative sooner. Default 0, straight.' },
        },
        required: ['step', 'value'],
        additionalProperties: false,
      },
    },
    start: { type: 'number', minimum: 0, description: 'In steps from the start of the song (16 per bar). Default 0.' },
    length: { type: 'integer', minimum: 1, maximum: 512, description: 'In steps. Default 64, four bars.' },
    track: { type: 'integer', minimum: 1, maximum: 100, description: 'Playlist track. Default: the first empty one.' },
    name: { type: 'string' },
  }, ['param', 'points']),
  tool('set_chords', 'Replace the chords of the song, each lasting until the next. The piano roll shows them and the melody generator follows them; they make no sound.', {
    chords: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          step: { type: 'integer', minimum: 0, description: 'In steps from the start of the song (16 per bar).' },
          name: { type: 'string', description: 'Like C, Am, F#m7 or Bbmaj7.' },
        },
        required: ['step', 'name'],
        additionalProperties: false,
      },
    },
  }, ['chords']),
  tool('add_pattern', 'Add an empty pattern and select it.', { name: { type: 'string' } }),
  tool('select_pattern', 'Select the pattern that the rack shows and plays in pattern mode.', { pattern }, ['pattern']),
  tool('set_playlist', 'Place patterns, and samples as audio clips, in the playlist, the song arrangement. By default they replace the clips there were.', {
    clips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          pattern: { type: 'integer', minimum: 1, description: 'The pattern to place. Give this or channel.' },
          channel: { type: 'integer', minimum: 1, description: 'Instead of a pattern: an audio clip that plays the sample of this channel once, at its own pitch.' },
          track: { type: 'integer', minimum: 1, maximum: 100, description: 'Playlist track, from 1.' },
          start: { type: 'number', minimum: 0, description: 'In steps from the start of the song (16 per bar).' },
          length: { type: 'number', minimum: 1, description: 'In steps. Default: the rest of the pattern or of the sample.' },
          offset: { type: 'integer', minimum: 0, description: 'Steps of the pattern to skip: the clip plays it from there. Default 0.' },
          repeats: { type: 'boolean', description: 'When length is longer than the pattern, play it again and again until the end of the clip; without it, the rest is silent. Default false.' },
          skip: { type: 'number', minimum: 0, description: 'Only for an audio clip: seconds of the sample to skip. Default 0.' },
          muted: { type: 'boolean', description: 'Placed but silent. Default false.' },
        },
        required: ['track', 'start'],
        additionalProperties: false,
      },
    },
    replace: { type: 'boolean', description: 'false to add to the clips there are. Default true.' },
  }, ['clips']),
  tool('play', 'Play the selected pattern or the song: from where the user paused it, or else from the start point.', { mode: { type: 'string', enum: ['pattern', 'song'] } }),
  tool('stop', 'Stop playing and go back to the start.'),
  tool('undo', 'Undo the last change, made by the assistant or by the user.'),
  tool('export_audio', 'Open the window to export the song or the pattern to an audio file. The user chooses and saves.'),
];
