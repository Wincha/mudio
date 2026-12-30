import { isLanguage, type Language } from '../i18n/index.ts';
import { readAgreement, type Agreement } from './agreement.ts';
import { isCompression, type Compression } from './codecs.ts';
import { QUANTA } from './launcher.ts';
import { readVoice, type VoiceRange } from './voice-range.ts';
import { readLinks, type Link } from './midi/links.ts';
import { TOUCHES, TRANSPOSE, type Touch } from './midi/live-player.ts';
import { migrate, openContainer, pack, readJson, type Format, type Step } from './container.ts';
import type { SampleRef } from './project-file.ts';
import { idsIn, keepTables, packTables } from './own-tables.ts';
import { readPresets, type UserPresets } from './presets.ts';
import { readNaming, type NoteNaming } from './note-name.ts';
import { CLOCK_MODES, VISUALIZERS, type ClockMode, type Visualizer } from './console.ts';
import { revive } from './shell-files.ts';
import { connect, done } from './storage.ts';
import { DEFAULT_PORT } from '../../mcp/tools.ts';
import { readPerformance, type PerformanceOptions } from './performance.ts';
import { readPrecision, type Precision } from './precision.ts';
import { findTheme, isBuiltin, isKnobs, readTheme, themeFiles, withImages, type Knobs, type Theme } from './theme.ts';

/**
 * Carpeta que el usuario ha dejado leer. Una página no puede usar rutas: solo lo que se le autoriza.
 * Con solo el nombre, está pendiente de autorizar.
 */
export interface UserFolder {
  name: string;
  /** Solo en Chromium. Se recuerda entre sesiones, aunque el navegador puede volver a pedir permiso. */
  handle?: FileSystemDirectoryHandle;
  /** Los demás navegadores entregan los archivos una vez, hasta que se recarga la página. */
  files?: File[];
}

export const SAMPLE_RATES = [44100, 48000, 88200, 96000, 192000];
/** En milisegundos. */
export const BUFFERS = [10, 20, 40, 80, 160];

/** Cómo sale el sonido. Lo que falta lo decide el navegador. */
export interface AudioOptions {
  /** Tarjeta de sonido. Su identificador solo vale en este navegador. */
  output?: { id: string; name: string };
  /** De dónde llega la entrada de audio (micro o tarjeta), igual. Sin ella, la del sistema. */
  input?: { id: string; name: string };
  rate?: number;
  buffer?: number;
  /** En la aplicación de Linux, sonar por ALSA y no por la ventana. */
  alsa?: true;
  /** Con qué precisión se leen los samples al componer y al exportar. Sin ella, la de fábrica. */
  precision?: Precision;
  exportPrecision?: Precision;
}

/** Los teclados y equipos MIDI. Los de Bluetooth hay que elegirlos cada vez: el navegador no los recuerda. */
export interface MidiOptions {
  /** Si se conectan los de cable al abrir mudio. */
  cable: boolean;
  /** Si se les manda el tempo mientras suena. */
  clock: boolean;
  /** Cómo responden las teclas a la fuerza, y cuántos semitonos se transportan. */
  touch: Touch;
  transpose: number;
  /** Las órdenes enlazadas a un equipo: reproducir, grabar… Los mandos enlazados van con cada canción. */
  links: Link[];
}

/** El lanzador por pistas: es del equipo con el que se toca, no de la canción. */
export interface LauncherOptions {
  /** Cada cuánto entra lo que se lanza, en pasos. */
  every: (typeof QUANTA)[number];
  /** Si las notas de un equipo MIDI lanzan los botones. */
  pads: boolean;
}

