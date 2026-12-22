import { ENDINGS, lapSeconds, renderProject, stemTracks, type Ending } from '../core/export.ts';
import { zip, type ZipFile } from '../core/zip.ts';
import { trackName } from './names.ts';
import type { ProjectState } from '../core/project-state.ts';
import { encodeFlac } from '../core/flac.ts';
import type { SampleData } from '../core/types.ts';
import { encodeWav, WAV_FORMATS, wavSize, type WavFormat } from '../core/wav.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { canSave, download, pickDestination, writeFile, type FileKind } from './files.ts';
import { createSelect } from './select.ts';
import { button } from './settings.ts';
import { findWindow, openWindow } from './window.ts';

export interface ExportHost {
  capture(): ProjectState;
  /** Patrón elegido, y su nombre. */
  pattern(): { id: number; name: string };
  /** Nombre que se propone para el archivo. */
  name(): string;
  sample(id: string): Promise<SampleData>;
  /** Samples del proyecto que faltan. */
  missing(): number;
  sampleRate: number;
}

const WAV: FileKind = { name: () => 'WAV', extension: '.wav', type: 'audio/wav' };
const FLAC: FileKind = { name: () => 'FLAC', extension: '.flac', type: 'audio/flac' };
const ZIP: FileKind = { name: () => 'ZIP', extension: '.zip', type: 'application/zip' };
/** Todo en un archivo, o un archivo por pista del mixer, juntos en un zip. */
type Split = 'mix' | 'stems';
const clean = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_');
const FORMATS = [...WAV_FORMATS, 'flac16', 'flac24'] as const;
type Format = (typeof FORMATS)[number];
/** Los bits de un FLAC; nada si es WAV. */
const flacBits = (format: Format) => (format === 'flac16' ? 16 : format === 'flac24' ? 24 : undefined);
type Source = 'song' | 'pattern';

function div(className: string, ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...children);
  return el;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

