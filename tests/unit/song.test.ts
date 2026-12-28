import { expect, test } from 'vitest';
import { Song, STRAIGHT, type Player } from '../../src/core/song.ts';
import { stepNote } from '../../src/core/notes.ts';
import { NO_NOTE_FX } from '../../src/core/note-fx.ts';
import { channelTarget, mainTarget } from '../../src/core/automation.ts';
import { eventsIn, STRIDE, type Sequence } from '../../src/core/step-sequencer.ts';

function player(): Player & { sequence: Sequence; on(...steps: number[]): void } {
  return {
    notes: [],
    length: 16,
    sequence: { events: new Float64Array(), length: 0, offset: 0 },
    onNotesChange: () => {},
    showNotes(notes) { this.notes = notes; },
    setSequence(sequence) { this.sequence = sequence; },
    on(...steps) {
      this.notes.push(...steps.map(stepNote));
      this.onNotesChange();
    },
  };
}

/** Pasos que tocará el canal, y lo que dura la vuelta. */
const heard = (p: { sequence: Sequence }) =>
  [[...p.sequence.events].filter((_, i) => i % STRIDE === 0), p.sequence.length];

function song() {
  const s = new Song();
  const [kick, hat] = [player(), player()];
  s.addChannel(kick);
  s.addChannel(hat);
  return { s, kick, hat };
}

test('cada patrón tiene sus pasos, y suena el elegido', () => {
  const { s, kick, hat } = song();
  kick.on(0, 4);
  hat.on(20);
  expect([heard(kick), heard(hat)]).toEqual([[[0, 4], 32], [[20], 32]]);
  const [first] = s.patterns;
  s.select(s.addPattern());
  expect([heard(kick), heard(hat)]).toEqual([[[], 16], [[], 16]]);
  kick.on(8);
  s.select(first);
  expect(heard(kick)).toEqual([[0, 4], 32]);
  expect(kick.notes.map((n) => n.start)).toEqual([0, 4]);
  expect(s.patterns.map((p) => p.id)).toEqual([1, 2]);
});

test('el modo canción junta los clips de cada patrón en su sitio', () => {
  const { s, kick, hat } = song();
  kick.on(0);
  const [a] = s.patterns;
  const b = s.addPattern();
  s.select(b);
  hat.on(2);
  s.place(a, 0, 0);
  s.place(b, 1, 16);
  s.place(a, 0, 36);
  s.mode = 'song';
  // La canción acaba en el compás donde termina el último clip.
  expect([heard(kick), heard(hat)]).toEqual([[[0, 36], 64], [[18], 64]]);
  // Editar un patrón se oye en todos sus clips.
  s.select(a);
  kick.on(8);
  expect(heard(kick)).toEqual([[0, 8, 36, 44], 64]);
  s.mode = 'pattern';
  expect(heard(kick)).toEqual([[0, 8], 16]);
});

test('clips recortados, encima uno de otro y en pistas apagadas', () => {
  const { s, kick } = song();
  kick.on(0, 8);
  const [a] = s.patterns;
  const clip = s.place(a, 0, 0);
  s.mode = 'song';
  s.change(clip, { length: 4 });
  expect(heard(kick)).toEqual([[0], 16]);
  const other = s.place(a, 1, 0);
  // Dos clips a la vez son dos golpes.
  expect(heard(kick)).toEqual([[0, 0, 8], 16]);
  s.toggleTrack(1);
  expect(heard(kick)).toEqual([[0], 16]);
  s.toggleTrack(1);
  s.removeClip(clip);
  s.change(other, { start: 20, track: 3 });
  expect(heard(kick)).toEqual([[20, 28], 48]);
});

test('clonar y eliminar patrones; siempre queda uno', () => {
  const { s, kick } = song();
  kick.on(3);
  const [a] = s.patterns;
  const copy = s.clonePattern(a);
  s.select(copy);
  kick.on(5);
  expect(heard(kick)).toEqual([[3, 5], 16]);
  s.place(copy, 0, 0);
  s.removePattern(copy);
  expect(s.clips).toEqual([]);
  expect([s.current, heard(kick)]).toEqual([a, [[3], 16]]);
  s.removePattern(a);
  expect(s.patterns).toEqual([a]);
});

