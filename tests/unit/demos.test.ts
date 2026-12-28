import { describe, expect, it } from 'vitest';
import { createKit } from '../../src/core/kit.ts';
import { buildDemo, DEMO_INFO, DEMOS, buildTemplate, TEMPLATES, writtenDemo } from '../../src/core/demos.ts';
import { splitDemo } from '../../src/core/demo-split.ts';
import { RECORDINGS } from '../../src/core/recordings.ts';
import { patternLength } from '../../src/core/notes.ts';
import { createSynth } from '../../src/core/synth.ts';
import { GUITAR_PRESETS } from '../../src/core/guitar-presets.ts';
import { readProject, unpackNote, type ProjectState } from '../../src/core/project-state.ts';

const KIT = createKit().map((k) => k.name);
/** Montarlas lleva su tiempo, y son muchas: cada una, una vez. */
const made = new Map<string, ProjectState>();
const build = (id: (typeof DEMOS)[number]) => made.get(id) ?? made.set(id, buildDemo(id, KIT)).get(id)!;
/** Todo lo que toca un canal en la canción, en sus pasos. */
const songNotes = (state: ProjectState, channel: string) => {
  const id = state.channels.find((c) => c.name === channel)!.id;
  return state.clips.filter((c) => c.pattern).flatMap((c) => {
    const notes = (state.patterns.find((p) => p.id === c.pattern)!.notes[id] ?? []).map(unpackNote);
    const whole = lengthOf(state, c.pattern!);
    return Array.from({ length: (c.length ?? whole) / whole }, (_, i) => notes.map((n) => ({ ...n, start: n.start + c.start + i * whole }))).flat();
  }).sort((a, b) => a.start - b.start || a.note - b.note);
};
/** Lo que toca un canal en una parte de la canción (la primera que se llame así), desde su principio. */
const notesOf = (state: ProjectState, channel: string, part: string) => {
  const at = state.markers!.findIndex((m) => m.name === part);
  const from = state.markers![at].step;
  const to = state.markers![at + 1]?.step ?? Infinity;
  return songNotes(state, channel).filter((n) => n.start >= from && n.start < to).map((n) => ({ ...n, start: n.start - from }));
};
const lengthOf = (state: ProjectState, pattern: number) => {
  const p = state.patterns.find((x) => x.id === pattern)!;
  return p.length ?? patternLength(Object.values(p.notes).map((all) => all.map(unpackNote)));
};

