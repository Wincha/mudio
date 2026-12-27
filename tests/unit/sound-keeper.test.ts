import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundKeeper, type Sink } from '../../src/core/sound-keeper.ts';

/** Una salida como la de Chromium: sin tarjeta, el reloj se para, y lo que tenga abierto no vuelve solo al enchufarla. */
class FakeOutput implements Sink {
  state = 'suspended';
  /** Los equipos que hay; '' es el del sistema. */
  there = new Set(['', 'cascos']);
  sink: string | { type: 'none' } = '';
  /** Los que conoce: los que había la primera vez que se le pidió uno, si nadie avisa de que han cambiado. */
  private known: Set<string> | undefined;
  asked: unknown[] = [];
  /** Si al reanudar vuelve a abrir la tarjeta. Chromium no: dice que está en marcha, con el reloj parado. */
  reopens = false;
  /** Lo que tiene abierto funciona; y es de verdad: sin tarjeta, Chromium finge la del sistema, y su reloj corre. */
  private open = true;
  private real = true;
  private time = 0;
  private from = performance.now();

  private get moves(): boolean { return this.state === 'running' && (typeof this.sink === 'object' || this.open); }
  private hold(): void {
    if (this.moves) this.time += (performance.now() - this.from) / 1000;
    this.from = performance.now();
  }
  get currentTime(): number {
    this.hold();
    return this.time;
  }
  /** Se va un equipo. `aware`, si el navegador se entera y suspende; si no, dice que sigue en marcha. */
  unplug(id: string, aware: boolean): void {
    this.hold();
    this.there.delete(id);
    if (this.sink !== id) return;
    this.open = this.real = false;
    if (aware) this.state = 'suspended';
  }
  async resume(): Promise<void> {
    this.asked.push('resume');
    if (this.state === 'running') return;
    this.hold();
    if (this.reopens) this.open = this.real = this.there.has('');
    this.state = 'running';
  }
  async suspend(): Promise<void> {
    this.asked.push('suspend');
    this.hold();
    this.state = 'suspended';
  }
  /** Suena por una tarjeta de verdad. */
  get audible(): boolean { return this.moves && this.real; }
  outputs = async () => this.there.size;
  setSinkId? = async (id: string | { type: 'none' }): Promise<void> => {
    this.asked.push(typeof id === 'string' ? id : 'none');
    this.known ??= new Set(this.there);
    if (id === this.sink) return;
    if (typeof id === 'string' && !(this.known.has(id) && (id === '' || this.there.has(id)))) throw new DOMException('no está', 'NotFoundError');
    this.hold();
    this.sink = id;
    this.open = true;
    this.real = typeof id === 'string' && this.there.has(id);
  };
}

const said: string[] = [];
const host = { lost: () => said.push('perdida'), back: () => said.push('vuelve'), fell: () => said.push('la del sistema') };
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