test('si la duración cambia mientras suena, no salta a otro compás', () => {
  const { s, kick } = song();
  kick.on(0);
  // Segunda vuelta de un compás: paso 4 del patrón.
  s.position = () => 20;
  expect(s.indexAt(20)).toBe(4);
  kick.on(40);
  expect(kick.sequence).toMatchObject({ offset: 16 });
  expect([s.length, s.indexAt(20), s.indexAt(56)]).toEqual([48, 4, 40]);
  s.rewind();
  expect(kick.sequence.offset).toBe(0);
});

test('un canal eliminado deja de contar en la duración', () => {
  const { s, kick, hat } = song();
  kick.on(0);
  hat.on(100);
  expect(s.length).toBe(112);
  s.removeChannel(hat);
  expect(heard(kick)).toEqual([[0], 16]);
});

test('un clip recortado corta la nota que lo cruza, y cada nota lleva sus valores', () => {
  const { s, kick } = song();
  kick.notes.push({ start: 2, length: 8, note: 64, fine: 50, velocity: 0.39, pan: 0.5 });
  kick.onNotesChange();
  s.place(s.current, 0, 16);
  s.change(s.clips[0], { length: 6 });
  s.mode = 'song';
  expect([...kick.sequence.events]).toEqual([18, 4, 64.5, 0.5, 0.5, 1, 0, 0]);
  // El clon tiene sus propias notas.
  const copy = s.clonePattern(s.current);
  copy.notes.get(kick)![0].note = 40;
  expect(kick.notes[0].note).toBe(64);
});

test('sin repetir, lo que suena es una sola vuelta', () => {
  const { s, kick } = song();
  kick.on(0, 4);
  s.loops = false;
  s.rewind();
  const seen: number[] = [];
  eventsIn(kick.sequence, 0, 5000, (step) => seen.push(step));
  expect(seen).toEqual([0, 4]);
  expect(s.length).toBe(16);
});

/** Inicio y duración de lo que tocará el canal. */
const timed = (p: { sequence: Sequence }) =>
  [...p.sequence.events].flatMap((x, i) => (i % STRIDE < 2 ? [Math.round(x * 1000) / 1000] : []));

test('el swing retrasa los pasos pares de cada pareja, según lo que reciba cada canal', () => {
  const { s, kick, hat } = song();
  kick.on(0, 1, 2, 3);
  hat.on(1, 3);
  hat.time = { swing: 0.5, shift: 0 };
  expect(timed(kick)).toEqual([0, 0, 1, 0, 2, 0, 3, 0]);
  s.swing = 1;
  // Al máximo, medio paso; el que recibe la mitad, un cuarto.
  expect(timed(kick)).toEqual([0, 0, 1.5, 0, 2, 0, 3.5, 0]);
  expect(timed(hat)).toEqual([1.25, 0, 3.25, 0]);
  // Lo que no cae justo en un paso no se mueve.
  kick.notes.push({ ...kick.notes[0], start: 0.5 });
  kick.onNotesChange();
  expect(timed(kick)).toContain(0.5);
});

test('shift retrasa todo el canal, y lo que se sale de la vuelta entra por el principio', () => {
  const { kick } = song();
  kick.on(0, 15);
  kick.time = { swing: 1, shift: 0.5 };
  kick.onNotesChange();
  expect(timed(kick)).toEqual([0.5, 0, 15.5, 0]);
  kick.time = { swing: 1, shift: 1 };
  kick.onNotesChange();
  expect(timed(kick)).toEqual([0, 0, 1, 0]);
});

test('gate acorta las notas largas, y da duración a los pasos', () => {
  const { kick } = song();
  kick.notes.push({ ...kick.notes[0] ?? { note: 60, fine: 0, velocity: 0.78, pan: 0 }, start: 0, length: 4 }, { start: 4, length: 0.25, note: 60, fine: 0, velocity: 0.78, pan: 0 });
  kick.on(8);
  kick.time = { swing: 1, shift: 0, gate: 0.5 };
  kick.onNotesChange();
  expect(timed(kick)).toEqual([0, 0.5, 4, 0.25, 8, 0.5]);
  // Un gate de más de un paso no alarga los pasos: siguen sonando lo suyo.
  kick.time = { swing: 1, shift: 0, gate: 2 };
  kick.onNotesChange();
  expect(timed(kick)).toEqual([0, 2, 4, 0.25, 8, 0]);
});

