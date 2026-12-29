import { describe, expect, test } from 'vitest';
import { createKit } from '../../src/core/kit.ts';
const KIT = createKit().map((k) => k.name);
import { buildDemo, DEMOS } from '../../src/core/demos.ts';
import { defaultProject, type PackedNote, type ProjectState } from '../../src/core/project-state.ts';
import { readScore } from '../../src/core/score-read.ts';
import { hasTab, keyOf, projectToScore, spell } from '../../src/core/score.ts';
import { TABLATURE, type Tablature } from '../../src/core/tablature.ts';

/** Un proyecto con esas notas (paso, duración, nota) en un canal melódico y el patrón puesto en la canción. */
function song(notes: [number, number, number][], more: Partial<ProjectState> = {}): ProjectState {
  const p = defaultProject();
  p.channels = [{ ...p.channels[0], id: 1, name: 'Piano', sample: 'kit:Glass' }];
  p.patterns = [{ ...p.patterns[0], notes: { 1: notes.map(([start, length, note]): PackedNote => [start, length, note, 0, 0.78, 0]) } }];
  p.clips = [{ pattern: p.patterns[0].id, track: 0, start: 0, length: Math.max(16, Math.ceil(Math.max(...notes.map(([s, l]) => s + l)) / 16) * 16) }] as ProjectState['clips'];
  return { ...p, ...more };
}
const xml = (p: ProjectState, pattern?: number) => projectToScore(p, 'Prueba', pattern)!;
/** Las notas y los silencios, en breve: «C4 q», «r h», «+E4 q» (del mismo acorde), con «.» del puntillo, «3» del tresillo y «_» de la ligadura. */
const SHORT: Record<string, string> = { whole: 'w', half: 'h', quarter: 'q', eighth: '8', '16th': '16', '32nd': '32' };
const notesOf = (doc: string) => [...doc.matchAll(/<note\b.*?<\/note>/gs)].map(([n]) => {
  const get = (tag: string) => new RegExp(`<${tag}>(.*?)</${tag}>`).exec(n)?.[1] ?? '';
  const alter = { '-1': 'b', 1: '#', 2: 'x' }[get('alter')] ?? '';
  const name = n.includes('<rest') ? 'r' : `${get('step') || get('display-step')}${alter}${get('octave') || get('display-octave')}`;
  return `${n.includes('<chord/>') ? '+' : ''}${name} ${n.includes('measure="yes"') ? 'all' : SHORT[get('type')]}${n.includes('<dot/>') ? '.' : ''}${n.includes('<time-modification>') ? '3' : ''}${n.includes('<tie type="start"/>') ? '_' : ''}`;
});
/** Que en cada compás sume lo que tiene que sumar, voz a voz. */
function checkBars(doc: string, bar = 96): void {
  for (const [m] of doc.matchAll(/<measure\b.*?<\/measure>/gs)) {
    let [at, most] = [0, 0];
    for (const [, tag, body] of m.matchAll(/<(note|backup|forward)\b[^>]*>(.*?)<\/\1>/gs)) {
      const long = Number(/<duration>(\d+)</.exec(body)![1]);
      if (body.includes('<chord/>')) continue;
      at += tag === 'backup' ? -long : long;
      expect(at).toBeGreaterThanOrEqual(0);
      most = Math.max(most, at);
    }
    expect(most).toBe(bar);
  }
}

