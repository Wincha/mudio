import type { AudioOutput } from '../engines/audio-system.ts';
import { trackTarget } from '../core/automation.ts';
import type { Channel } from '../core/channel.ts';
import type { Compression } from '../core/codecs.ts';
import { isMixer } from '../core/folders.ts';
import { FLOOR, MeterChannel } from '../core/meter.ts';
import { gainOf, INPUTS, MASTER, MAX_VOLUME, TRACKS, type Mixer, type TrackInput, type TrackState } from '../core/mixer.ts';
import { t, tag } from '../i18n/index.ts';
import { formatPan } from './channel-controls.ts';
import { div, keyButton } from './dom.ts';
import { dragValue, knob, type Control } from './drag-value.ts';
import { createEffectList, type TrackNames } from './effects.ts';
import { createRouting } from './routing.ts';
import { openRename } from './forms.ts';
import { dropFrame, nextFrame } from './frames.ts';
import { createMover } from './mover.ts';
import { moveIn } from './keyboard.ts';
import { movingLed } from './knobs.ts';
import { isMod } from './keys.ts';
import { onMenu } from './long-press.ts';
import { followLevels, formatDb, place } from './meter.ts';
import { trackName } from './names.ts';
import { createMixerFiles } from './mixer-files.ts';
import { openMenu } from './popup.ts';
import { CHAINS, chainEffects, type ChainGroup, type ChainId } from '../core/chains.ts';
import { createSelect, type Choice } from './select.ts';

export interface MixerHost {
  ctx: AudioOutput;
  channels(): Channel[];
  selected(): Channel | undefined;
  hint(text: string): void;
  /** Pasa a un clip de audio lo que suena por esa pista, con sus efectos. */
  freeze(track: number, name: string): void;
  /** Compara la canción con otra ya acabada. */
  reference(): void;
  /** Con qué se comprimen los archivos que se guarden. */
  compression(): Compression;
}

export interface MixerView {
  el: HTMLElement;
  refresh(): void;
  /** La pista elegida, la de los efectos que se ven. */
  current(): number;
  destroy(): void;
}

/** Lo que ocupa el mando del fader, en píxeles. */
const THUMB = 24;

type PageId = 'effects' | 'output';
/** La última pestaña vista, para la próxima vez. */
let lastPage: PageId = 'effects';
/** Los efectos copiados de una pista, para ponerlos en otras, también de otra canción. */
let copied: { name: string; effects: TrackState['effects'] } | undefined;