test('en la canción, el swing va por los pasos de la canción', () => {
  const { s, kick } = song();
  kick.on(0, 1);
  s.swing = 1;
  s.mode = 'song';
  s.clips.push({ pattern: s.current, track: 0, start: 1 });
  s.edited();
  // El clip empieza en un paso impar: su primer paso es el que se retrasa.
  expect(timed(kick).filter((_, i) => i % 2 === 0)).toEqual([1.5, 2]);
});

test('el arpegiador y el eco de un canal se aplican al compilar, antes del swing', () => {
  const { s, kick } = song();
  kick.notes.push(...[60, 64, 67].map((note) => ({ start: 0, length: 4, note, fine: 0, velocity: 0.78, pan: 0 })));
  kick.noteFx = { ...NO_NOTE_FX, arp: { ...NO_NOTE_FX.arp, mode: 'up', time: 1, gate: 0.5 } };
  kick.onNotesChange();
  expect(timed(kick)).toEqual([0, 0.5, 1, 0.5, 2, 0.5, 3, 0.5]);
  expect([...kick.sequence.events].filter((_, i) => i % STRIDE === 2)).toEqual([60, 64, 67, 60]);
  s.swing = 1;
  expect(timed(kick).filter((_, i) => i % 2 === 0)).toEqual([0, 1.5, 2, 3.5]);
  kick.noteFx = { ...NO_NOTE_FX, echo: { ...NO_NOTE_FX.echo, count: 1, time: 8 } };
  kick.onNotesChange();
  expect(timed(kick).filter((_, i) => i % 2 === 0)).toEqual([0, 0, 0, 8, 8, 8]);
});

test('en la canción, el eco y el retraso que pasan del final no suenan al principio; en un patrón o un bucle dan la vuelta', () => {
  const { s, kick } = song();
  Object.assign(kick, { id: 1 });
  kick.notes.push({ start: 14, length: 1, note: 60, fine: 0, velocity: 0.78, pan: 0 });
  kick.noteFx = { ...NO_NOTE_FX, echo: { ...NO_NOTE_FX.echo, count: 1, time: 4 } };
  kick.onNotesChange();
  const starts = () => timed(kick).filter((_, i) => i % 2 === 0);
  expect(starts()).toEqual([2, 14]);
  s.place(s.current, 0, 0);
  s.mode = 'song';
  s.rewind();
  expect(starts()).toEqual([14]);
  kick.noteFx = NO_NOTE_FX;
  kick.time = { ...STRAIGHT, shift: 2 };
  s.rewind();
  expect(starts()).toEqual([]);
  // Exportada para que dé vueltas, el final va al principio.
  s.useLoop = false;
  s.rewind();
  expect(starts()).toEqual([0]);
});

test('el swing grabado y los mandos de tiempo grabados de un canal se aplican nota a nota', () => {
  const { s, kick, hat } = song();
  Object.assign(kick, { id: 1 });
  Object.assign(hat, { id: 2 });
  kick.on(1, 3, 5, 7);
  hat.on(0, 4);
  // El swing de la canción sube a tope a mitad del patrón, y el hat se retrasa medio paso desde ahí.
  s.current.lanes.set(mainTarget('swing'), [[0, 0], [4, 1]]);
  s.current.lanes.set(channelTarget(2, 'time.shift'), [[0, 0], [4, 0.5]]);
  s.edited();
  const starts = (p: { sequence: Sequence }) => timed(p).filter((_, i) => i % 2 === 0);
  expect(starts(kick)).toEqual([1, 3, 5.5, 7.5]);
  expect(starts(hat)).toEqual([0, 4.5]);
  // Mientras se tiene en la mano, vale el que tiene puesto.
  s.suspend(mainTarget('swing'), true);
  expect(starts(kick)).toEqual([1, 3, 5, 7]);
});