/** Ajuste de lo que se graba, en pasos. 0, libre. */
export const RECORD_SNAPS = [0, 0.25, 0.5, 1, 2, 4] as const;
/** Compases de la vuelta mientras se graba. 0, los que tenga. */
export const RECORD_BARS = [0, 1, 2, 4, 8, 16] as const;
/** Qué suena al grabar en el piano roll: solo el metrónomo, el patrón, o los dos. */
export const BACKS = ['both', 'click', 'loop'] as const;
/** Qué se graba: las notas que se tocan, los mandos que se mueven, las dos cosas, o la entrada de audio. Por nombre: solo se añade. */
export const RECORD_WHAT = ['all', 'notes', 'knobs', 'audio'] as const;

/** Cómo se graba. */
export interface RecordOptions {
  what: (typeof RECORD_WHAT)[number];
  metronome: boolean;
  /** El metrónomo por la izquierda y la canción por la derecha. */
  beside: boolean;
  /** Un compás de cuenta atrás. */
  countIn: boolean;
  snap: (typeof RECORD_SNAPS)[number];
  bars: (typeof RECORD_BARS)[number];
  back: (typeof BACKS)[number];
}

/** Seguir la reproducción: nada; de página en página, al salirse de lo que se ve; o deslizándose, con el cabezal quieto. Por nombre: solo se añade. */
export const FOLLOW_MODES = ['off', 'page', 'smooth'] as const;
export type FollowMode = (typeof FOLLOW_MODES)[number];

/** Las listas de carpetas del entorno. */
export type FolderKind = 'folders' | 'songFolders';

/** La configuración del programa, aparte de las canciones. */
export interface Environment {
  /** Sin valor, el del navegador. */
  language?: Language;
  /** Si los samples van dentro del archivo del proyecto. Si no, solo se apunta cuáles son. */
  embedSamples: boolean;
  /** Con qué se comprimen los proyectos y entornos que se guarden. Para abrirlos da igual. */
  compression: Compression;
  /** De sonidos. */
  folders: UserFolder[];
  songFolders: UserFolder[];
  /** Dónde más buscar plugins, además de donde los dejan sus instaladores. Son rutas, y solo de la aplicación de escritorio. */
  pluginFolders: string[];
  /** Los sonidos preferidos, por su camino desde la carpeta del usuario, o su clave si son de fábrica. */
  favorites: string[];
  /** Si el navegador de archivos está a la vista. */
  browser: boolean;
  /** Si el piano roll enseña detrás las notas de los otros canales. */
  ghosts: boolean;
  /** Cómo siguen el playlist y el piano roll la reproducción. */
  follow: FollowMode;
  /** Si los clips de patrón enseñan su onda en vez de sus notas. Sin decidir, según el equipo. */
  waves?: boolean;
  /** Si la página crece con las ventanas que se salen, con barras para llegar. Si no, se quedan dentro del espacio de trabajo. */
  overflow: boolean;
  /** Los pasos que enseña el rack de una vez. */
  rackSteps: number;
  /** Cómo se llaman las notas. */
  notes: NoteNaming;
  audio: AudioOptions;
  performance: PerformanceOptions;
  midi: MidiOptions;
  launcher: LauncherOptions;
  /** Lo que alcanza la voz de quien canta, si lo ha dicho. */
  voice?: VoiceRange;
  record: RecordOptions;
  /** Cómo se ve la consola de arriba. */
  console: ConsoleOptions;
  /** La conexión con un asistente de IA, por el servidor MCP de mudio. */
  assistant: AssistantOptions;
  /** El elegido: uno de fábrica o uno de `themes`, por su `idOf`. */
  theme: string;
  knobs: Knobs;
  /** Los importados. */
  themes: Theme[];
  /** Los presets que ha guardado el usuario, de efectos y de todo lo que los tenga. */
  presets: UserPresets;
  /** Si la bienvenida sigue pendiente: se ha aceptado el acuerdo y aún no se ha elegido por dónde empezar. */
  welcome?: boolean;
  /** Sin él no se puede usar el programa. */
  agreement?: Agreement;
}

export interface AssistantOptions {
  /** Si se conecta al servidor. */
  enabled: boolean;
  port: number;
}

export interface ConsoleOptions {
  clock: ClockMode;
  visualizer: Visualizer;
}