/** Ventana para exportar la canción o un patrón a un archivo de audio. */
export function createExport(host: ExportHost) {
  // Se recuerda hasta que se recarga la página.
  let source: Source = 'song';
  let ending: Ending = 'tail';
  let format: Format = '24';
  let split: Split = 'mix';
  let running: AbortController | undefined;
  let refresh = () => {};

  function open(): void {
    const opened = findWindow('export');
    if (opened) {
      opened.raise();
      return refresh();
    }
    // Sin nada en el playlist, lo que hay es el patrón.
    source = host.capture().clips.length > 0 ? 'song' : 'pattern';
    openWindow({
      id: 'export', title: () => t('export'),
      tabs: [{
        id: 'export', label: () => t('export'), icon: '', createGui,
        // Cerrar la ventana no es dejarlo a medias sin avisar: se cancela.
        destroyGui() {
          refresh = () => {};
          running?.abort();
        },
      }],
    });
  }

  function createGui(): HTMLElement {
    const row = (label: Key, control: HTMLElement) => div('export-row', tag(document.createElement('span'), 'text', label), control);
    const what = createSelect<Source>('export.what',
      [{ value: 'song', label: 'song' }, { value: 'pattern', label: 'export.pattern' }],
      () => source, (v) => { source = v; refresh(); });
    const end = createSelect<Ending>('export.end', ENDINGS.map((value) => ({ value, label: `export.end.${value}` as const })),
      () => ending, (v) => { ending = v; refresh(); });
    const parts = createSelect<Split>('export.split',
      [{ value: 'mix', label: 'export.split.mix' }, { value: 'stems', label: 'export.split.stems' }],
      () => split, (v) => { split = v; refresh(); });
    const quality = createSelect<Format>('export.format', FORMATS.map((value) => ({ value, label: `export.format.${value}` as const })),
      () => format, (v) => { format = v; refresh(); });
    const info = div('dim export-info');
    const bar = document.createElement('progress');
    bar.max = 1;
    tag(bar, 'label', 'export.working');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const go = button('export.go', () => void run());
    go.classList.add('primary');
    const cancel = button('cancel', () => running?.abort());

    let empty = false;
    refresh = () => {
      const state = host.capture();
      const pattern = host.pattern();
      empty = source === 'song' && state.clips.length === 0;
      const seconds = lapSeconds(state, source === 'song' ? undefined : pattern.id);
      const bits = flacBits(format);
      const files = split === 'stems' ? Math.max(1, stemTracks(state).length) : 1;
      const size = (files * wavSize(seconds * host.sampleRate, 2, bits ? `${bits}` : format as WavFormat)) / 1e6;
      info.textContent = empty ? t('export.empty') : [
        ...(source === 'pattern' ? [pattern.name] : []), ...(split === 'stems' ? [t('export.split.count', { n: files })] : []), clock(seconds),
        // Lo que ocupe un FLAC depende de la música: solo se sabe que será menos.
        `${host.sampleRate / 1000} kHz`, `${bits ? '< ' : ''}${size < 10 ? size.toFixed(1) : Math.round(size)} MB`,
      ].join(' · ');
      const busy = running !== undefined;
      go.hidden = busy;
      go.disabled = empty;
      cancel.hidden = bar.hidden = !busy;
      for (const { el } of [what, end, parts, quality]) (el as HTMLButtonElement).disabled = busy;
    };
    const say = (text: string) => { status.textContent = text; };

    async function run(): Promise<void> {
      const state = host.capture();
      const pattern = source === 'pattern' ? host.pattern() : undefined;
      const name = clean([host.name(), ...(pattern ? [pattern.name] : [])].join(' - '));
      const controller = running = new AbortController();
      const { signal } = controller;
      bar.removeAttribute('value');
      say('');
      refresh();
      const bits = flacBits(format);
      const each = bits ? FLAC : WAV;
      const kind = split === 'stems' ? ZIP : each;
      let to: FileSystemFileHandle | undefined;
      let written = false;
      try {
        // El navegador solo deja elegir el destino justo después del clic: antes de calcular nada.
        if (canSave()) to = await pickDestination(kind, name);
        const encode = (audio: SampleData) => (bits ? encodeFlac(audio, bits, state.info) : encodeWav(audio, format as WavFormat, state.info));
        let file: Blob;
        if (split === 'stems') {
          const tracks = stemTracks(state);
          const stems: ZipFile[] = [];
          for (const [i, track] of tracks.entries()) {
            const audio = await renderProject(state, host.sample, {
              pattern: pattern?.id, ending, sampleRate: host.sampleRate, signal, solo: track,
              progress: (done) => { bar.value = (i + done) / tracks.length; },
            });
            // Con su nombre, o el de lo que lleva, como en el mixer.
            const inside = state.channels.filter((c) => c.mixerTrack === track).map((c) => c.name).join(', ');
            const label = state.mixer.find((m) => m.track === track)?.name || inside || trackName(track);
            const bytes = new Uint8Array(await (await encode(audio)).arrayBuffer());
            stems.push({ name: clean(`${String(track).padStart(3, '0')} ${label}${each.extension}`), bytes });
          }
          // El audio apenas se comprime: se guarda tal cual, y así se abre deprisa.
          file = await zip(stems, 'store');
        } else {
          const audio = await renderProject(state, host.sample, {
            pattern: pattern?.id, ending, sampleRate: host.sampleRate, signal, progress: (done) => { bar.value = done; },
          });
          file = await encode(audio);
        }
        bar.removeAttribute('value');
        signal.throwIfAborted();
        if (to) await writeFile(to, file);
        else download(file, name + kind.extension);
        written = true;
        say([t('export.done', { file: to?.name ?? name + kind.extension }),
          ...(host.missing() > 0 ? [t('export.missing', { n: host.missing() })] : [])].join(' '));
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          console.error(e);
          say(t('export.failed'));
        }
      } finally {
        if (to && !written) await discard(to);
        if (running === controller) running = undefined;
        refresh();
      }
    }

    refresh();
    return div('export',
      row('export.what', what.el), row('export.end', end.el), row('export.split', parts.el), row('export.format', quality.el),
      tag(div('dim'), 'text', 'export.format.tip'), info, div('line', go, bar, cancel), status);
  }

  return { open, refresh: () => refresh() };
}

/** El selector crea el archivo vacío al elegirlo. Si al final no se escribe, sobra; uno con contenido no se toca. */
async function discard(file: FileSystemFileHandle & { remove?(): Promise<void> }): Promise<void> {
  try {
    if ((await file.getFile()).size === 0) await file.remove?.();
  } catch (e) {
    console.error(e);
  }
}