describe('partitura', () => {
  test('figuras, silencios, puntillos y ligaduras', () => {
    const doc = xml(song([[0, 4, 60], [4, 2, 62], [6, 2, 64], [8, 6, 65], [15, 5, 67], [24, 1, 69]]));
    expect(notesOf(doc)).toEqual(['C4 q', 'D4 8', 'E4 8', 'F4 q.', 'r 16', 'G4 16_', 'G4 q', 'r q', 'A4 16', 'r 16', 'r 8', 'r q']);
    checkBars(doc);
    expect(doc).toContain('<work-title>Prueba</work-title>');
    expect(doc).toContain('<part-name>Piano</part-name>');
    expect(doc).toContain('<per-minute>130</per-minute>');
  });

  test('acordes, y lo que se pisa, en otra voz', () => {
    const doc = xml(song([[0, 8, 60], [0, 8, 64], [0, 8, 67], [8, 8, 62], [8, 4, 69], [12, 4, 71]]));
    expect(notesOf(doc).slice(0, 4)).toEqual(['C4 h', '+E4 h', '+G4 h', 'D4 h']);
    expect(notesOf(doc)).toEqual(expect.arrayContaining(['A4 q', 'B4 q']));
    expect(doc).toContain('<voice>2</voice>');
    checkBars(doc);
  });

  test('tresillos, y lo tocado un poco fuera, a su sitio', () => {
    const doc = xml(song([[0, 4 / 3, 60], [4 / 3, 4 / 3, 62], [8 / 3, 4 / 3, 64], [4.1, 1.8, 65], [5.95, 2, 67], [8.05, 7.9, 69]]));
    expect(notesOf(doc)).toEqual(['C4 83', 'D4 83', 'E4 83', 'F4 8', 'G4 8', 'A4 h']);
    expect(doc.match(/<tuplet type="start"/g)).toHaveLength(1);
    checkBars(doc);
  });

  test('la tonalidad de la canción, o la que mejor le va, y las alteraciones donde hacen falta', () => {
    expect(keyOf({ root: 9, scale: 'minor' })).toBe(0);
    expect(keyOf({ root: 5, scale: 'major' })).toBe(-1);
    expect(keyOf({ root: 4, scale: 'phrygian' })).toBe(0);
    expect(spell(70, -1)).toEqual({ step: 'B', alter: -1, octave: 4 });
    expect(spell(68, 0)).toEqual({ step: 'G', alter: 1, octave: 4 });
    expect(spell(59, -6)).toEqual({ step: 'C', alter: -1, octave: 4 });
    expect(xml(song([[0, 4, 62], [4, 4, 66], [8, 4, 69], [12, 4, 73]]))).toContain('<fifths>2</fifths>');
    const doc = xml(song([[0, 4, 65], [4, 4, 66], [8, 4, 66], [12, 4, 65]], { key: { root: 0, scale: 'major' } }));
    expect(doc).toContain('<fifths>0</fifths>');
    expect(doc.match(/<accidental>\w+<\/accidental>/g)).toEqual(['<accidental>sharp</accidental>', '<accidental>natural</accidental>']);
  });

  test('en menor, la sensible de la dominante va con sostenido', () => {
    expect(spell(63, 0)).toEqual({ step: 'E', alter: -1, octave: 4 });
    expect(spell(63, 0, true)).toEqual({ step: 'D', alter: 1, octave: 4 });
    expect(notesOf(xml(song([[0, 2, 76], [2, 2, 75], [4, 2, 76], [6, 2, 71], [8, 8, 69]]))).slice(0, 2)).toEqual(['E5 8', 'D#5 8']);
  });

  test('las corcheas y las semicorcheas de un tiempo van unidas', () => {
    const doc = xml(song([[0, 2, 60], [2, 1, 62], [3, 1, 64], [4, 3, 65], [7, 1, 67], [8, 2, 69], [12, 4, 71]]));
    const beams = [...doc.matchAll(/<note>.*?<\/note>/gs)].map(([n]) => [...n.matchAll(/<beam number="(\d)">(.*?)</g)].map((m) => m[1] + m[2]).join());
    expect(beams).toEqual(['1begin', '1continue,2begin', '1end,2end', '1begin', '1end,2backward hook', '', '', '']);
  });

  test('compases, acordes escritos y secciones', () => {
    const doc = xml(song([[0, 12, 60], [12, 12, 62]], { markers: [
      { step: 0, kind: 'meter', name: '', beats: 6, unit: 8 }, { step: 0, kind: 'jump', name: 'Estrofa & más' }, { step: 0, kind: 'chord', name: 'Am7' }, { step: 12, kind: 'chord', name: 'Bbadd9' }] }));
    expect(doc).toContain('<beats>6</beats><beat-type>8</beat-type>');
    expect(notesOf(doc).slice(0, 2)).toEqual(['C4 h.', 'D4 h.']);
    checkBars(doc, 72);
    expect(doc).toContain('<rehearsal>Estrofa &amp; más</rehearsal>');
    expect(doc).toMatch(/<root-step>A<\/root-step><\/root><kind text="m7">minor-seventh<\/kind>/);
    expect(doc).toMatch(/<root-step>B<\/root-step><root-alter>-1<\/root-alter><\/root><kind[^>]*>major<\/kind><degree>/);
  });

  test('dos pentagramas para lo que va de un lado a otro del teclado, y clave de fa para lo grave', () => {
    const both = xml(song([[0, 16, 40], [0, 8, 72], [8, 8, 76]]));
    expect(both).toContain('<staves>2</staves>');
    expect(both).toContain('<staff>2</staff>');
    checkBars(both);
    expect(xml(song([[0, 16, 45]]))).toContain('<sign>F</sign>');
  });

  test('toda la batería, en una sola parte', () => {
    const p = defaultProject();
    p.patterns[0].notes = { 1: [[0, 0, 60, 0, 0.78, 0], [8, 0, 60, 0, 0.78, 0]], 2: [[4, 0, 60, 0, 0.78, 0]] };
    const doc = xml(p, p.patterns[0].id);
    expect(doc.match(/<score-part /g)).toHaveLength(1);
    expect(doc).toContain('<sign>percussion</sign>');
    expect(doc).toContain('<midi-unpitched>37</midi-unpitched>');
    checkBars(doc);
  });

  test('se escribe derecho lo que lleva swing, y nada si no hay notas', () => {
    expect(notesOf(xml(song([[0, 1, 60], [1, 1, 62], [2, 2, 64]], { swing: 0.6 }))).slice(0, 3)).toEqual(['C4 16', 'D4 16', 'E4 8']);
    expect(projectToScore(defaultProject(), 'x', 1)).toBeUndefined();
  });

  test('la letra de una voz, sílaba a sílaba', () => {
    const p = song([[0, 4, 60], [4, 4, 62], [8, 8, 64]]);
    const sung = ['ca', '-sa', 'sol'];
    p.patterns[0].notes![1] = p.patterns[0].notes![1].map((n, i) => [...n.slice(0, 6), 1, sung[i]] as unknown as PackedNote);
    const doc = xml(p);
    expect(doc.match(/<syllabic>\w+<\/syllabic><text>\w+<\/text>/g)).toEqual([
      '<syllabic>begin</syllabic><text>ca</text>', '<syllabic>end</syllabic><text>sa</text>', '<syllabic>single</syllabic><text>sol</text>']);
  });

  test('una guitarra lleva debajo su tablatura, muda, y al volver a abrirla no sale dos veces', () => {
    const p = song([[0, 8, 40], [0, 8, 47], [0, 8, 52], [8, 8, 64], [16, 4, 66]]);
    p.channels[0] = { ...p.channels[0], name: 'Guitarra', synth: { id: 'guitar', params: {} } as never };
    expect(hasTab(p)).toBe(true);
    expect(xml(p)).not.toContain('TAB');
    const doc = projectToScore(p, 'Prueba', undefined, 'es', TABLATURE)!;
    const tab = doc.slice(doc.indexOf('<part id="P2">'));
    expect(doc).toContain('<part-name>Guitarra (TAB)</part-name>');
    expect(tab).toContain('<clef><sign>TAB</sign><line>5</line></clef><staff-details><staff-lines>6</staff-lines><staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave>');
    expect([...tab.matchAll(/<string>(\d)<\/string><fret>(\d+)</g)].map(([, s, f]) => `${s}:${f}`)).toEqual(['6:0', '5:2', '4:2', '1:0', '1:2']);
    expect(tab).not.toContain('<accidental>');
    checkBars(doc);
    expect(readScore(doc).parts.map((x) => [x.name, x.notes.length])).toEqual([['Guitarra', 5]]);
  });

  test('con otra afinación y con cejilla, los trastes son otros y las notas, las mismas', () => {
    // Un la mayor tocado con la postura de sol: cejilla en el 2.
    const p = song([[0, 16, 45], [0, 16, 49], [0, 16, 52], [0, 16, 57], [0, 16, 61], [0, 16, 69]]);
    p.channels[0] = { ...p.channels[0], name: 'Guitarra', synth: { id: 'guitar', params: {} } as never };
    const tab = (how: Partial<Tablature>) => {
      const doc = projectToScore(p, 'x', undefined, 'es', { ...TABLATURE, ...how })!;
      return doc.slice(doc.indexOf('<part id="P2">'));
    };
    const frets = (doc: string) => [...doc.matchAll(/<string>(\d)<\/string><fret>(\d+)</g)].map(([, s, f]) => `${s}:${f}`);
    const capo = tab({ capo: 2 });
    expect(frets(capo)).toEqual(['6:3', '5:2', '4:0', '3:0', '2:0', '1:3']);
    expect(capo).toMatch(/<staff-tuning line="1"><tuning-step>E<\/tuning-step>.*<\/staff-tuning><capo>2<\/capo><\/staff-details>/);
    expect(notesOf(capo)).toEqual(notesOf(tab({})));
    const down = tab({ tuning: 'whole' });
    expect(down).toContain('<staff-tuning line="1"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave>');
    expect(down).not.toContain('<capo>');
    expect(notesOf(down)).toEqual(notesOf(capo));
  });

  test('la letra del karaoke va debajo de su melodía', () => {
    const doc = (more: Partial<ProjectState>, name = 'Piano') => {
      const p = song([[0, 4, 60], [4, 4, 64], [4, 4, 72], [8, 4, 62], [12, 4, 65]], { lyrics: [{ step: 0, text: 'Casa, sol' }], ...more });
      p.channels[0].name = name;
      return [...(xml(p) ?? '').matchAll(/<syllabic>(\w+)<\/syllabic><text>(.+?)<\/text>/g)].map(([, a, b]) => `${a} ${b}`);
    };
    expect(doc({})).toEqual([]);
    expect(doc({}, 'Voz')).toEqual(['begin Ca', 'end sa,', 'single sol']);
    const p = song([[0, 4, 60]]);
    const karaoke = { ...p.channels[0], id: 9, name: 'Karaoke', visual: { id: 'karaoke', params: { melody: 1 } } } as unknown as ProjectState['channels'][0];
    expect(doc({ channels: [p.channels[0], karaoke] })).toEqual(['begin Ca', 'end sa,', 'single sol']);
    // La guía suele estar callada: es lo que se canta.
    expect(doc({ channels: [{ ...p.channels[0], muted: true }, karaoke] })).toHaveLength(3);
    expect(doc({ channels: [{ ...p.channels[0], muted: true }, { ...p.channels[0], id: 2 }] }, 'Voz')).toEqual([]);
  });

  test('en todas las canciones de fábrica, cada figura dura lo que dice y cada compás está lleno', () => {
    const LONG: Record<string, number> = { whole: 96, half: 48, quarter: 24, eighth: 12, '16th': 6, '32nd': 3 };
    for (const id of DEMOS) {
      const doc = projectToScore(buildDemo(id, KIT), id)!;
      const wrong: string[] = [];
      for (const [m] of doc.matchAll(/<measure\b.*?<\/measure>/gs)) {
        let [at, most] = [0, 0];
        for (const [, tag, body] of m.matchAll(/<(note|backup|forward)\b[^>]*>(.*?)<\/\1>/gs)) {
          const long = Number(/<duration>(\d+)</.exec(body)![1]);
          const type = /<type>(.*?)</.exec(body)?.[1];
          if (type && LONG[type] * (body.includes('<dot/>') ? 1.5 : 1) * (body.includes('<time-modification>') ? 2 / 3 : 1) !== long) wrong.push(`${type} ${long}`);
          if (!body.includes('<chord/>')) at += tag === 'backup' ? -long : long;
          most = Math.max(most, at);
        }
        if (at < 0 || most % 24 !== 0) wrong.push(`compás ${most}`);
        if (m.split('tuplet type="start"').length !== m.split('tuplet type="stop"').length) wrong.push('corchete');
      }
      expect({ id, wrong }).toEqual({ id, wrong: [] });
    }
  }, 60000);
});
