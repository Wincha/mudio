import { describe, expect, test } from 'vitest';
import { zip } from '../../src/core/zip.ts';
import { midiToProject } from '../../src/core/midi/song.ts';
import { readProject, type ProjectState } from '../../src/core/project-state.ts';
import { projectToScore } from '../../src/core/score.ts';
import { readScore, readScoreFile } from '../../src/core/score-read.ts';
import { buildDemo } from '../../src/core/demos.ts';
import { createKit } from '../../src/core/kit.ts';

const note = (step: string, octave: number, duration: number, more = '') => `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration>${more}</note>`;
const words = (text: string, syllabic = 'single') => `<lyric><syllabic>${syllabic}</syllabic><text>${text}</text></lyric>`;
const score = (measures: string[], more = '') => `<?xml version="1.0"?><!DOCTYPE score-partwise PUBLIC "x" "y"><score-partwise version="3.1">${more}
<part-list><score-part id="P1"><part-name>Coro &amp; más</part-name><midi-instrument id="P1-I1"><midi-program>53</midi-program></midi-instrument></score-part></part-list>
<part id="P1">${measures.map((m, i) => `<measure number="${i + 1}">${i === 0 ? '<attributes><divisions>2</divisions><key><fifths>1</fifths><mode>minor</mode></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' : ''}${m}</measure>`).join('')}</part></score-partwise>`;
const brief = (doc: string) => readScore(doc).parts.map((p) => p.notes.map((n) => [n.start, n.length, n.note]));