export const ENVIRONMENT_EXTENSION = '.mdenv';
/** La de los entornos de antes, que se siguen abriendo. */
export const OLD_ENVIRONMENT_EXTENSION = '.wsenv';
export const ENVIRONMENT_TYPE = 'application/x-web-studio-environment';
const DOCUMENT = 'environment.json';

/** Versiones del entorno, con las mismas reglas que las del proyecto: ver `project-state.ts`. */
const STEPS: Step[] = [
  // 2: temas y aspecto de los mandos.
  (p) => p,
  // 3: carpetas de canciones y navegador de archivos.
  (p) => p,
  // 4: tarjeta, frecuencia y búfer.
  (p) => p,
  // 5: presets del usuario.
  (p) => p,
  // 6: las tablas de ondas propias que usan.
  (p) => p,
  // 7: equipos MIDI y cómo se graba.
  (p) => p,
  // 8: el filtro y los LFO, en los presets de un sample.
  (p) => p,
  // 9: en ellos, la tensión de las envolventes y los tiempos al compás.
  (p) => p,
  // 10: la consola: el reloj y el visualizador.
  (p) => p,
  // 11: el asistente de IA: si se conecta y a qué puerto. Sin él, apagado.
  (p) => p,
  // 12: si el piano roll enseña las notas de los otros canales. Sin ello, sí.
  (p) => p,
  // 13: si el playlist y el piano roll siguen la reproducción. Sin ello, sí.
  (p) => p,
  // 14: de dónde llega la entrada de audio. Como la tarjeta, no va en el archivo.
  (p) => p,
  // 15: grabar la entrada de audio (`audio` en lo que se graba). Las versiones anteriores graban notas y mandos.
  (p) => p,
  // 16: los pasos que enseña el rack. Sin ello, dieciséis.
  (p) => p,
  // 17: los sonidos preferidos del navegador de archivos.
  (p) => p,
  // 18: si la bienvenida sigue pendiente. Sin ello, no.
  (p) => p,
  // 19: las órdenes enlazadas a un equipo MIDI (`links`).
  (p) => p,
  // 20: las carpetas de plugins. Son de este equipo: no van en el archivo.
  (p) => p,
  // 21: el lanzador por pistas: cada cuánto entra lo que se lanza y si lo tocan los pads.
  (p) => p,
  // 22: seguir la reproducción tiene tres formas. Lo que estaba puesto de fábrica pasa a la de ahora. Y la onda de los patrones (`waves`) y si la página crece (`overflow`).
  (p) => ({ ...p, follow: (p as { follow?: unknown }).follow === false ? 'off' : 'smooth' }),
  // 23: la precisión con la que se leen los samples, al componer y al exportar, el rendimiento y sonar por ALSA. Sin ello, lo de fábrica.
  (p) => p,
  // 24: cómo se llaman las notas. Sin ello, con letras y el Do central en C5.
  (p) => p,
  // 25: la sensibilidad del teclado MIDI y cuánto se transporta. Sin ello, tal cual llega.
  (p) => p,
  // 26: lo que alcanza la voz de quien canta (`voice`).
  (p) => p,
  // 27: el metrónomo por su lado (`record.beside`). Sin ello, por los dos.
  (p) => p,
];
const FORMAT: Format = { name: 'mudio-environment', version: STEPS.length + 1, compatible: 1 };

/** Las tablas de ondas propias de los presets. */
const tablesIn = (presets: UserPresets) => packTables(idsIn(Object.values(presets).flat().map((p) => p.values)));