test('el arpegio y el eco grabados cambian desde su paso', () => {
  const { s, kick } = song();
  Object.assign(kick, { id: 1 });
  kick.on(0, 8);
  // De ningún eco a uno, a 3 pasos.
  s.current.lanes.set(channelTarget(1, 'echo.count'), [[0, 0], [8, 0.1]]);
  s.edited();
  expect(timed(kick).filter((_, i) => i % 2 === 0)).toEqual([0, 8, 11]);
  s.current.lanes.clear();
  kick.notes.splice(0, Infinity, ...[60, 64].map((note) => ({ start: 0, length: 4, note, fine: 0, velocity: 0.78, pan: 0 })));
  kick.noteFx = { ...NO_NOTE_FX, arp: { ...NO_NOTE_FX.arp, mode: 'up', time: 1, gate: 0.5 } };
  // De un paso a medio desde el segundo: son los puestos 6 y 4 de los 12 tiempos.
  s.current.lanes.set(channelTarget(1, 'arp.time'), [[0, 6 / 11], [2, 4 / 11]]);
  s.edited();
  expect(timed(kick).filter((_, i) => i % 2 === 0)).toEqual([0, 1, 2, 2.5, 3, 3.5]);
});

test('un patrón con duración fija la usa: lo que pasa de ella no suena, y su clip dura eso', () => {
  const { s, kick } = song();
  kick.notes.push({ ...stepNote(0) }, { start: 10, length: 4, note: 60, fine: 0, velocity: 0.78, pan: 0 }, { ...stepNote(14) });
  kick.onNotesChange();
  expect(s.patternLength(s.current)).toBe(16);
  s.setLength(s.current, 12);
  expect(s.current.length).toBe(12);
  expect(s.patternLength(s.current)).toBe(12);
  // La nota que se sale se corta donde acaba el patrón; el paso de después no suena.
  expect(heard(kick)).toEqual([[0, 10], 12]);
  expect(timed(kick)).toEqual([0, 0, 10, 2]);
  // Una más corta que lo que hay también vale: es lo que se ha pedido.
  s.setLength(s.current, 4);
  expect(heard(kick)).toEqual([[0], 4]);
  const clip = s.place(s.current, 0, 0);
  expect(s.clipLength(clip)).toBe(4);
  expect(s.clonePattern(s.current).length).toBe(4);
  s.setLength(s.current, undefined);
  expect(s.patternLength(s.current)).toBe(16);
});

test('un clip silenciado no suena; cortado en dos, el segundo empieza dentro del patrón', () => {
  const { s, kick } = song();
  kick.on(0, 4, 8, 12);
  const clip = s.place(s.current, 0, 0);
  s.mode = 'song';
  s.change(clip, { muted: true });
  expect(heard(kick)).toEqual([[], 16]);
  s.change(clip, { muted: false });
  // Cortado en el paso 6: el segundo trozo sigue por el 6 del patrón y suena igual.
  const rest = s.split(clip, 6)!;
  expect([clip.start, s.clipLength(clip), rest.start, rest.offset, s.clipLength(rest), rest.track]).toEqual([0, 6, 6, 6, 10, 0]);
  expect(heard(kick)).toEqual([[0, 4, 8, 12], 16]);
  // Lo suyo va con él al moverlo; cada trozo se silencia aparte.
  s.change(rest, { start: 32 });
  expect(heard(kick)).toEqual([[0, 4, 34, 38], 48]);
  s.change(clip, { muted: true });
  expect(heard(kick)).toEqual([[34, 38], 48]);
  // Cortar otra vez un trozo suma lo que ya llevaba dentro.
  const last = s.split(rest, 36)!;
  expect([s.clipLength(rest), last.start, last.offset, s.clipLength(last)]).toEqual([4, 36, 10, 6]);
  expect(heard(kick)).toEqual([[34, 38], 48]);
  // En un borde o fuera del clip no se corta nada.
  expect(s.split(rest, 32)).toBeUndefined();
  expect(s.split(rest, 36)).toBeUndefined();
  expect(s.split(rest, 50)).toBeUndefined();
  expect(s.clips).toHaveLength(3);
});