describe('leer una partitura', () => {
  test('título, autor, tonalidad, tempo, notas, acordes y silencios', () => {
    const f = readScore(score([`<direction><sound tempo="96"/></direction>${note('C', 4, 2)}${note('E', 4, 2).replace('<note>', '<note><chord/>')}<note><rest/><duration>2</duration></note>${note('G', 4, 4)}`],
      '<work><work-title>Mi canción</work-title></work><identification><creator type="composer">Ana</creator></identification>'));
    expect(f).toMatchObject({ title: 'Mi canción', author: 'Ana', key: { root: 4, scale: 'minor' }, tempos: [{ step: 0, bpm: 96 }], meters: [{ step: 0, beats: 4, unit: 4 }] });
    expect(f.parts[0]).toMatchObject({ name: 'Coro & más', program: 52 });
    expect(f.parts[0].notes.map((n) => [n.start, n.length, n.note])).toEqual([[0, 4, 60], [0, 4, 64], [8, 8, 67]]);
  });

  test('el nombre, en una línea, y si solo es un número, con su instrumento', () => {
    const named = (name: string) => readScore(score([note('C', 4, 8)]).replace('<part-name>Coro &amp; más</part-name>', name)).parts[0].name;
    expect(named('<part-name>Horns\nin F</part-name>')).toBe('Horns in F');
    expect(named('<part-name>1\n2</part-name><score-instrument id="P1-I1"><instrument-name>Horn</instrument-name></score-instrument>')).toBe('Horn 1 2');
  });

  test('ligaduras entre compases, varias voces y lo transportado', () => {
    expect(brief(score([`${note('C', 5, 6)}${note('A', 4, 2, '<tie type="start"/>')}<backup><duration>8</duration></backup>${note('C', 3, 8, '<voice>2</voice>')}`, `${note('A', 4, 4, '<tie type="stop"/>')}${note('B', 4, 4)}`])))
      .toEqual([[[0, 16, 48], [0, 12, 72], [12, 12, 69], [24, 8, 71]]]);
    expect(brief(score([note('D', 5, 8)]).replace('</time>', '</time><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>'))).toEqual([[[0, 16, 72]]]);
  });

  test('las repeticiones, con sus casillas, se tocan seguidas', () => {
    const doc = score([
      `<barline location="left"><repeat direction="forward"/></barline>${note('C', 4, 8)}`,
      `<barline location="left"><ending number="1" type="start"/></barline>${note('D', 4, 8)}<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>`,
      `<barline location="left"><ending number="2" type="start"/></barline>${note('E', 4, 8)}<barline location="right"><ending number="2" type="stop"/></barline>`,
      note('F', 4, 8),
    ]);
    expect(readScore(doc).parts[0].notes.map((n) => n.note)).toEqual([60, 62, 60, 64, 65]);
  });

  test('da capo al fine', () => {
    const doc = score([note('C', 4, 8), `${note('D', 4, 8)}<direction><sound fine="yes"/></direction>`, `${note('E', 4, 8)}<direction><sound dacapo="yes"/></direction>`]);
    expect(readScore(doc).parts[0].notes.map((n) => n.note)).toEqual([60, 62, 64, 60, 62]);
  });

  test('una anacrusa es un compás más corto', () => {
    const f = readScore(score([note('G', 4, 2), note('C', 5, 8)]).replace('number="1"', 'number="0" implicit="yes"'));
    expect(f.parts[0].notes.map((n) => n.start)).toEqual([0, 4]);
    expect(f.meters).toEqual([{ step: 0, beats: 1, unit: 4 }, { step: 4, beats: 4, unit: 4 }]);
  });

  test('con letra, canta: una voz por línea, y la vocal se sostiene', () => {
    const f = readScore(score([`${note('C', 5, 2, words('can', 'begin'))}${note('D', 5, 2)}${note('E', 5, 4, words('tar', 'end'))}<backup><duration>8</duration></backup>${note('C', 4, 8, `<voice>2</voice>${words('sol')}`)}`]));
    expect(f.parts.map((p) => p.name)).toEqual(['Coro & más 1', 'Coro & más 2']);
    const p = readProject(JSON.parse(JSON.stringify(midiToProject(f, 'x', 'en'))));
    expect(p.channels.map((c) => c.synth?.id)).toEqual(['voice', 'voice']);
    expect(p.channels[0].synth!.params.language).toBe(7);
    expect(p.patterns[0].notes[1].map((n) => n[7])).toEqual(['can', expect.stringMatching(/^-.+~$/), '-tar']);
  });

  test('al repetir se canta la segunda estrofa, y si no la hay, la misma', () => {
    const verses = (...texts: string[]) => texts.map((s, i) => words(s).replace('<lyric>', `<lyric number="${i + 1}">`)).join('');
    const doc = score([`${note('C', 5, 4, verses('sol', 'luz'))}${note('D', 5, 4, verses('mar'))}`, `${note('E', 5, 8, verses('fin'))}<barline><repeat direction="backward"/></barline>`]);
    expect(readScore(doc).parts[0].notes.map((n) => n.text)).toEqual(['sol', 'mar', 'fin', 'luz', undefined, 'fin']);
  });

  test('acordes escritos y secciones, a la regla', () => {
    const f = readScore(score([`<direction><direction-type><rehearsal>A</rehearsal></direction-type></direction><harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind>minor-seventh</kind></harmony>${note('C', 4, 8)}`]));
    expect(f.markers).toEqual([{ step: 0, kind: 'jump', name: 'A' }, { step: 0, kind: 'chord', name: 'Bbm7' }]);
  });

  test('lo que no es una partitura con notas, lo dice', () => {
    for (const bad of ['', 'hola', '<html><body>x</body></html>', '<score-partwise><part-list/></score-partwise>', score(['<note><rest/><duration>8</duration></note>'])]) expect(() => readScore(bad)).toThrow();
  });

  test('comprimida (.mxl) y en UTF-16', async () => {
    const doc = score([note('C', 4, 8)]);
    const put = (name: string, text: string) => ({ name, bytes: new TextEncoder().encode(text) });
    const packed = await zip([put('META-INF/container.xml', '<container><rootfiles><rootfile full-path="a/b.xml"/></rootfiles></container>'), put('a/b.xml', doc)]);
    expect((await readScoreFile(new Uint8Array(await packed.arrayBuffer()))).parts[0].notes).toHaveLength(1);
    const wide = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Uint16Array.from(doc, (c) => c.charCodeAt(0)).buffer)]);
    expect((await readScoreFile(wide)).parts[0].notes).toHaveLength(1);
  });

  test('ida y vuelta: lo que escribe mudio, lo lee igual', () => {
    const demo: ProjectState = buildDemo('elise', createKit().map((k) => k.name));
    const once = projectToScore(demo, 'x')!;
    const back = midiToProject(readScore(once), 'x');
    const twice = projectToScore(back, 'x')!;
    const pitches = (doc: string) => [...doc.matchAll(/<note><(?:chord\/><)?pitch>.*?<\/pitch>/g)].length;
    expect(pitches(twice)).toBe(pitches(once));
    expect(twice.match(/<measure /g)!.length / twice.match(/<part /g)!.length).toBe(once.match(/<measure /g)!.length / once.match(/<part /g)!.length);
  });
});
