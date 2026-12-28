import type { Channel } from '../core/channel.ts';
import { playsSample, readSynthParams, SYNTHS, type SynthId, type SynthParams } from '../core/synth.ts';
import { ALGORITHM_ROUTES, carriers, OPERATORS } from '../core/fm.ts';
import { ALGORITHMS, type SynthChoice, type SynthLabel, type SynthSpec } from '../core/synth-spec.ts';
import { synthPresets, type NamedPreset } from '../core/synth-presets.ts';
import { LANGUAGES, t, tag, type Args, type Key } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { labelled, type Control } from './drag-value.ts';
import { specKnob } from './effects.ts';
import { movingSelect } from './knobs.ts';
import { noteName } from '../core/note-name.ts';
import { createPiano, followsMain } from './piano.ts';
import { createPresetBar, presetLabel, presetValue, type PresetBar, type PresetGroup, type PresetHost } from './presets.ts';
import { createSelect } from './select.ts';
import { createWaveTabs } from './wave.ts';
import { LANGUAGES as READ } from '../core/languages.ts';
import { singersOf, type Singer } from '../core/singers.ts';
import { splitText, spread, writtenText } from '../core/speech.ts';
import { AUDIO_EXTENSIONS, browse, isSfz, walk } from '../core/folders.ts';
import type { SampleData } from '../core/types.ts';
import { wavePath } from './waveform.ts';
import type { PresetSample } from '../core/preset-file.ts';
import { fontSource, sfzSource, type BankSource } from './banks.ts';
import { pickAny, pickFolder } from './files.ts';
import { dropSound, soundOf, type Sound } from './sound-drag.ts';
import type { WindowTab } from './window.ts';

type Hint = (text: string) => void;

/** Los operadores de un algoritmo y lo que va de unos a otros. */
function diagram(routes: (typeof ALGORITHM_ROUTES)[number]): string {
  const heard = OPERATORS.filter((n) => routes[n - 1].length === 0);
  const at = new Map<number, [x: number, y: number]>();
  for (const n of OPERATORS) {
    const to = routes[n - 1];
    if (to.length === 0) {
      at.set(n, [heard.indexOf(n) - (heard.length - 1) / 2, 0]);
      continue;
    }
    // Los que mueven al mismo, uno a cada lado.
    const same = OPERATORS.filter((m) => routes[m - 1].join() === to.join());
    at.set(n, [to.reduce((x, m) => x + at.get(m)![0], 0) / to.length + same.indexOf(n) - (same.length - 1) / 2, Math.max(...to.map((m) => at.get(m)![1])) + 1]);
  }
  const top = Math.max(...[...at.values()].map(([, y]) => y));
  const place = (n: number) => [40 + at.get(n)![0] * 19, 32 - (at.get(n)![1] - top / 2) * 16];
  const lines = OPERATORS.flatMap((n) => routes[n - 1].map((m) => {
    const [[x1, y1], [x2, y2]] = [place(n), place(m)];
    return `<path d="M${x1} ${y1}L${x2} ${y2}"/>`;
  }));
  const boxes = OPERATORS.map((n) => {
    const [x, y] = place(n);
    return `<rect x="${x - 6}" y="${y - 5.5}" width="12" height="11" rx="2.5"${heard.includes(n) ? ' class="heard"' : ''}/><text x="${x}" y="${y + 3}">${n}</text>`;
  });
  return `<svg viewBox="0 0 80 64" aria-hidden="true">${lines.join('')}${boxes.join('')}</svg>`;
}

/** Lo que toca un canal de muchos samples, para verlo y cambiarlo. */
export interface BankHost {
  name(): string | undefined;
  /** El archivo o la carpeta de donde salió y cuál es de los que trae, si se ha cargado en esta sesión. */
  source(): { source: BankSource; index: number } | undefined;
  put(source: BankSource, index?: number): Promise<void>;
  /** Si no tiene ningún sample. */
  empty(): boolean;
  /** Lo que se suelta encima. */
  load(sound: Sound): Promise<void>;
}