test('las notas que empiezan antes del trozo no suenan en él, y los mandos del patrón se mueven con su parte', () => {
  const { s, kick } = song();
  kick.notes.push({ start: 4, length: 6, note: 60, fine: 0, velocity: 0.78, pan: 0 });
  kick.onNotesChange();
  s.current.lanes.set('kick.volume', [[0, 0], [8, 1]]);
  let moves = new Map();
  s.onAutomation = (lanes) => { moves = lanes; };
  const clip = s.place(s.current, 0, 0);
  s.mode = 'song';
  const rest = s.split(clip, 8)!;
  s.change(rest, { start: 16 });
  // La nota se corta al final del primer trozo y no vuelve a empezar en el segundo.
  expect(timed(kick)).toEqual([4, 4]);
  expect(moves.get('kick.volume')).toEqual([[0, 0], [16, 1]]);
});

test('cada pista del playlist puede tener nombre y color', () => {
  const { s } = song();
  s.nameTrack(2, { name: 'Bajos', color: '#336699' });
  s.nameTrack(5, { name: 'Voces' });
  expect([...s.tracks]).toEqual([[2, { name: 'Bajos', color: '#336699' }], [5, { name: 'Voces' }]]);
  // Sin nombre ni color, vuelve a ser una pista cualquiera.
  s.nameTrack(5, { name: '' });
  expect([...s.tracks.keys()]).toEqual([2]);
});

test('un canal que recibe las notas de otro las toca además de las suyas, con su propio tiempo', () => {
  const { s, kick, hat } = song();
  kick.id = 7;
  kick.on(0, 4);
  hat.receives = 7;
  hat.on(2);
  expect([heard(kick)[0], heard(hat)[0]]).toEqual([[0, 4], [0, 2, 4]]);
  hat.time = { swing: 1, shift: 0.5 };
  kick.on(8);
  expect(heard(hat)[0]).toEqual([0.5, 2.5, 4.5, 8.5]);
  // En la canción, igual. Y si el otro recibe de él, cada uno toca solo lo escrito: no dan vueltas.
  hat.id = 8;
  kick.receives = 8;
  s.place(s.patterns[0], 0, 16);
  s.mode = 'song';
  expect(heard(kick)[0]).toEqual([16, 18, 20, 24]);
  expect(heard(hat)[0]).toEqual([16.5, 18.5, 20.5, 24.5]);
  // Uno que ya no está, o él mismo, no añade nada.
  hat.receives = 99;
  kick.receives = 7;
  s.rewind();
  expect([heard(kick)[0], heard(hat)[0]]).toEqual([[16, 20, 24], [18.5]]);
});

test('hacer único un clip: su patrón se copia, y los demás clips siguen con el de antes', () => {
  const { s, kick } = song();
  kick.on(0);
  const [a] = s.patterns;
  const [first, second, third] = [s.place(a, 0, 0), s.place(a, 0, 16), s.place(a, 0, 32)];
  s.mode = 'song';
  const made = s.makeUnique([second, third]);
  expect(made[0].pattern).not.toBe(a);
  // Los dos elegidos comparten la copia, y siguen en su sitio.
  expect(made[1].pattern).toBe(made[0].pattern);
  expect(s.clips.map((c) => [c.start, c.pattern === a])).toEqual([[0, true], [16, false], [32, false]]);
  s.select(made[0].pattern!);
  kick.on(4);
  expect(heard(kick)[0]).toEqual([0, 16, 20, 32, 36]);
  // Ya son solo suyos: no hay nada que copiar.
  expect(s.makeUnique(made)).toEqual(made);
  expect(s.patterns).toHaveLength(2);
  expect(first.pattern).toBe(a);
});

