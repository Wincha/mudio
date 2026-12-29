import { formatLrc, lyricsAt, mark, mergeText, parseLrc, unmark, type Cursor, type LyricLine } from '../core/lyrics.ts';
import type { ProjectInfo } from '../core/project-state.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Hint } from './channel-controls.ts';
import { pickAny, saveAs, type FileKind } from './files.ts';
import { showError } from './hint.ts';

const LRC: FileKind = { name: () => 'LRC', extension: '.lrc', type: 'text/plain' };

export interface LyricsHost {
  get(): readonly LyricLine[];
  /** Cada cambio es un paso del historial. */
  set(lines: LyricLine[]): void;
  /** Avisa cuando cambia desde fuera: otro proyecto, deshacer… Devuelve cómo dejar de escuchar. */
  onChange(listener: () => void): () => void;
  /** El paso de la canción que se oye; parada, donde empezará. */
  step(): number;
  playing(): boolean;
  /** Toca la canción desde donde empieza. */
  play(): void;
  seek(step: number): void;
  /** Segundos de la canción en ese paso, con sus cambios de tempo, y al revés. */
  secondsOf(step: number): number;
  stepOf(seconds: number): number;
  /** La letra de lo que cantan los canales de voz, con sus tiempos. Sin ninguno que cante, ninguna línea. */
  sung(): LyricLine[];
  /** La letra con los acordes de la canción encima. */
  sheet(): void;
  info(): ProjectInfo;
  name(): string;
}