const ICONS = {
  body: '<svg viewBox="0 0 24 24"><path d="M2 12h2c1-12 3-12 4 0s3 9 4 0 3-6 4 0 2 3 3 0h3"/></svg>',
  drive: '<svg viewBox="0 0 24 24"><path d="M2 17h4l3-10h6l3 10h4"/><path d="M2 4h20M2 21h20" stroke-dasharray="2 3"/></svg>',
  pedals: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="9" r="2.5"/><path d="M9 16h6"/></svg>',
  voice: '<svg viewBox="0 0 24 24"><path d="M3 12c3-5 6-6 9-4 3-2 6-1 9 4-3 5-6 6-9 6s-6-1-9-6z"/><path d="M3 12h18"/></svg>',
  grain: '<svg viewBox="0 0 24 24"><path d="M3 14c1-6 3-6 4 0M8 12c1-8 3-8 4 0M12 15c1-6 3-6 4 0M16 12c1-7 3-7 4 0"/></svg>',
  operators: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="6" rx="1.5"/><rect x="14" y="3" width="7" height="6" rx="1.5"/><rect x="8.5" y="15" width="7" height="6" rx="1.5"/><path d="M6.5 9l4 6M17.5 9l-4 6"/></svg>',
  keys: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M9 5v14M15 5v14M7 5v8h4V5M13 5v8h4V5"/></svg>',
  oscillators: '<svg viewBox="0 0 24 24"><path d="M2 12c2-8 5-8 7 0s5 8 7 0M16 12l3-6v12l3-6"/></svg>',
  shape: '<svg viewBox="0 0 24 24"><path d="M2 8h8c4 0 4 12 8 12h4"/><path d="M2 20l5-5"/><circle cx="11" cy="8" r="2"/></svg>',
};

const factory = (id: SynthId): PresetGroup[] => [
  { presets: [{ name: 'preset.default', values: readSynthParams(id) }] },
  ...synthPresets(id).map(({ category, of, presets }): PresetGroup => ({
    ...(category ? { category: `presets.${category}` } : { family: () => t('presets.makinaOf', { kind: t(`presets.${of}`) }) }),
    presets: presets.map((preset) => {
      const { name, params, family } = preset;
      const values = readSynthParams(id, params);
      return family ? { name, values, label: () => presetLabel(preset) } : { name: `preset.${name as NamedPreset}` as const, values };
    }),
  })),
];

const NAMES = { language: 'language', level: 'volume', fine: 'fine', pan: 'pan', cutoff: 'fx.cut', resonance: 'fx.res', attack: 'attack', decay: 'decay',
  sustain: 'sustain', release: 'release', pitch: 'pitch', shape: 'param.shape',
  time: 'param.time', hold: 'hold', delay: 'delay', length: 'param.seconds', drive: 'param.drive', lowCut: 'param.lowCut', tone: 'param.tone',
  mix: 'effect.mix', density: 'param.density', jitter: 'param.jitter', direction: 'param.direction',
  output: 'param.output', attackTension: 'tension.attack', decayTension: 'tension.decay', releaseTension: 'tension.release', tempo: 'envelope.tempo' } as const;
/** Los compases y los algoritmos se escriben igual en todos los idiomas. */
const BEAT_NAMES: Partial<Record<SynthChoice, string>> = {
  // Y cada idioma, con el suyo.
  ...Object.fromEntries(READ.map((l) => [l, LANGUAGES[l]])),
  fm1: '4 › 3 › 2 › 1', fm2: '4 + 3 › 2 › 1', fm3: '(4 › 3) + 2 › 1', fm4: '4 + (3 › 2) › 1', fm5: '4 › 3 · 2 › 1', fm6: '4 › 3 · 4 › 2 · 4 › 1', fm7: '4 › 3 · 2 · 1', fm8: '4 · 3 · 2 · 1',
  hertz: 'Hz', b4: '4/1', b2: '2/1', b1: '1/1', b1_2: '1/2', b1_4: '1/4', b1_8: '1/8', b1_16: '1/16', b1_32: '1/32',
  b1_4d: '1/4 ·', b1_8d: '1/8 ·', b1_4t: '1/4 T', b1_8t: '1/8 T', b1_16t: '1/16 T',
};
type Beat = Extract<SynthChoice, (typeof READ)[number] | 'hertz' | `fm${number}` | `b${number}` | `b${number}_${string}`>;

export const paramLabel = (label: SynthLabel): Key =>
  (label in NAMES ? NAMES[label as keyof typeof NAMES] : `synth.${label as Exclude<typeof label, keyof typeof NAMES>}`);