test('partir un patrón por canales suena igual, con uno por canal', () => {
  const { s, kick, hat } = song();
  kick.on(0);
  hat.on(2, 20);
  const [a] = s.patterns;
  s.place(a, 0, 0);
  s.place(a, 0, 32);
  s.place(s.addPattern(), 1, 32);
  s.mode = 'song';
  const before = [heard(kick), heard(hat)];
  const made = s.splitByChannel(a, () => ({ name: 'Hat' }));
  expect(made.map((p) => p.name)).toEqual(['Hat']);
  expect([heard(kick), heard(hat)]).toEqual(before);
  // Debajo del suyo, donde quepa.
  expect(s.clips.filter((c) => c.pattern === made[0]).map((c) => [c.track, c.start, c.length])).toEqual([[1, 0, 32], [2, 32, 32]]);
  expect(hat.notes).toEqual([]);
  expect(s.splitByChannel(a, () => ({ name: '' }))).toEqual([]);
});

/** Una canción de 64 pasos con un patrón que toca los pasos 0 y 8 de cada compás, y un mando que se mueve. */
function long() {
  const { s, kick } = song();
  kick.on(0, 8);
  const [a] = s.patterns;
  for (const start of [0, 16, 32, 48]) s.place(a, 0, start);
  s.mode = 'song';
  s.lanes.set(mainTarget('volume'), [[0, 1], [20, 0.5], [40, 0.25]]);
  s.markers = [{ step: 16, kind: 'chord', name: 'Am' }, { step: 48, kind: 'jump', name: 'Final' }];
  return { s, kick };
}

test('con un tramo elegido, la canción suena en bucle dentro de él', () => {
  const { s, kick } = long();
  s.range = [16, 32];
  expect(heard(kick)).toEqual([[0, 8], 16]);
  expect(s.indexAt(20)).toBe(20);
  expect(s.indexAt(36)).toBe(20);
  // Al revés o vacío no es un tramo, y con otra disposición se olvida.
  s.range = [8, 8];
  expect(s.range).toBeUndefined();
  s.range = [16, 32];
  s.addArrangement();
  expect(s.range).toBeUndefined();
});

test('meter y quitar tiempo mueve lo de después y deja lo demás como estaba', () => {
  const { s, kick } = long();
  s.insertTime(24, 16);
  // El clip que lo cruzaba se parte.
  expect(heard(kick)[0]).toEqual([0, 8, 16, 40, 48, 56, 64, 72]);
  expect(s.lanes.get(mainTarget('volume'))).toEqual([[0, 1], [20, 0.5], [56, 0.25]]);
  expect(s.markers.map((m) => [m.name, m.step])).toEqual([['Am', 16], ['Final', 64]]);
  s.removeTime(24, 40);
  expect(heard(kick)[0]).toEqual([0, 8, 16, 24, 32, 40, 48, 56]);
  expect(s.markers.map((m) => m.step)).toEqual([16, 48]);
  // Al quitar donde cambiaba algo, sigue como estaría al llegar ahí.
  s.removeTime(16, 48);
  expect(heard(kick)[0]).toEqual([0, 8, 16, 24]);
  expect(s.lanes.get(mainTarget('volume'))).toEqual([[0, 1], [16, 0.25]]);
  expect(s.markers.map((m) => [m.name, m.step])).toEqual([['Final', 16], ['Am', 16]]);
});

test('repetir un tramo lo copia entero detrás, con sus mandos', () => {
  const { s, kick } = long();
  s.duplicateTime(16, 32);
  expect(heard(kick)[0]).toEqual([0, 8, 16, 24, 32, 40, 48, 56, 64, 72]);
  expect(s.lanes.get(mainTarget('volume'))).toEqual([[0, 1], [20, 0.5], [32, 1], [36, 0.5], [56, 0.25]]);
  expect(s.markers.map((m) => [m.name, m.step])).toEqual([['Am', 16], ['Am', 32], ['Final', 64]]);
});