/** A un archivo. De las carpetas solo va el nombre: el permiso no se puede sacar del navegador. */
export function encodeEnvironment({ agreement, folders, songFolders, pluginFolders: _, themes, audio, ...rest }: Environment): Promise<Blob> {
  const packed = themes.map((x, i) => themeFiles(x, `themes/${i + 1}/`));
  const document = {
    ...rest, folders: folders.map(({ name }) => ({ name })), songFolders: songFolders.map(({ name }) => ({ name })),
    audio: { ...audio, output: undefined, input: undefined }, themes: packed.map((x) => x.document), tables: tablesIn(rest.presets),
  };
  return pack(FORMAT, [
    { name: DOCUMENT, bytes: new TextEncoder().encode(JSON.stringify(document, null, 2)) }, ...packed.flatMap((x) => x.files)],
    { agreement, compression: rest.compression }, ENVIRONMENT_TYPE);
}

export interface EnvironmentFile {
  environment: Environment;
  /** Como en un proyecto: versión de mudio que lo guardó, y si es posterior a esta. */
  app?: string;
  newer: boolean;
}

/** Lee un archivo de entorno. Lanza si no lo es. */
export async function decodeEnvironment(file: ArrayBuffer): Promise<EnvironmentFile> {
  // Los primeros eran solo texto.
  if (new Uint8Array(file)[0] === '{'.charCodeAt(0)) {
    const raw = JSON.parse(new TextDecoder().decode(file)) as Record<string, unknown>;
    if (raw.kind !== 'web-studio-environment' || raw.version !== 1) throw new Error('No es un entorno de mudio');
    return { environment: readEnvironment(raw, 1), newer: false };
  }
  const { manifest, files, newer } = await openContainer(file, FORMAT);
  const raw = await readJson(files, DOCUMENT);
  if (Array.isArray(raw.themes)) {
    raw.themes = await Promise.all(raw.themes.map((x: unknown) => (typeof x === 'object' && x !== null ? withImages(x, files) : x)));
  }
  const environment = readEnvironment(raw, Math.min(manifest.version, FORMAT.version));
  return { environment: { ...environment, agreement: manifest.agreement }, app: manifest.app, newer };
}

const readFolders = (raw: unknown): UserFolder[] => (Array.isArray(raw) ? raw as ({ name?: unknown } | null)[] : [])
  .flatMap((f) => (typeof f?.name === 'string' && f.name ? [{ name: f.name.slice(0, 200) }] : []));

function readAudio(raw: unknown): AudioOptions {
  const { output, input, rate, buffer, alsa, precision, exportPrecision } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const device = (x: unknown) => {
    const { id, name } = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
    return typeof id === 'string' && id && typeof name === 'string' ? { id, name: name.slice(0, 200) } : undefined;
  };
  const [out, into] = [device(output), device(input)];
  const [live, exported] = [readPrecision(precision), readPrecision(exportPrecision)];
  return {
    ...(out && { output: out }),
    ...(into && { input: into }),
    ...(SAMPLE_RATES.includes(rate as number) && { rate: rate as number }),
    ...(BUFFERS.includes(buffer as number) && { buffer: buffer as number }),
    ...(alsa === true && { alsa }),
    ...(live && { precision: live }),
    ...(exported && { exportPrecision: exported }),
  };
}

function readMidi(raw: unknown): MidiOptions {
  const { cable, clock, touch, transpose, links } = (raw ?? {}) as Partial<MidiOptions>;
  return {
    cable: cable === true, clock: clock === true, touch: TOUCHES.find((v) => v === touch) ?? 'normal',
    transpose: Number.isInteger(transpose) && Math.abs(transpose!) <= TRANSPOSE ? transpose! : 0, links: readLinks(links, true),
  };
}

function readLauncher(raw: unknown): LauncherOptions {
  const { every, pads } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return { every: QUANTA.find((v) => v === every) ?? 16, pads: pads === true };
}

function readRecord(raw: unknown): RecordOptions {
  const { what, metronome, beside, countIn, snap, bars, back } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    what: RECORD_WHAT.find((v) => v === what) ?? 'all',
    metronome: metronome === true, beside: beside === true, countIn: countIn !== false,
    snap: RECORD_SNAPS.find((v) => v === snap) ?? 0, bars: RECORD_BARS.find((v) => v === bars) ?? 0,
    back: BACKS.find((v) => v === back) ?? 'both',
  };
}