describe('canciones de fábrica', () => {
  it.each(DEMOS)('«%s» se abre como un archivo, con cada instrumento en sus patrones y en su pista', (id) => {
    const state = build(id);
    expect(readProject(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(state.channels.length).toBeGreaterThanOrEqual(5);
    expect(state.patterns.length).toBeGreaterThanOrEqual(2);
    // Cada canal suena en algún patrón, y por una pista del mixer (dos capas de un bombo pueden compartirla).
    for (const c of state.channels) expect(c.visual?.id === 'karaoke' || state.clips.some((clip) => clip.audio === c.id) || state.patterns.some((p) => (p.notes[c.id] ?? []).length > 0)).toBe(true);
    for (const c of state.channels) expect(c.mixerTrack).toBeGreaterThan(0);
    expect(new Set(state.channels.map((c) => c.mixerTrack)).size).toBeGreaterThanOrEqual(state.channels.length - 1);
    // Un patrón, un instrumento; y cada uno en la pista del playlist que lleva su nombre, sin pisarse.
    for (const p of state.patterns) expect(Object.keys(p.notes), p.name).toHaveLength(1);
    expect(new Set(state.patterns.map((p) => p.name)).size).toBe(state.patterns.length);
    for (const [i, c] of state.channels.entries()) {
      const own = state.clips.filter((x) => x.track === i).toSorted((a, b) => a.start - b.start);
      expect(state.tracks.find((t) => t.track === i)?.name).toBe(c.name);
      for (const x of own) expect(x.audio ?? Number(Object.keys(state.patterns.find((p) => p.id === x.pattern)!.notes)[0])).toBe(c.id);
      for (let k = 1; k < own.length; k++) expect(own[k].start).toBeGreaterThanOrEqual(own[k - 1].start + (own[k - 1].length ?? lengthOf(state, own[k - 1].pattern!)));
    }
    // Suena lo que está escrito, más los remates; y las partes, marcadas.
    const written = writtenDemo(id, KIT);
    const plain = splitDemo(written, undefined, id === 'gymnopedie' ? 12 : 16);
    for (const c of state.channels) {
      const before = songNotes(written, c.name).map((n) => JSON.stringify(n));
      expect(songNotes(plain, c.name).map((n) => JSON.stringify(n)), c.name).toEqual(before);
      const after = new Set(songNotes(state, c.name).map((n) => JSON.stringify(n)));
      expect(before.every((n) => after.has(n)), c.name).toBe(true);
    }
    expect(state.markers!.filter((m) => m.kind === 'jump').map((m) => m.step)).toEqual(written.clips.filter((c) => c.pattern).map((c) => c.start));
    // Se abre sonando entera, la abra quien la abra.
    expect(state.mode).toBe('song');
    // Siempre lo mismo, menos el título, que es el que se le dé.
    expect(buildDemo(id, KIT, 'Título')).toEqual({ ...state, info: { ...state.info, title: 'Título' } });
    // Con su autor y su género.
    expect(state.info.author).toBeTruthy();
    expect(state.info.genre).toBe(DEMO_INFO[id].genre);
  }, 20_000);

  it('las de probar lo nuevo lo llevan: granular y piano con su sample, cadena en el Master y, en las de vídeo, el visor delante', () => {
    const has = (id: (typeof DEMOS)[number], synth: string) => build(id).channels.some((c) => c.synth?.id === synth && (synth !== 'grain' || c.sample === 'kit:Glass'));
    expect(has('metro', 'fm') && has('circuit', 'drum') && has('mist', 'grain') && has('parlour', 'multi') && has('karaoke', 'voice')).toBe(true);
    expect(build('circuit').follows).toHaveLength(2);
    for (const id of DEMOS.slice(10)) expect(build(id).mixer.find((t) => t.track === 0)?.effects.at(-1)?.id).toBe('analyzer');
    for (const id of ['lights', 'dancefloor', 'karaoke'] as const) {
      const state = build(id);
      expect(state.open?.at(-1)?.id).toBe('video');
      expect(state.channels.some((c) => c.visual)).toBe(true);
    }
    expect(build('karaoke').lyrics).toHaveLength(8);
  });

  it('la batería remata al final de cada frase, y lo que se repite es un patrón corto', () => {
    const state = build('terrace');
    const steps = (name: string) => Object.values(state.patterns.find((p) => p.name === name)!.notes)[0].map((n) => n[0]);
    expect(steps('Kick')).toEqual([0, 4, 8, 12]);
    expect(steps('Kick + fill')).toEqual([0, 4, 8, 12, 14]);
    expect(steps('Kick + fill 2')).toEqual([0, 4, 8, 10, 12, 14]);
    const kick = state.clips.filter((c) => c.track === 0).toSorted((a, b) => a.start - b.start);
    expect(kick.slice(0, 4).map((c) => [state.patterns.find((p) => p.id === c.pattern)!.name, c.start, c.length ?? 16]))
      .toEqual([['Kick', 0, 48], ['Kick + fill', 48, 16], ['Kick', 64, 48], ['Kick + fill 2', 112, 16]]);
    expect(state.patterns.map((p) => p.name)).toContain('Clap + fill');
    // El que ya trae el suyo, se queda como está.
    expect(songNotes(build('elise'), 'Kick').map((n) => n.start).filter((s) => s % 4)).toEqual(songNotes(writtenDemo('elise', KIT), 'Kick').map((n) => n.start).filter((s) => s % 4));
  });

  it('un archivo que no dice su modo suena entero si tiene algo en el playlist', () => {
    const { mode: _, ...old } = build('ode');
    expect(readProject(old).mode).toBe('song');
    expect(readProject({ ...old, clips: [] }).mode).toBeUndefined();
    expect(readProject({ ...old, mode: 'pattern' }).mode).toBe('pattern');
  });

  it('«El faro» lo canta una voz grabada, desde la primera estrofa hasta la última', () => {
    const state = build('lighthouse');
    const voice = state.channels.find((c) => c.sample === 'kit:Lighthouse')!;
    const clip = state.clips.find((c) => c.audio === voice.id)!;
    const step = 60 / state.bpm / 4;
    expect(clip.start).toBe(64);
    // La última sílaba se apaga dentro del clip, y el clip no se pasa de lo grabado.
    expect(clip.length! * step).toBeGreaterThan((32 * 8 - 4) * step);
    expect(clip.length! * step).toBeLessThanOrEqual(RECORDINGS.Lighthouse.seconds);
    expect(state.lyrics).toHaveLength(8);
  });

  it('«Canta conmigo» también, y la sintética, callada, sigue de guía para puntuar', () => {
    const state = build('karaoke');
    const voice = state.channels.find((c) => c.sample === 'kit:SingAlong')!;
    expect(state.clips.find((c) => c.audio === voice.id)).toMatchObject({ start: 60, seconds: RECORDINGS.SingAlong.seconds });
    const guide = state.channels.find((c) => c.synth?.id === 'voice')!;
    expect(guide.muted).toBe(true);
    expect(state.channels.find((c) => c.visual?.id === 'karaoke')!.visual!.params.melody).toBe(guide.id);
  });

  it('las clásicas van arregladas como electrónica, cada una de un estilo', () => {
    const loud = DEMOS.slice(0, 6);
    expect(loud).toEqual(['ode', 'elise', 'mountain', 'canon', 'toccata', 'acid']);
    expect(loud.map((id) => DEMO_INFO[id].genre)).toEqual(['House', 'Hardcore', 'Makina', 'Trance', 'Hardstyle', 'Acid techno']);
    for (const id of loud) expect(build(id).bpm).toBeGreaterThanOrEqual(124);
  });

  it('las tranquilas van despacio, con guitarras de cuerda pulsada y sintetizadores', () => {
    const calm = DEMOS.slice(6, 10) as ('gymnopedie' | 'lofi' | 'sunset' | 'neon')[];
    expect(calm).toEqual(['gymnopedie', 'lofi', 'sunset', 'neon']);
    expect(calm.map((id) => DEMO_INFO[id].genre)).toEqual(['Chillout', 'Lo-fi', 'Downtempo', 'Synthwave']);
    const guitars = { gymnopedie: ['acoustic.nylon'], lofi: ['electric.clean'], sunset: ['acoustic.strummer'], neon: ['electric.crunch', 'electric.lead'] } as const;
    const presetOf = (name: string) => {
      const [group, preset] = name.split('.') as ['acoustic', 'nylon'];
      return JSON.stringify(createSynth('guitar', GUITAR_PRESETS[group][preset]).params);
    };
    for (const id of calm) {
      const state = build(id);
      expect(state.bpm).toBeLessThanOrEqual(110);
      const sounds = state.channels.map((c) => JSON.stringify(c.synth?.params));
      for (const guitar of guitars[id]) expect(sounds).toContain(presetOf(guitar));
      // Y algún sintetizador que no es una guitarra.
      const others = state.channels.filter((c) => c.synth && c.synth.id !== 'guitar');
      expect(others.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('la Gymnopédie va en 3/4: la melodía empieza fa#, la, sol, fa#, do#, si, do#, re, la', () => {
    const state = build('gymnopedie');
    for (const p of state.patterns) expect(p.length! % 12, p.name).toBe(0);
    const melody = notesOf(state, 'Guitar', 'A').slice(0, 9);
    expect(melody.map((n) => n.note % 12)).toEqual([6, 9, 7, 6, 1, 11, 1, 2, 9]);
    expect(melody.map((n) => n.start)).toEqual([4, 8, 12, 16, 20, 24, 28, 32, 36]);
  });

  it('Para Elisa va en 4/4: mi, re#, mi, re#, mi, si, re, do en corcheas, y la al compás siguiente', () => {
    const state = build('elise');
    const lead = notesOf(state, 'Lead', 'Drop').slice(0, 9);
    expect(lead.map((n) => n.note % 12)).toEqual([4, 3, 4, 3, 4, 11, 2, 0, 9]);
    expect(lead.map((n) => n.start)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
  });

  it('la Tocata empieza con su mordente: la, sol, la', () => {
    const state = build('toccata');
    const lead = notesOf(state, 'Lead', 'Drop').slice(0, 3);
    expect(lead.map((n) => [n.start, n.note % 12])).toEqual([[0, 9], [1, 7], [2, 9]]);
  });

  it('la melodía de la Oda empieza mi, mi, fa, sol, sol, fa, mi, re', () => {
    const state = build('ode');
    const lead = notesOf(state, 'Lead', 'A').slice(0, 8);
    expect(lead.map((n) => n.note % 12)).toEqual([4, 4, 5, 7, 7, 5, 4, 2]);
    expect(lead.map((n) => n.start)).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
  });

  it('el tema de Grieg sube una quinta la segunda vez', () => {
    const state = build('mountain');
    const lead = notesOf(state, 'Hoover', 'Drop');
    const half = lead.length / 2;
    expect(lead.slice(half).map((n) => n.note)).toEqual(lead.slice(0, half).map((n) => n.note + 7));
    expect(lead.slice(half)[0].start).toBe(64);
  });
});

it('la del podcast trae las voces tratadas y juntas en una pista, y la música que baja con ellas', () => {
  const state = buildTemplate('podcast', KIT);
  expect(state.channels.map((c) => [c.name, c.sample])).toEqual([['Voice', 'empty'], ['Guest', 'empty'], ['Music', 'empty']]);
  const [voice, guest, music] = state.channels.map((c) => state.mixer.find((t) => t.track === c.mixerTrack)!);
  const bus = state.mixer.find((t) => t.name === 'Voices')!.track;
  for (const t of [voice, guest]) {
    expect(t.sends).toEqual([{ track: bus, level: 1 }]);
    expect(t.effects.map((e) => e.id)).toContain('deEsser');
  }
  expect(music.effects[0].params.sidechain).toBe(bus);
});

it('cada plantilla trae sus canales, con un ritmo que ya suena y sitio para lo demás', () => {
  for (const id of TEMPLATES) {
    if (id === 'podcast') continue;
    const state = buildTemplate(id, KIT);
    const played = state.channels.filter((c) => (state.patterns[0].notes[c.id]?.length ?? 0) > 0);
    expect(played.length, id).toBeGreaterThanOrEqual(3);
    expect(played.length, id).toBeLessThan(state.channels.length);
    expect(new Set(state.channels.map((c) => c.mixerTrack)).size, id).toBe(state.channels.length);
  }
  // La acústica, con sus acordes a la vista.
  expect(buildTemplate('acoustic', KIT).markers?.map((m) => [m.step, m.name])).toEqual([[0, 'C'], [16, 'G'], [32, 'Am'], [48, 'F']]);
  // La de rock, con una pista lista para enchufar la guitarra: sin entrada elegida, que pediría permiso para el micro sin venir a cuento.
  const rock = buildTemplate('rock', KIT);
  const plugged = rock.mixer.find((t) => t.effects.some((e) => e.id === 'amp'))!;
  expect(plugged.name).not.toBe('');
  expect(plugged.input).toBeUndefined();
  expect(rock.channels.some((c) => c.mixerTrack === plugged.track)).toBe(false);
});