export interface SynthControlOptions { get(): number; change(value: number): void; hint: Hint; target(): string; small?: boolean; preset?(): number | undefined }
/** El mando o el desplegable de un parámetro. */
export function synthControl(p: SynthSpec, { get, change, hint, target, small, preset }: SynthControlOptions): Control {
  const name = paramLabel(p.label);
  if (!p.choices) return specKnob(p, name, get, change, hint, `${small ? '' : 'big '}ring ${p.label === 'level' ? 'orange' : 'blue'}`, target, preset);
  const choice = (c: SynthChoice, value: number) => ({ value, label: `choice.${c as Exclude<SynthChoice, Beat>}` as const, name: BEAT_NAMES[c] });
  return labelled(name, movingSelect(name, p.choices.map(choice), get, change, target));
}

/** Nombre completo de un parámetro, con el de su grupo si hay varios que se llaman igual. */
export function synthParamName(synth: SynthId, id: string): string {
  const p = SYNTHS[synth].params.find((x) => x.id === id);
  if (!p) return id;
  const own = t(paramLabel(p.label));
  const n = id.at(-1)!;
  const numbered = /\d$/.test(id);
  const stage = /(Attack|Decay|Sustain|Release)$/.test(id);
  if (id.startsWith('macro')) return `M${n}`;
  if (synth === 'drum') return id === 'body' || id === 'bodyDecay' ? `${t('synth.drumBody')} · ${own}`
    : /^(noise|hits|gap|width)/.test(id) ? `${t('choice.noise')} · ${own}` : /^(metal|clash)/.test(id) ? `${t('choice.metal')} · ${own}` : own;
  if (synth === 'fm') return numbered || stage ? `${t('synth.operator', { n: /\d/.exec(id)![0] })} · ${own}` : id.startsWith('lfo') ? `${t('synth.lfo')} · ${own}` : own;
  const group = stage && id.startsWith('amp') ? t('envelope.volume') : stage && id.startsWith('filter') ? t('synth.filterEnvelope')
    : stage ? t('synth.envelopeN', { n: id[3] }) : id.startsWith('mod') ? `${t('synth.modulation')} ${/\d+$/.exec(id)![0]}`
      : synth === 'kick' ? (numbered ? t('synth.stage', { n }) : '')
        : id.startsWith('lfo') ? (numbered ? t('synth.lfoN', { n }) : t('synth.lfo'))
          : id.startsWith('sub') ? t('synth.subOsc') : id.startsWith('noise') ? t('choice.noise')
            : numbered && synth === 'wave' && /^(filter|cutoff|resonance|drive|mix|tracking)\d$/.test(id) ? t('synth.filterN', { n })
              : numbered ? t('synth.oscillator', { n }) : '';
  return group ? `${group} · ${own}` : own;
}

/** Los ajustes de un preset, en el idioma en que ya cantaba el canal. */
export const keepLanguage = (channel: Channel, params: SynthParams): SynthParams =>
  ('language' in params ? { ...params, language: channel.synth?.params.language ?? 0 } : params);