function readConsole(raw: unknown): ConsoleOptions {
  const { clock, visualizer } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return { clock: CLOCK_MODES.find((v) => v === clock) ?? 'elapsed', visualizer: VISUALIZERS.find((v) => v === visualizer) ?? 'spectrum' };
}

function readAssistant(raw: unknown): AssistantOptions {
  const { enabled, port } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return { enabled: enabled === true, port: Number.isInteger(port) && (port as number) >= 1024 && (port as number) <= 65535 ? port as number : DEFAULT_PORT };
}

/** Corrige lo que no se entienda, venga de un archivo o de este navegador. */
function readEnvironment(from: object, version: number): Environment {
  const raw = migrate(from, version, STEPS) as Record<string, unknown>;
  const themes = Array.isArray(raw.themes) ? raw.themes.map(readTheme) : [];
  keepTables(raw.tables);
  const theme = typeof raw.theme === 'string' ? raw.theme : '';
  return {
    language: typeof raw.language === 'string' && isLanguage(raw.language) ? raw.language : undefined,
    embedSamples: raw.embedSamples !== false,
    compression: isCompression(raw.compression) ? raw.compression : 'deflate',
    folders: readFolders(raw.folders),
    songFolders: readFolders(raw.songFolders),
    pluginFolders: Array.isArray(raw.pluginFolders) ? raw.pluginFolders.filter((x): x is string => typeof x === 'string') : [],
    browser: raw.browser !== false,
    ghosts: raw.ghosts !== false,
    favorites: Array.isArray(raw.favorites) ? raw.favorites.filter((x): x is string => typeof x === 'string' && x.length < 1000).slice(0, 5000) : [],
    follow: FOLLOW_MODES.find((v) => v === raw.follow) ?? 'smooth',
    ...(typeof raw.waves === 'boolean' && { waves: raw.waves }),
    overflow: raw.overflow === true,
    rackSteps: readRackSteps(raw.rackSteps),
    notes: readNaming(raw.notes),
    audio: readAudio(raw.audio),
    performance: readPerformance(raw.performance),
    midi: readMidi(raw.midi),
    launcher: readLauncher(raw.launcher),
    ...(readVoice(raw.voice) && { voice: readVoice(raw.voice) }),
    record: readRecord(raw.record),
    console: readConsole(raw.console),
    assistant: readAssistant(raw.assistant),
    // Si el elegido no está, `findTheme` da el de fábrica: se apunta ese.
    theme: isBuiltin(theme) || findTheme(theme, themes) !== findTheme('', []) ? theme : 'plum',
    knobs: isKnobs(raw.knobs) ? raw.knobs : 'dial',
    themes,
    presets: readPresets(raw.presets),
    ...(typeof raw.welcome === 'boolean' && { welcome: raw.welcome }),
    agreement: readAgreement(raw.agreement),
  };
}

interface StoredEnvironment extends Environment {
  /** Falta en lo guardado antes de que hubiera versiones. */
  version?: number;
  tables?: ReturnType<typeof tablesIn>;
}

/** Lo que no se ha podido leer se aparta, para no escribir encima: quizá otra versión del programa sepa. */
async function setEnvironmentAside(): Promise<void> {
  const db = await connect();
  try {
    const store = db.transaction('environment', 'readwrite').objectStore('environment');
    const stored = await done(store.get('current'));
    if (stored) await done(store.put(stored, `broken:${Date.now()}`));
  } finally {
    db.close();
  }
}