describe('el sonido vuelve solo', () => {
  let ctx: FakeOutput;
  let keeper: SoundKeeper;
  const begin = async (chosen = '') => {
    if (chosen) await ctx.setSinkId!(chosen);
    keeper = new SoundKeeper(ctx, chosen, chosen, ctx.outputs);
    keeper.start(host);
    await ctx.resume();
    await seconds(3);
    ctx.asked = [];
  };
  const sounds = async () => {
    const before = ctx.currentTime;
    await seconds(0.5);
    return ctx.currentTime > before && ctx.audible;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    said.length = 0;
    ctx = new FakeOutput();
  });
  /** Era la única. */
  const only = () => { ctx.there = new Set(['']); };
  afterEach(() => {
    keeper.stop();
    vi.useRealTimers();
  });

  it('sonando bien, no toca nada', async () => {
    await begin();
    await seconds(60);
    expect(ctx.asked).toEqual([]);
    expect(said).toEqual([]);
  });

  it('antes del primer gesto no intenta sonar', async () => {
    keeper = new SoundKeeper(ctx, '', '', ctx.outputs);
    keeper.start(host);
    await seconds(60);
    expect(ctx.asked).toEqual(['']);
    expect(ctx.state).toBe('suspended');
  });

  for (const aware of [true, false]) {
    it(`si la tarjeta se va y vuelve ${aware ? 'y el navegador lo suspende' : 'y el navegador dice que sigue en marcha'}`, async () => {
      only();
      await begin();
      ctx.unplug('', aware);
      await seconds(20);
      expect(await sounds()).toBe(false);
      expect(said).toEqual(['perdida']);
      ctx.there.add('');
      keeper.changed();
      await seconds(5);
      expect(await sounds()).toBe(true);
      expect(said).toEqual(['perdida', 'vuelve']);
    });
  }

  it('aunque nadie avise de que ha vuelto', async () => {
    only();
    await begin();
    ctx.unplug('', false);
    await seconds(20);
    ctx.there.add('');
    await seconds(6);
    expect(await sounds()).toBe(true);
  });

  it('si al volver a abrirla el navegador la finge, se abre otra vez al cambiar los equipos', async () => {
    await begin();
    // Queda otra, que no se puede usar todavía.
    ctx.unplug('', false);
    await seconds(20);
    expect(await sounds()).toBe(false);
    ctx.there.add('');
    keeper.changed();
    await seconds(3);
    expect(await sounds()).toBe(true);
    ctx.asked = [];
    await seconds(60);
    expect(ctx.asked.length).toBeLessThan(5);
  });

  it('un cambio de equipos sin haberse perdido nada no corta lo que suena', async () => {
    await begin();
    keeper.changed();
    await seconds(20);
    expect(ctx.asked).toEqual([]);
  });

  it('un corte de un momento se arregla sin decir nada', async () => {
    await begin();
    ctx.unplug('', false);
    ctx.there.add('');
    await seconds(6);
    expect(await sounds()).toBe(true);
    expect(said).toEqual([]);
  });

  it('sin la elegida suena por la del sistema, y al volver, otra vez por ella', async () => {
    await begin('cascos');
    ctx.unplug('cascos', true);
    await seconds(6);
    expect(await sounds()).toBe(true);
    expect(ctx.sink).toBe('');
    expect(said).toEqual(['la del sistema']);
    ctx.asked = [];
    await seconds(60);
    expect(ctx.asked).toEqual([]);
    keeper.changed();
    // Windows avisa antes de que se pueda usar.
    await seconds(2);
    ctx.there.add('cascos');
    await seconds(4);
    expect(ctx.sink).toBe('cascos');
    expect(await sounds()).toBe(true);
    expect(said).toEqual(['la del sistema']);
  });

  it('la elegida que no estaba al abrir se usa en cuanto aparece', async () => {
    ctx.there.delete('cascos');
    keeper = new SoundKeeper(ctx, 'cascos', '', ctx.outputs);
    keeper.start(host);
    await ctx.resume();
    await seconds(3);
    ctx.there.add('cascos');
    keeper.changed();
    await seconds(2);
    expect(ctx.sink).toBe('cascos');
  });

  it('elegir otra se queda con ella; una que no se puede usar, no', async () => {
    await begin();
    await keeper.choose('cascos');
    expect(ctx.sink).toBe('cascos');
    ctx.there.delete('otra');
    await expect(keeper.choose('otra')).rejects.toThrow();
    ctx.unplug('cascos', true);
    ctx.there.add('cascos');
    await seconds(6);
    expect(ctx.sink).toBe('cascos');
    expect(await sounds()).toBe(true);
  });

  it('donde no se puede elegir tarjeta, suspende y reanuda', async () => {
    ctx.setSinkId = undefined;
    ctx.outputs = async () => 0;
    ctx.reopens = true;
    await begin();
    ctx.unplug('', false);
    ctx.there.add('');
    await seconds(8);
    expect(await sounds()).toBe(true);
  });

  it('a mano, la cierra y la abre aunque parezca que va', async () => {
    only();
    await begin();
    expect(await Promise.race([keeper.reopen(), seconds(5).then(() => 'tarde')])).toBe(true);
    expect(ctx.asked.slice(0, 2)).toEqual(['none', '']);
    ctx.unplug('', false);
    const again = keeper.reopen();
    await seconds(10);
    expect(await again).toBe(false);
  });
});