/** Para la ventana de un canal que es un sintetizador: sus pestañas y la barra de presets. */
export function createSynthUi(channel: Channel, synth: Exclude<SynthId, 'plugin'>, hint: Hint, open: PresetHost['open'], bank: BankHost, sample: () => PresetSample | undefined, sing: (singer: Singer) => void, words: { get(): string | undefined; set(words: string): void }): { tabs: WindowTab[]; presets: PresetBar; refresh(): void } {
  const controls = new Set<Control>();
  const use = (c: Control) => {
    controls.add(c);
    return c.el;
  };
  const make = (id: string, small = false): Control => {
    const p: SynthSpec = (SYNTHS[synth].params).find((x) => x.id === id)!;
    // Si el canal deja de ser un sintetizador, su ventana tarda un instante en cerrarse.
    return synthControl(p, {
      get: () => channel.synth?.params[id] ?? p.reset, change: (value) => channel.setSynth({ [id]: value }), hint, target: () => channel.target(`synth.${id}`), small,
      preset: () => presetValue(channel, id),
    });
  };
  const control = (id: string) => use(make(id));
  /** Con nombre: hay mandos que se llaman igual en varios. */
  const group = (title: Key, ids: string[], args?: Args) => {
    const heading = tag(document.createElement('h3'), 'text', title, args);
    const el = div('box synth-group', heading, div('synth-controls', ...ids.map(control)));
    el.setAttribute('role', 'group');
    return tag(el, 'label', title, args);
  };
  const adsr = (prefix: string) => ['Attack', 'Decay', 'Sustain', 'Release'].map((stage) => prefix + stage);
  const page = (...rows: Node[]) => {
    const piano = createPiano(channel, hint);
    controls.add(piano);
    requestAnimationFrame(piano.center);
    const root = document.createElement('span');
    const show = () => { root.textContent = t('root', { note: noteName(channel.params.root) }); };
    show();
    controls.add({ el: root, refresh: show });
    const follows = followsMain(channel);
    controls.add(follows);
    return div('tab-synth', ...rows, div('synth-keys', div('line', root, follows.el), piano.el));
  };

  const trio = (): WindowTab[] => [{
    id: 'oscillators', label: () => t('synth.oscillators'), icon: ICONS.oscillators,
    createGui: () => page(
      div('synth-row', ...[1, 2, 3].map((n) =>
        group('synth.oscillator', ['shape', 'level', 'pan', 'coarse', 'fine', 'width'].map((id) => id + n), { n }))),
      div('synth-row wide', group('synth.unison', ['voices', 'detune', 'spread', 'random']), group('synth.notes', ['mono', 'glide']))),
  }, {
    id: 'filter', label: () => t('synth.shaping'), icon: ICONS.shape,
    createGui: () => page(
      div('synth-row', group('synth.filter', ['filter', 'cutoff', 'resonance', 'amount', 'tracking'])),
      div('synth-row', group('synth.filterEnvelope', adsr('filter')), group('envelope.volume', adsr('amp'))),
      div('synth-row', group('synth.lfo', ['lfoShape', 'lfoRate', 'lfoFade', 'lfoPitch', 'lfoCutoff', 'lfoLevel'])),
      div('synth-row', group('pitch', ['pitchAmount', 'pitchTime']), group('param.output', ['drive', 'driveShape', 'lowCut', 'output']))),
  }];

  const stage = (n: number, ...more: string[]) => group('synth.stage', [...['boost', 'boostFreq', 'drive', 'driveShape'].map((id) => id + n), ...more], { n });
  const kick = (): WindowTab[] => [{
    id: 'body', label: () => t('synth.body'), icon: ICONS.body,
    createGui: () => page(
      div('synth-row', group('pitch', ['shape', 'freq', 'sweep', 'sweepHold', 'drop', 'curve', 'slide']),
        group('envelope.volume', ['hold', 'decay', 'tail', 'length', 'release', 'mode'])),
      div('synth-row', group('synth.click', ['click', 'clickFreq', 'clickTime']), group('choice.noise', ['noise', 'noiseFreq', 'noiseTime']),
        group('synth.tailVoice', ['voice', 'voiceFreq', 'voiceDelay', 'voiceRise']))),
  }, {
    id: 'drive', label: () => t('synth.driving'), icon: ICONS.drive,
    createGui: () => page(
      div('synth-row', stage(1, 'bias'), stage(2)),
      div('synth-row', group('synth.filter', ['tone', 'toneTail', 'toneTime', 'lowCut']), group('param.output', ['sub', 'body', 'bodyFreq', 'clip', 'output']))),
  }];

  const drum = (): WindowTab[] => [{
    id: 'body', label: () => t('synth.drumTab'), icon: ICONS.body,
    createGui: () => {
      const el = page(
      div('synth-row', group('synth.drumBody', ['body', 'shape', 'freq', 'sweep', 'drop', 'bodyDecay', 'second', 'ratio', 'click']),
        group('choice.noise', ['noise', 'noiseFilter', 'noiseFreq', 'noiseResonance', 'noiseAttack', 'noiseDecay', 'hits', 'gap', 'width'])));
      el.classList.add('drum-page');
      return el;
    },
  }, {
    id: 'drive', label: () => t('synth.metalTab'), icon: ICONS.drive,
    createGui: () => page(
      div('synth-row', group('choice.metal', ['metal', 'metalFreq', 'clash', 'metalCut', 'metalDecay'])),
      div('synth-row', group('param.output', ['drive', 'driveShape', 'lowCut', 'tone', 'output']), group('synth.notes', ['mode', 'release']))),
  }];

  const guitar = (): WindowTab[] => [{
    id: 'string', label: () => t('synth.stringTab'), icon: ICONS.oscillators,
    createGui: () => page(
      div('synth-row', group('synth.string', ['decay', 'damping', 'tracking', 'release']), group('synth.pick', ['position', 'tone', 'pick'])),
      div('synth-row', group('synth.notes', ['mono', 'glide']), group('synth.vibrato', ['lfoRate', 'lfoFade', 'lfoPitch']))),
  }, {
    id: 'amp', label: () => t('synth.ampTab'), icon: ICONS.drive,
    createGui: () => page(
      div('synth-row', group('synth.instrument', ['kind']), group('synth.box', ['body', 'bodyFreq']),
        group('synth.amp', ['pickup', 'drive', 'driveShape', 'cutoff'])),
      div('synth-row', group('param.output', ['spread', 'output']))),
  }, {
    id: 'pedals', label: () => t('synth.pedals'), icon: ICONS.pedals,
    createGui: () => page(
      div('synth-row', group('effect.compressor', ['compOn', 'comp']), group('synth.wah', ['wahOn', 'wah', 'wahResonance']),
        group('effect.chorus', ['chorusOn', 'chorusRate', 'chorusMix']), group('effect.phaser', ['phaserOn', 'phaserRate', 'phaserMix'])),
      div('synth-row', group('synth.tremolo', ['tremoloOn', 'tremoloRate', 'tremoloDepth']),
        group('effect.delay', ['delayOn', 'delayTime', 'delayFeedback', 'delayMix']), group('effect.reverb', ['reverbOn', 'reverbSize', 'reverbMix']))),
  }];

  /** Lo que canta: el texto se reparte en las notas del patrón, de la primera a la última. */
  function singing(): HTMLElement {
    const text = document.createElement('textarea');
    text.rows = 4;
    tag(text, 'label', 'voice.text');
    const info = div('dim');
    const read = () => READ[channel.synth?.params.language ?? 0];
    const show = () => {
      if (document.activeElement !== text) text.value = writtenText(channel.notes, words.get(), read());
      text.placeholder = t('voice.placeholder');
      const notes = new Set(channel.notes.map((n) => n.start)).size;
      info.textContent = t(notes === 0 ? text.value ? 'voice.waiting' : 'voice.noNotes' : 'voice.count', { notes, syllables: splitText(text.value, read()).length });
    };
    const spell = () => {
      words.set(text.value);
      const said = spread(channel.notes.map((n) => n.start), text.value, read());
      channel.notes.forEach((n, i) => {
        if (said[i]) n.text = said[i];
        else delete n.text;
      });
      channel.edited();
      show();
    };
    text.oninput = spell;
    // La letra se vuelve a partir como en ese idioma.
    const pick = labelled('language', createSelect('language', READ.map((l, value) => ({ value, label: 'language' as const, name: LANGUAGES[l] })),
      () => channel.synth?.params.language ?? 0, (value) => {
        channel.setSynth({ language: value });
        if (text.value) spell();
        offer();
      }));
    use(pick);
    // Otro patrón, otras notas o deshacer.
    const leave = channel.onChange(() => (text.isConnected ? show() : shown && leave()));
    let shown = false;
    requestAnimationFrame(() => { shown = true; });
    show();
    const recorded = div('lyrics-row');
    /** Las voces grabadas que cantan en ese idioma, si hay. */
    function offer(): void {
      const singers = singersOf(read());
      recorded.hidden = singers.length === 0;
      let chosen = 0;
      const which = labelled('singer', createSelect('singer', singers.map((s, value) => ({ value, label: s.woman ? 'singer.woman' as const : 'singer.man' as const })),
        () => chosen, (value) => { chosen = value; }));
      recorded.replaceChildren(which.el, keyButton('singer.sing', () => sing(singers[chosen])));
    }
    offer();
    return div('lyrics', div('lyrics-row', pick.el, recorded), text, info);
  }
  const voice = (): WindowTab[] => [{
    id: 'voice', label: () => t('synth.voiceTab'), icon: ICONS.voice,
    createGui: () => page(
      singing(),
      div('synth-row', group('synth.timbre', ['size', 'tone', 'tension', 'ring', 'nasal', 'breath', 'voicing', 'growl']), group('synth.consonants', ['consonants', 'slow']))),
  }, {
    id: 'singing', label: () => t('synth.singingTab'), icon: ICONS.oscillators,
    createGui: () => page(
      div('synth-row', group('synth.notes', ['mono', 'glide', 'scoop', 'human']), group('synth.vibrato', ['vibrato', 'vibratoRate', 'vibratoDelay'])),
      div('synth-row', group('envelope.volume', ['attack', 'release']), group('synth.choir', ['choir', 'detune', 'spread']), group('param.output', ['output']))),
  }];

  /** De dónde salen sus samples: un SoundFont, con sus presets, o una carpeta con SFZ. */
  function source(): HTMLElement {
    const name = document.createElement('b');
    const status = div('status');
    status.setAttribute('role', 'status');
    const preset = document.createElement('select');
    tag(preset, 'label', 'multi.preset');
    let shown: BankSource | undefined;
    const show = () => {
      name.textContent = name.title = bank.name() ?? t('multi.none');
      name.classList.toggle('none', !bank.name());
      const now = bank.source();
      preset.hidden = !now || now.source.names.length < 2;
      if (now && now.source !== shown) preset.replaceChildren(...now.source.names.map((n, i) => new Option(n, String(i))));
      shown = now?.source;
      if (now) preset.value = String(now.index);
    };
    const run = async (work: () => Promise<void>) => {
      status.textContent = t('multi.loading');
      try {
        await work();
        status.textContent = '';
      } catch (e) {
        status.textContent = (e as Error).message;
      }
      show();
    };
    const key = (text: Key, tip: Key, pick: () => Promise<BankSource | undefined>) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      b.onclick = () => {
        // El selector, ya: después de esperar a algo, el navegador no lo abre.
        const picked = pick();
        void run(async () => {
          const from = await picked;
          if (from) await bank.put(from);
        });
      };
      return tag(tag(b, 'text', text), 'title', tip);
    };
    preset.onchange = () => {
      const now = bank.source();
      if (now) void run(() => bank.put(now.source, Number(preset.value)));
    };
    controls.add({ el: name, refresh: show });
    show();
    const touch = matchMedia('(pointer: coarse)').matches;
    const el = div('box bank', div('line', name, preset), div('line',
      key('multi.font', 'multi.font.tip', async () => {
        const file = await pickAny(touch ? '' : '.sf2');
        return file && fontSource(file);
      }),
      key('multi.sfz', 'multi.sfz.tip', async () => {
        const folder = await pickFolder('folders');
        if (!folder) return undefined;
        const found = [];
        for await (const { file } of walk(browse(folder))) if (isSfz(file.name)) found.push(file);
        return sfzSource(found);
      })), status);
    dropSound(el, (sound) => void run(() => bank.load(sound)));
    return el;
  }
  /** Un dibujo por algoritmo: arriba, el que mueve; abajo, los que se oyen. */
  function algorithms(): HTMLElement {
    const el = div('algorithms');
    el.setAttribute('role', 'radiogroup');
    tag(el, 'label', 'synth.algorithm');
    const current = () => channel.synth?.params.algorithm ?? 0;
    const buttons = ALGORITHM_ROUTES.map((routes, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.ariaLabel = b.title = BEAT_NAMES[ALGORITHMS[i]]!;
      b.innerHTML = diagram(routes);
      b.onclick = () => channel.setSynth({ algorithm: i });
      b.onkeydown = (e) => {
        const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!by) return;
        e.preventDefault();
        const next = buttons[(i + by + buttons.length) % buttons.length];
        next.click();
        next.focus();
      };
      return b;
    });
    el.append(...buttons);
    const refresh = () => buttons.forEach((b, i) => {
      b.ariaChecked = String(i === current());
      b.tabIndex = i === current() ? 0 : -1;
    });
    refresh();
    return use({ el, refresh });
  }
  const fm = (): WindowTab[] => [{
    id: 'operators', label: () => t('synth.operators'), icon: ICONS.operators,
    createGui: () => {
      const operator = (n: number) => {
        const el = group('synth.operator', ['ratio', 'fine', 'level', 'velocity'].map((id) => id + n).concat(adsr(`op${n}`)), { n });
        const refresh = () => el.classList.toggle('heard', carriers(channel.synth?.params.algorithm ?? 0).some((c) => c === n));
        refresh();
        controls.add({ el, refresh });
        return el;
      };
      const el = page(
        div('synth-row wide', div('box synth-group', algorithms()), group('synth.timbre', ['feedback', 'bright', 'tracking'])),
        div('synth-row fm-row', ...OPERATORS.map(operator)));
      el.classList.add('wave-page', 'fm-page');
      return el;
    },
  }, {
    id: 'common', label: () => t('synth.fmTab'), icon: ICONS.shape,
    createGui: () => page(
      div('synth-row', group('synth.unison', ['voices', 'detune', 'spread']), group('synth.notes', ['mono', 'glide']), group('param.output', ['output'])),
      div('synth-row', group('synth.lfo', ['lfoRate', 'lfoFade', 'lfoPitch', 'lfoLevel', 'lfoTone']))),
  }];
  /** El sample de un granular: cuál es, cómo es y por dónde empieza. */
  function grainSource(): HTMLElement {
    const name = document.createElement('b');
    const status = div('status');
    status.setAttribute('role', 'status');
    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'key';
    tag(load, 'text', 'impulse.load');
    const wave = div('');
    const mark = div('grain-mark');
    const view = div('grain-view', wave, mark);
    const run = async (work: Promise<void>) => {
      try {
        await work;
        status.textContent = '';
      } catch (e) {
        status.textContent = (e as Error).message;
      }
    };
    load.onclick = async () => {
      const file = await pickAny(matchMedia('(pointer: coarse)').matches ? '' : AUDIO_EXTENSIONS.join(','));
      if (file) await run(bank.load(soundOf(file)));
    };
    const el = div('box bank', div('line', name, load), view, status);
    dropSound(el, (sound) => void run(bank.load(sound)));
    const seek = (e: PointerEvent) => {
      const { left, width } = view.getBoundingClientRect();
      channel.setSynth({ position: Math.min(1, Math.max(0, (e.clientX - left) / width)) });
    };
    view.onpointerdown = (e) => {
      view.setPointerCapture(e.pointerId);
      seek(e);
    };
    view.onpointermove = (e) => { if (view.hasPointerCapture(e.pointerId)) seek(e); };
    let drawn: SampleData | undefined;
    const show = () => {
      const empty = bank.empty();
      name.textContent = name.title = empty ? t('grain.none') : channel.name;
      name.classList.toggle('none', empty);
      view.hidden = empty;
      mark.style.left = `${(channel.synth?.params.position ?? 0) * 100}%`;
      if (empty || drawn === channel.sample) return;
      drawn = channel.sample;
      wave.innerHTML = `<svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><path d="${wavePath(drawn, 0, channel.seconds, 340)}"/></svg>`;
    };
    controls.add({ el, refresh: show });
    show();
    return el;
  }
  const grain = (): WindowTab[] => [{
    id: 'grain', label: () => t('synth.grain'), icon: ICONS.grain,
    createGui: () => {
      const el = page(
      grainSource(),
      div('synth-row', group('synth.grains', ['position', 'speed', 'size', 'density', 'soft', 'direction']), group('synth.random2', ['spray', 'jitter', 'scatter', 'octaves', 'spread'])),
      div('synth-row', group('envelope.volume', adsr('amp')), group('synth.notes', ['mono', 'glide']), group('param.output', ['cutoff', 'output'])));
      el.classList.add('grain-page');
      return el;
    },
  }];
  const multi = (): WindowTab[] => [{
    id: 'bank', label: () => t('synth.multi'), icon: ICONS.keys,
    createGui: () => page(
      source(),
      div('synth-row', group('synth.notes', ['velocity', 'mono', 'glide']), group('envelope.volume', ['attack', 'release']), group('synth.filter', ['cutoff', 'resonance'])),
      div('synth-row', group('synth.vibrato', ['lfoRate', 'lfoFade', 'lfoPitch']), group('param.output', ['width', 'output']))),
  }];

  const wave = () => createWaveTabs({
    channel, hint, use, page, control: make, nameOf: (id) => paramLabel(SYNTHS.wave.params.find((x) => x.id === id)!.label),
  });

  return {
    tabs: { trio, kick, wave, guitar, voice, multi, fm, drum, grain }[synth](),
    presets: createPresetBar({
      kind: `synth.${synth}`, owner: channel, factory: factory(synth), listed: true,
      title: () => channel.name, open,
      // El canal se llama como lo que suena, mientras no se le haya puesto otro nombre.
      picked(name, before) {
        const plain = t(`synth.${synth}`);
        if (channel.name === plain || channel.name === before) channel.describe(name ?? plain, channel.color);
      },
      ...(playsSample(synth) && { sample }),
      // El idioma es de la letra, no del sonido.
      get: () => ({ ...readSynthParams(synth, channel.synth?.params), ...(synth === 'voice' && { language: 0 }) }), set: (values) => channel.setSynth(keepLanguage(channel, readSynthParams(synth, values))),
    }),
    refresh() { for (const c of controls) c.refresh(); },
  };
}