/** Cómo estaba cada cosa la última vez que se leyó o se guardó aquí: lo que siga igual no lo ha cambiado esta pestaña. */
let known: Partial<Record<string, string>> = {};
const written = (value: unknown, key: string) => JSON.stringify(key === 'folders' || key === 'songFolders' ? (value as UserFolder[]).map((f) => f.name) : value) ?? '';
const remember = (env: Environment) => { known = Object.fromEntries(Object.entries(env).map(([key, value]) => [key, written(value, key)])); };
// Las carpetas abiertas sin permiso duradero solo las tiene esta pestaña.
const withMine = (mine: UserFolder[], theirs: UserFolder[]) =>
  [...theirs.map((f) => mine.find((m) => m.files && m.name === f.name) ?? f), ...mine.filter((m) => m.files && !theirs.some((f) => f.name === m.name))];
/** Pone lo que ha cambiado otra pestaña. Las carpetas que ya estaban siguen siendo el mismo objeto: quien las enseña no las vuelve a hacer. */
async function take(env: Environment, theirs: Partial<Environment>): Promise<void> {
  const known = (mine: UserFolder[], now: UserFolder[]) => Promise.all(now.map(async (f) => {
    for (const m of mine) if (m === f || (m.name === f.name && m.handle && f.handle && await m.handle.isSameEntry(f.handle))) return m;
    return f;
  }));
  const taken = { ...theirs };
  for (const kind of ['folders', 'songFolders'] as const) {
    const now = taken[kind];
    if (now) taken[kind] = await known(env[kind], now);
  }
  Object.assign(env, taken);
}

const back = (all: UserFolder[] = []) => all.map((f) => ({ ...f, handle: revive(f.handle) }));

export async function loadEnvironment(): Promise<Environment> {
  const env = await stored();
  remember(env);
  return env;
}
async function stored(): Promise<Environment> {
  try {
    const db = await connect();
    try {
      const store = db.transaction('environment').objectStore('environment');
      const stored = await done(store.get('current') as IDBRequest<StoredEnvironment | undefined>);
      // Las carpetas, tal cual: llevan su permiso, que en un archivo no puede ir.
      if (stored) return { ...readEnvironment(stored, stored.version ?? 1), folders: back(stored.folders), songFolders: back(stored.songFolders) };
    } finally {
      db.close();
    }
  } catch (e) {
    console.error(e);
    await setEnvironmentAside().catch(console.error);
  }
  return readEnvironment({}, FORMAT.version);
}

/** Las demás pestañas: lo que cambie en una lo tienen que saber, o lo pisarían al guardar. */
const others = 'BroadcastChannel' in globalThis && 'document' in globalThis ? new BroadcastChannel('mudio:environment') : undefined;
/** Pone al día `env` cuando otra pestaña lo cambia. */
export function followEnvironment(env: Environment, changed: () => void): void {
  if (!others) return;
  others.onmessage = () => {
    // Detrás de lo que esta tenga a medias.
    saving = saving.then(async () => {
      const fresh = await stored();
      if (!fresh.agreement) return;
      await take(env, { ...fresh, folders: withMine(env.folders, fresh.folders), songFolders: withMine(env.songFolders, fresh.songFolders) });
      remember(env);
      changed();
    }).catch(console.error);
  };
}

let saving: Promise<unknown> = Promise.resolve();
/** De uno en uno: si no, un guardado podría acabar después que otro posterior y dejar lo viejo. */
export function saveEnvironment(env: Environment): Promise<void> {
  const now = { ...env };
  const work = saving.then(async () => take(env, await store(now)));
  saving = work.catch(() => {});
  return work;
}