/** Mezclador: una tira por pista, con la general fija a la izquierda, y los efectos y la salida de la elegida. */
export function createMixerView(mixer: Mixer, { ctx, channels, selected, hint, freeze, compression, reference }: MixerHost): MixerView {
  const area = div('strips');
  const { describe, used } = mixerNames(mixer, channels);
  const effects = createEffectList(mixer, hint, { describe, used });
  const routing = createRouting(mixer, { hint, describe, used });
  const files = createMixerFiles(mixer, compression, hint);
  const heading = document.createElement('span');
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'slots-files';
  more.innerHTML = '<svg viewBox="0 0 16 16"><path d="M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10M8.5 10.5 11 13l2.5-2.5"/></svg>';
  more.setAttribute('aria-haspopup', 'menu');
  tag(tag(more, 'label', 'mixer.files'), 'title', 'mixer.files');
  more.onclick = () => {
    const { left, bottom } = more.getBoundingClientRect();
    openMenu(left, bottom, t('mixer.files'), [[
      { title: trackName(current, mixer.tracks[current].name), items: files.track(current) }, { title: t('mixer'), items: files.whole() },
    ]]);
  };
  // Cadenas de efectos ya hechas. Sustituyen a los de la pista, en un solo paso de deshacer.
  const chains = document.createElement('button');
  chains.type = 'button';
  chains.className = 'key slots-chains';
  chains.setAttribute('aria-haspopup', 'menu');
  tag(tag(chains, 'text', 'chains'), 'title', 'chains.tip');
  chains.onclick = () => {
    const { left, bottom } = chains.getBoundingClientRect();
    const track = current;
    const put = (id: ChainId) => {
      mixer.loadTrack(track, { ...mixer.trackState(track), effects: chainEffects(id) });
      // Lo fuerte que quede depende de cómo llegue la mezcla: eso se ajusta mirando.
      if (id in CHAINS.master) hint(t('chains.level', { name: t(`chain.${id}`) }));
      else hint(t('chains.done', { name: t(`chain.${id}`), track: trackName(track, mixer.tracks[track].name) }));
    };
    const groups: ChainGroup[] = track === MASTER ? ['master', 'mix'] : ['mix', 'master'];
    openMenu(left, bottom, t('chains'), [groups.map((group) => ({
      title: t(`chains.${group}`), items: (Object.keys(CHAINS[group]) as ChainId[]).map((id) => ({ label: t(`chain.${id}`), run: () => put(id) })),
    }))]);
  };
  // Con todos los efectos de la pista y sin ellos, para comparar.
  const bypass = document.createElement('button');
  bypass.type = 'button';
  bypass.className = 'led';
  tag(tag(bypass, 'label', 'mixer.fx.on'), 'title', 'mixer.fx.on');
  const turnEffects = (tracks: readonly number[], on: boolean) => { for (const i of tracks) mixer.change(i, { bypassed: on ? undefined : true }); };
  bypass.onclick = () => turnEffects([current], mixer.tracks[current].bypassed === true);
  const title = div('slots-title', bypass, heading, chains, more);
  const pages = { effects: effects.el, output: div('slots-list', routing.el) };
  const tabs = ([['effects', 'effects'], ['output', 'mixer.output']] as const).map(([id, label]) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'fx-tab';
    tab.setAttribute('role', 'tab');
    tag(tab, 'text', label);
    tab.onclick = () => showPage(id);
    return { id, label, tab };
  });
  const tabList = div('fx-tabs', ...tabs.map((x) => x.tab));
  tabList.setAttribute('role', 'tablist');
  const el = div('mixer', area, div('slots', title, tabList, pages.effects, pages.output));
  function showPage(id: PageId): void {
    lastPage = id;
    chains.hidden = bypass.hidden = id !== 'effects';
    for (const { id: own, tab } of tabs) {
      tab.setAttribute('aria-selected', String(own === id));
      pages[own].hidden = own !== id;
    }
    showTitle();
  }
  function showTitle(): void {
    heading.textContent = `${t(tabs.find((x) => x.id === lastPage)!.label)}: ${trackName(current, mixer.tracks[current].name)}`;
    compare.hidden = current !== MASTER;
    const { effects: own, bypassed } = mixer.tracks[current];
    bypass.setAttribute('aria-pressed', String(!bypassed));
    pages.effects.classList.toggle('bypassed', bypassed === true);
    tabs[0].tab.classList.toggle('used', own.some(Boolean));
    tabs[1].tab.classList.toggle('used', routing.changed());
  }
  /** La pista cuyos efectos se ven. Va detrás del canal elegido mientras no se elija otra. */
  let current = MASTER;
  /** Las marcadas para moverlas juntas. La general no entra. */
  const marked = new Set<number>();
  /** A quién le toca lo que se haga en una: a todas las marcadas, si es una de ellas. */
  const together = (i: number): number[] => (marked.has(i) ? [...marked].sort((a, b) => a - b) : [i]);
  const mark = (tracks: readonly number[], on = true) => {
    for (const i of tracks) {
      if (i === MASTER) continue;
      if (on) marked.add(i);
      else marked.delete(i);
    }
    if (marked.size > 1) hint(t('mixer.marked', { count: marked.size }));
    later();
  };
  const group = (i: number, x: number, y: number) => {
    const tracks = together(i);
    const to = freeTrack(mixer, channels());
    if (to === MASTER) return hint(t('mixer.group.full'));
    mixer.tracks[to].name = t('mixer.group.name');
    mixer.group(tracks, to);
    marked.clear();
    current = to;
    refresh();
    strips[to].strip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    openRename({ name: mixer.tracks[to].name }, x, y, (name, color) => mixer.change(to, { name, color }));
  };
  let followed: number | undefined;
  // Lo que entra en la pista del micro o de la tarjeta, arriba de sus efectos.
  const inputChoices: Choice<TrackInput | 'none'>[] = [
    { value: 'none', label: 'mixer.input.none' }, ...INPUTS.map((value) => ({ value, label: `mixer.input.${value}` as const }))];
  const input = createSelect('mixer.input', inputChoices, () => mixer.tracks[current].input ?? 'none',
    (value) => mixer.change(current, { input: value === 'none' ? undefined : value }));
  const inputRow = div('track-input', tag(document.createElement('span'), 'text', 'mixer.input'), input.el);
  tag(inputRow, 'title', 'mixer.input.tip');
  const compare = keyButton('reference.compare', reference, 'key track-compare');
  effects.el.prepend(inputRow, compare);

  const strips = mixer.tracks.map((track, i) => {
    const title = () => trackName(i, track.name);
    const number = div('strip-number');
    const label = div('strip-label');
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'strip-name';
    name.append(number, label);

    const menu = (x: number, y: number) => {
      const channel = selected();
      const from = current;
      const sender = { name: trackName(from, mixer.tracks[from].name) };
      const sent = mixer.tracks[from].sends.some((s) => s.track === i);
      const all = together(i);
      const several = all.length > 1 ? ` (${all.length})` : '';
      openMenu(x, y, title(), [[
        [{
          label: t('menu.rename'),
          run: () => openRename({ name: title(), color: track.color }, x, y, (next, color) =>
            // Si se deja el nombre automático, sigue siéndolo.
            mixer.change(i, { name: next === title() ? track.name : next, color })),
        }],
        [
          ...(i === MASTER ? [] : [{ label: t('mixer.mark'), checked: marked.has(i), run: () => mark([i], !marked.has(i)) },
            { label: t('mixer.group') + several, run: () => group(i, x, y) },
            { label: t(several ? 'mixer.soloAll' : 'mixer.solo') + several, run: () => mixer.solo(all) },
            { label: t('menu.freeze'), disabled: !channels().some((c) => c.mixerTrack === i && !c.muted && !c.midi && !c.visual), run: () => freeze(i, title()) }]),
          {
            label: t('mixer.route', { name: channel?.name ?? '' }), disabled: !channel || channel.mixerTrack === i,
            run: () => { if (channel) channel.mixerTrack = i; },
          },
        ],
        ...(from === i || from === MASTER ? [] : [[
          {
            label: t('mixer.route', sender), checked: sent, disabled: !sent && !mixer.canSend(from, i),
            run: () => mixer.setSend(from, i, sent ? undefined : 1),
          },
          { label: t('mixer.only', sender), disabled: !mixer.canSend(from, i), run: () => mixer.sendOnly(from, i) },
        ]]),
        [
          { label: t('mixer.fx.on'), checked: !track.bypassed, run: () => turnEffects(all, track.bypassed === true) },
          { label: t('mixer.fx.copy'), disabled: !track.effects.some(Boolean), run: () => { copied = { name: title(), effects: mixer.trackState(i).effects }; } },
          {
            label: (copied ? t('mixer.fx.pasteFrom', { name: copied.name }) : t('mixer.fx.paste')) + several, disabled: !copied,
            run: () => { for (const to of all) mixer.pasteEffects(to, copied!.effects); },
          },
        ],
        files.track(i),
        [{ label: t('reset'), run: () => mixer.change(i, { volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false }) }],
      ]]);
    };
    onMenu(name, menu);
    name.onclick = (e) => {
      if (i !== MASTER && isMod(e)) {
        // La que se estaba viendo es la primera del grupo.
        if (marked.size === 0 && current !== i) mark([current]);
        mark([i], !marked.has(i));
      } else if (i !== MASTER && e.shiftKey) {
        const [from, to] = [Math.min(current, i), Math.max(current, i)];
        marked.clear();
        return mark(Array.from({ length: to - from + 1 }, (_, n) => from + n));
      } else marked.clear();
      current = i;
      later();
    };

    const led = document.createElement('button');
    led.type = 'button';
    led.className = 'led';
    const on = movingLed(led, () => track.muted, (muted) => { for (const x of together(i)) mixer.change(x, { muted }); }, () => trackTarget(i, 'muted'));
    if (i !== MASTER) onMenu(led, () => mixer.solo(together(i)));

    const pan = knob({
      label: 'pan', min: -100, max: 100, reset: 0, hint, format: formatPan,
      get: () => Math.round(track.pan * 100), change: (v) => mixer.change(i, { pan: v / 100 }), target: () => trackTarget(i, 'pan'),
    });

    const fader = div('fader');
    /** Cómo estaban los faders de las marcadas al coger este. */
    let held: Map<number, number> | undefined;
    const faders = () => new Map(together(i).map((x) => [x, mixer.tracks[x].volume]));
    fader.addEventListener('pointerdown', () => { held = faders(); });
    fader.addEventListener('lostpointercapture', () => { held = undefined; });
    const thumb = fader.appendChild(div('fader-thumb'));
    thumb.style.height = `${THUMB}px`;
    const value = div('strip-value');
    const inDb = (v: number) => formatDb(20 * Math.log10(gainOf(v / 100)));
    const volume = dragValue(fader, {
      label: 'volume', min: 0, max: MAX_VOLUME * 100, reset: 100, hint, format: (v) => `${v} % (${inDb(v)} dB)`,
      get: () => Math.round(track.volume * 100), change: (v) => mixer.shift(held ?? faders(), i, v / 100), target: () => trackTarget(i, 'volume'),
      // El mando va pegado al puntero.
      travel: () => fader.clientHeight - THUMB,
      paint(f, v, fraction) {
        f.style.setProperty('--at', String(fraction));
        value.textContent = inDb(v);
      },
    });

    const sides = [0, 1].map(() => {
      const cover = div('meter-cover');
      return { cover: createMover(cover, 'scaleY(0)', 'scaleY(1)'), bar: div('strip-bar', cover), state: new MeterChannel() };
    });
    const strip = div('strip', name, div('strip-row', led, pan.el), div('strip-body', fader, div('strip-meter', ...sides.map((s) => s.bar))), value);
    strip.setAttribute('role', 'group');
    // Una pista guardada se pone en la tira donde se suelte.
    strip.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files[0];
      if (e.defaultPrevented || !file || !isMixer(file.name)) return;
      e.preventDefault();
      files.open(file, i);
    });

    // El tabulador entra solo en la elegida: hay 126. Con las flechas se cambia de una a otra.
    const stops = [name, led, pan.el, fader];
    name.onkeydown = (e) => {
      const to = moveIn(e, i, strips.length, 'ArrowLeft', 'ArrowRight');
      if (to === undefined) return;
      e.preventDefault();
      current = to;
      strips[to].name.focus();
      later();
    };
    const controls: Control[] = [on, pan, volume];
    let written = '';
    /** `inside`, los canales que entran en cada pista; `from`, las pistas. */
    const refresh = (inside: Map<number, string>, from: Map<number, number[]>) => {
      for (const c of controls) c.refresh();
      const own = title();
      const inward = i === MASTER ? '' : inside.get(i) || (from.get(i) ?? []).map((x) => `← ${x}`).join(' ');
      const [target, source] = [mixer.tracks[current].sends.some((s) => s.track === i), current !== MASTER && track.sends.some((s) => s.track === current)];
      // Casi siempre ha cambiado una, y son 126.
      const now = JSON.stringify([own, t('master'), track.name, inward, track.muted, i === current, marked.has(i), track.bypassed, target, source, track.effects.some(Boolean), track.color]);
      if (now === written) return;
      written = now;
      strip.setAttribute('aria-label', own);
      number.textContent = i === MASTER ? t('master') : String(i);
      // Sin nombre propio, dice qué canales entran en ella y, si no hay, qué pistas.
      label.textContent = track.name || inward;
      name.title = label.textContent && label.textContent !== own ? `${own}: ${label.textContent}` : own;
      led.title = t(i === MASTER ? 'mixer.master' : 'mixer.track', { name: own });
      led.setAttribute('aria-label', led.title);
      strip.classList.toggle('off', track.muted);
      strip.classList.toggle('selected', i === current);
      strip.classList.toggle('marked', marked.has(i));
      name.setAttribute('aria-pressed', String(marked.has(i)));
      strip.classList.toggle('bypassed', track.bypassed === true);
      strip.classList.toggle('target', target);
      strip.classList.toggle('source', source);
      strip.classList.toggle('fx', track.effects.some(Boolean));
      if (track.color) strip.style.setProperty('--tint', track.color);
      else strip.style.removeProperty('--tint');
      for (const el of stops) el.tabIndex = i === current ? 0 : -1;
    };
    return { strip, name, sides, refresh };
  });
  area.append(...strips.map((s) => s.strip));

  // La rueda sobre un mando lo mueve; en el resto, desplaza las pistas.
  area.addEventListener('wheel', (e) => {
    if (e.defaultPrevented || e.deltaX !== 0) return;
    e.preventDefault();
    area.scrollLeft += e.deltaY;
  }, { passive: false });

  const moving = new Set<number>();
  const stopLevels = followLevels(ctx, mixer, ([, left, right, ...rest], now) => {
    const feed = (track: number, l: number, r: number) => {
      strips[track].sides[0].state.feed(l, now);
      strips[track].sides[1].state.feed(r, now);
      if (moving.has(track)) return;
      moving.add(track);
      strips[track].strip.classList.add('live');
    };
    feed(MASTER, left, right);
    for (let i = 0; i < rest.length; i += 3) feed(rest[i], rest[i + 1], rest[i + 2]);
  }, (now) => {
    for (const track of moving) {
      let sounding = false;
      for (const { cover, state } of strips[track].sides) {
        const level = state.level(now);
        cover.to(1 - place(level));
        sounding ||= level > FLOOR;
      }
      if (sounding) continue;
      moving.delete(track);
      strips[track].strip.classList.remove('live');
      // Tapado del todo, como sin nada: con 125 pistas, ninguna callada se queda con su capa.
      for (const { cover } of strips[track].sides) cover.rest();
    }
    return moving.size > 0;
  });
  mixer.watch(true);

  // Arrastrar un mando avisa muchas veces por fotograma, y hay 126 pistas.
  let frame = 0;
  const refresh = () => {
    const routed = selected()?.mixerTrack;
    if (routed !== undefined && routed !== followed) {
      current = routed;
      marked.clear();
    }
    followed = routed;
    const inside = new Map<number, string>();
    for (const c of channels()) inside.set(c.mixerTrack, inside.has(c.mixerTrack) ? `${inside.get(c.mixerTrack)}, ${c.name}` : c.name);
    const from = new Map<number, number[]>();
    mixer.tracks.forEach(({ sends }, i) => { for (const s of sends) from.set(s.track, [...from.get(s.track) ?? [], i]); });
    for (const s of strips) s.refresh(inside, from);
    effects.show(current);
    routing.show(current);
    input.refresh();
    showTitle();
  };
  const later = () => {
    frame ||= nextFrame(() => {
      frame = 0;
      refresh();
    });
  };
  const stopChanges = mixer.onChange(later);
  refresh();
  showPage(lastPage);

  return {
    el, refresh: later,
    current: () => current,
    destroy() {
      mixer.watch(false);
      dropFrame(frame);
      stopLevels();
      stopChanges();
    },
  };
}