test('un clip estirado más allá de su patrón lo repite; sin repetir, el resto queda en silencio', () => {
  const { s, kick } = song();
  kick.on(0, 6);
  const [a] = s.patterns;
  const clip = s.place(a, 0, 0);
  s.mode = 'song';
  s.resize(clip, 40);
  s.edited();
  expect(clip.repeats).toBe(true);
  expect(heard(kick)).toEqual([[0, 6, 16, 22, 32, 38], 48]);
  // Quitarlo a mano vale aunque se siga estirando.
  s.change(clip, { repeats: undefined });
  expect(heard(kick)).toEqual([[0, 6], 48]);
  s.resize(clip, 48);
  s.edited();
  expect(heard(kick)).toEqual([[0, 6], 48]);
  // Al volver a lo que dura, sigue al patrón.
  s.resize(clip, 16);
  expect([clip.length, clip.repeats]).toEqual([undefined, undefined]);
  s.resize(clip, 8);
  expect([clip.length, clip.repeats]).toEqual([8, undefined]);
});

test('un clip repetido se corta por cualquier vuelta y suena igual', () => {
  const { s, kick } = song();
  kick.on(0, 6);
  const clip = s.place(s.patterns[0], 0, 0);
  s.mode = 'song';
  s.resize(clip, 48);
  s.edited();
  const before = heard(kick);
  const rest = s.split(clip, 20)!;
  expect(rest).toMatchObject({ start: 20, offset: 4, length: 28, repeats: true });
  expect(heard(kick)).toEqual(before);
  s.split(rest, 36);
  expect(heard(kick)).toEqual(before);
});

test('lo que mueve un patrón, y una curva, también se repiten', () => {
  const { s } = song();
  const [a] = s.patterns;
  a.lanes.set('main.volume', [[4, 0.5]]);
  const clip = s.place(a, 0, 0);
  s.mode = 'song';
  const moves: [number, number][][] = [];
  s.onAutomation = (lanes) => { moves.push([...lanes.get('main.volume') ?? []] as [number, number][]); };
  s.resize(clip, 48);
  s.edited();
  expect(moves.at(-1)).toEqual([[4, 0.5], [20, 0.5], [36, 0.5]]);
  // Una curva estirada se queda donde acaba: solo se repite si se le pide.
  a.lanes.clear();
  a.length = 16;
  a.curve = { target: 'main.volume', points: [[0, 0], [1, 1]] };
  delete clip.length;
  delete clip.repeats;
  s.resize(clip, 32);
  s.edited();
  expect(clip.repeats).toBeUndefined();
  const last = () => moves.at(-1)!.filter(([step]) => step > 16.5 && step < 31).map(([, value]) => value);
  expect(last()).toEqual([]);
  s.change(clip, { repeats: true });
  expect(Math.min(...last())).toBeLessThan(0.1);
  expect(Math.max(...last())).toBeGreaterThan(0.85);
});

test('la vuelta en la que se graba manda sobre todo, y llega más allá de lo que hay', () => {
  const { s } = long();
  s.range = [16, 32];
  s.takeLap = [0, 256];
  expect([s.loopStart, s.length]).toEqual([0, 256]);
  expect(s.takeLoop(0)).toMatchObject({ start: 0, end: 256 });
  s.takeLap = undefined;
  expect([s.loopStart, s.length]).toEqual([16, 16]);
});

test('dice en qué clips empieza algo entre dos pasos, para encenderlos', () => {
  const { s, kick, hat } = song();
  kick.on(0, 4);
  const first = s.current;
  const second = s.addPattern();
  s.select(second);
  hat.on(2);
  const a = s.place(first, 0, 0);
  const b = s.place(second, 1, 0);
  const far = s.place(first, 2, 16);
  expect(s.struck(0, 1)).toEqual([a]);
  expect(s.struck(1, 5)).toEqual([a, b]);
  expect(s.struck(5, 16)).toEqual([]);
  expect(s.struck(19.9, 20.1)).toEqual([far]);
  // Lo que no se oye no se enciende.
  expect(s.struck(1, 5, (p) => p !== hat)).toEqual([a]);
  a.muted = true;
  s.edited();
  expect(s.struck(1, 5)).toEqual([b]);
  // Repetido, en cada vuelta; y lo que se añade después, también.
  far.length = 48;
  far.repeats = true;
  s.edited();
  expect(s.struck(48, 49)).toEqual([far]);
  s.select(first);
  kick.on(9);
  expect(s.struck(57, 58)).toEqual([far]);
});