/** Guarda lo que ha cambiado aquí, y deja como esté lo que haya cambiado otra pestaña desde entonces: es lo que devuelve. */
async function store(env: Environment): Promise<Partial<Environment>> {
  const db = await connect();
  try {
    const transaction = db.transaction('environment', 'readwrite');
    const there = await done(transaction.objectStore('environment').get('current') as IDBRequest<StoredEnvironment | undefined>);
    const theirs: Record<string, unknown> = {};
    if (there?.version === FORMAT.version) {
      for (const [key, value] of Object.entries(env)) {
        const other = (there as unknown as Record<string, unknown>)[key];
        if (other === undefined || written(value, key) !== known[key] || written(other, key) === known[key]) continue;
        theirs[key] = key === 'folders' || key === 'songFolders' ? withMine(value as UserFolder[], back(other as UserFolder[])) : other;
      }
    }
    env = { ...env, ...theirs };
    const { folders, songFolders, ...rest } = env;
    // Los archivos de una carpeta sin permiso duradero no se guardan: podrían ser gigas.
    const keep = (all: UserFolder[]) => all.map(({ name, handle }) => ({ name, handle }));
    const stored: StoredEnvironment = { ...rest, tables: tablesIn(rest.presets), version: FORMAT.version, folders: keep(folders), songFolders: keep(songFolders) };
    await done(transaction.objectStore('environment').put(stored, 'current'));
    remember(env);
    others?.postMessage(null);
    return theirs;
  } finally {
    db.close();
  }
}

/** Los permisos de Chromium, que TypeScript no conoce. */
type Permission = (options: { mode: 'read' }) => Promise<PermissionState>;

/** Si se puede leer. Con `ask` se pide permiso, y hay que llamarlo desde un gesto del usuario. */
export async function isReadable(folder: UserFolder, ask = false): Promise<boolean> {
  if (folder.files) return true;
  if (!folder.handle) return false;
  const handle = folder.handle as FileSystemDirectoryHandle & { queryPermission?: Permission; requestPermission?: Permission };
  const state = await handle.queryPermission?.({ mode: 'read' }) ?? 'granted';
  if (state === 'granted' || !ask) return state === 'granted';
  return await handle.requestPermission?.({ mode: 'read' }) === 'granted';
}

async function* filesIn({ handle, files }: UserFolder): AsyncGenerator<{ name: string; open(): Promise<File> }> {
  for (const file of files ?? []) yield { name: file.name, open: async () => file };
  const pending = handle ? [handle] : [];
  for (let folder = pending.pop(); folder; folder = pending.pop()) {
    try {
      for await (const entry of folder.values()) {
        if (entry.kind === 'directory') pending.push(entry as FileSystemDirectoryHandle);
        else yield { name: entry.name, open: () => (entry as FileSystemFileHandle).getFile() };
      }
    } catch (e) {
      // Una subcarpeta borrada o prohibida no impide mirar las demás.
      console.error(e);
    }
  }
}

/** Lo menos y lo más que se ensancha el rack, en pasos. Va por tiempos enteros. */
export const [RACK_STEPS_MIN, RACK_STEPS_MAX, RACK_BEAT] = [16, 64, 4];
export const readRackSteps = (raw: unknown): number =>
  (typeof raw === 'number' && Number.isFinite(raw) ? Math.min(RACK_STEPS_MAX, Math.max(RACK_STEPS_MIN, Math.round(raw / RACK_BEAT) * RACK_BEAT)) : RACK_STEPS_MIN);

export interface Found {
  file: File;
  /** Mismo nombre y tamaño. Si no, solo coincide el nombre. */
  exact: boolean;
}

// Windows y macOS pueden escribir de distinta forma la misma letra con acento.
const normal = (name: string) => name.normalize().toLowerCase();

/** Busca samples por su nombre en esas carpetas y las de dentro. Lo que no está no sale en el resultado. */
export async function findSamples(folders: UserFolder[], wanted: SampleRef[]): Promise<Map<string, Found>> {
  const found = new Map<string, Found>();
  const names = Map.groupBy(wanted, (w) => normal(w.name));
  for (const folder of folders) {
    for await (const { name, open } of filesIn(folder)) {
      const refs = names.get(normal(name))?.filter(({ id }) => !found.get(id)?.exact);
      if (!refs?.length) continue;
      const file = await open();
      for (const { id, size } of refs) {
        const exact = file.size === size;
        if (exact || !found.has(id)) found.set(id, { file, exact });
      }
      if (wanted.every(({ id }) => found.get(id)?.exact)) return found;
    }
  }
  return found;
}