/** Las pistas por las que va algo o que ya no están de fábrica. */
function usedTracks(mixer: Mixer, channels: readonly Channel[]): Set<number> {
  return new Set([
    ...channels.map((c) => c.mixerTrack), ...mixer.state.flatMap((s) => [s.track, ...s.sends.map((x) => x.track)])]);
}

/** Las pistas del mixer por su nombre, para las ventanas de los efectos. */
export function mixerNames(mixer: Mixer, channels: () => readonly Channel[]): TrackNames & { contents(track: number): string } {
  /** Canales que entran en una pista. */
  const contents = (i: number) => channels().filter((c) => c.mixerTrack === i).map((c) => c.name).join(', ');
  return {
    contents,
    describe(i) {
      const own = trackName(i, mixer.tracks[i].name);
      const inside = mixer.tracks[i].name ? '' : contents(i);
      return i !== MASTER && inside ? `${own} · ${inside}` : own;
    },
    used: () => usedTracks(mixer, channels()),
  };
}

/** La primera pista por la que no va nadie y que sigue de fábrica; si no hay, la general. */
export function freeTrack(mixer: Mixer, channels: readonly Channel[]): number {
  const used = usedTracks(mixer, channels);
  for (let i = 1; i < TRACKS; i++) if (!used.has(i)) return i;
  return MASTER;
}