/** Donde se escribe la letra y se coloca en la canción, línea a línea o palabra a palabra. */
export function createLyricsEditor(host: LyricsHost, hint: Hint): { el: HTMLElement; destroy(): void } {
  const el = document.createElement('div');
  el.className = 'lyrics';
  let at: Cursor = { line: 0, word: 0 };
  let byWord = false;

  const key = (label: Key, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'key';
    tag(b, 'text', label);
    b.onclick = run;
    return b;
  };

  const text = document.createElement('textarea');
  text.rows = 6;
  text.spellcheck = true;
  tag(text, 'label', 'lyrics');
  text.oninput = () => host.set(mergeText(host.get(), text.value));

  const tap = document.createElement('button');
  tap.type = 'button';
  tap.className = 'key primary lyrics-tap';
  const press = () => {
    if (!host.playing()) {
      host.play();
      return hint(t('lyrics.tapNow'));
    }
    const next = mark(host.get(), at, host.step(), byWord);
    at = next.at;
    host.set(next.lines);
  };
  // Al bajar el dedo o la tecla, no al soltar: es la hora a la que se canta.
  tap.onpointerdown = (e) => { if (e.button === 0) press(); };
  tap.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) press();
  };

  const words = document.createElement('input');
  words.type = 'checkbox';
  words.onchange = () => { byWord = words.checked; };
  const wordsLabel = document.createElement('label');
  wordsLabel.className = 'check';
  wordsLabel.append(words, tag(document.createElement('span'), 'text', 'lyrics.byWord'));

  const open = key('lyrics.import', () => void pickAny('.lrc,.txt,text/plain').then(async (file) => {
    if (!file) return;
    const { lines } = parseLrc(await file.text(), host.stepOf);
    at = { line: 0, word: 0 };
    host.set(lines);
  }));
  /** De los canales de voz, si alguno canta. */
  const voice = key('lyrics.fromVoice', () => {
    at = { line: 0, word: 0 };
    host.set(host.sung());
  });
  const save = key('lyrics.export', () => {
    const { title, author } = host.info();
    const lrc = formatLrc(host.get(), host.secondsOf, { title, author });
    saveAs(LRC, host.name(), Promise.resolve(new Blob([lrc], { type: LRC.type }))).catch((e: Error) => {
      if (e.name !== 'AbortError') showError(e.message);
    });
  });
  const clear = key('lyrics.clear', () => {
    at = { line: 0, word: 0 };
    host.set(host.get().map(({ text }) => ({ text })));
  });
  const row = (...children: HTMLElement[]) => {
    const line = document.createElement('div');
    line.className = 'lyrics-row';
    line.append(...children);
    return line;
  };

  const list = document.createElement('ol');
  list.className = 'lyrics-lines';
  tag(list, 'label', 'lyrics.lines');
  el.append(text, row(tap, wordsLabel), list, row(open, voice, save, key('sheet.short', host.sheet), clear));

  const clock = (step: number) => {
    const tenths = Math.round(host.secondsOf(step) * 10);
    return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
  };

  /** Las líneas con su sitio. Pulsar una elige por dónde se sigue marcando y, si ya lo tiene, lleva allí la canción. */
  function show(): void {
    const lines = host.get();
    text.placeholder = t('lyrics.placeholder');
    if (document.activeElement !== text) text.value = lines.map((l) => l.text).join('\n');
    at = { line: Math.min(at.line, lines.length), word: at.word };
    list.replaceChildren(...lines.map((line, i) => {
      const item = document.createElement('li');
      const go = item.appendChild(document.createElement('button'));
      go.type = 'button';
      const time = go.appendChild(document.createElement('b'));
      time.textContent = line.step === undefined ? '—' : clock(line.step);
      go.append(` ${line.text || '·'}`);
      go.onclick = () => {
        at = { line: i, word: 0 };
        if (line.step !== undefined) host.seek(Math.floor(line.step));
        point();
      };
      if (line.step !== undefined) {
        const off = item.appendChild(document.createElement('button'));
        off.type = 'button';
        off.textContent = '✕';
        tag(tag(off, 'label', 'lyrics.unmark'), 'title', 'lyrics.unmark');
        off.onclick = () => host.set(unmark(host.get(), i));
      }
      return item;
    }));
    list.hidden = lines.length === 0;
    for (const b of [tap, save, clear]) b.disabled = lines.length === 0;
    voice.hidden = host.sung().length === 0;
    save.disabled ||= !lines.some((l) => l.step !== undefined);
    singing = undefined;
    point();
  }
  /** Señala la que se marcará, y dice cuál en el botón. */
  function point(): void {
    const lines = host.get();
    let i = at.line;
    while (i < lines.length && !lines[i].text) i++;
    [...list.children].forEach((item, k) => item.toggleAttribute('data-next', k === i));
    const word = byWord ? lines[i]?.text.split(' ')[at.word] : undefined;
    label = word ?? lines[i]?.text ?? '';
    tag(tap, 'text', label ? 'lyrics.tap' : lines.length > 0 ? 'lyrics.tapEnd' : 'lyrics.tapNone', { text: label.length > 28 ? `${label.slice(0, 27)}…` : label });
  }
  let label = '';

  /** La que se canta ahora, señalada mientras suena. */
  let singing: LyricLine | undefined;
  let timer = 0;
  const follow = () => {
    // Una línea dura segundos: mirar unas pocas veces por segundo basta, y parada, casi ninguna.
    timer = window.setTimeout(follow, host.playing() ? 50 : 300);
    const { now } = lyricsAt(host.get(), host.step());
    const line = host.playing() ? now : undefined;
    if (line === singing) return;
    singing = line;
    const lines = host.get();
    [...list.children].forEach((item, i) => item.toggleAttribute('data-now', line !== undefined && lines[i] === line));
    if (line) {
      const item = list.children[lines.indexOf(line)] as HTMLElement | undefined;
      // Solo se mueve la lista, no la página.
      if (item) list.scrollTop = item.offsetTop - list.offsetTop - list.clientHeight / 2 + item.offsetHeight / 2;
    }
  };
  const leave = host.onChange(show);
  show();
  follow();
  return {
    el,
    destroy() {
      clearTimeout(timer);
      leave();
    },
  };
}
