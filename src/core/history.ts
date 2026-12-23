import type { ChangeName } from './change-names.ts';

const LIMIT = 200;
/** Letras que caben entre todos los pasos: un proyecto grande pesa un mega, y doscientos serían demasiado. Los primeros, siempre. */
const MOST = 64e6;
const LEAST = 20;

interface Entry {
  state: string;
  /** Patrón en el que se hizo el cambio que llevó a este estado. */
  pattern: number;
  /** Qué cambió desde el paso anterior. */
  name: ChangeName;
  /** Cuándo, en milisegundos desde 1970. */
  time: number;
}

/** Historial de instantáneas del proyecto, ya convertidas a texto. */
export class History {
  private readonly entries: Entry[];
  private at = 0;

  constructor(state: string, private readonly now = Date.now) {
    this.entries = [{ state, pattern: 0, name: { kind: 'start' }, time: now() }];
  }

  get state(): string { return this.entries[this.at].state; }
  get canUndo(): boolean { return this.at > 0; }
  get canRedo(): boolean { return this.at < this.entries.length - 1; }
  /** Todos los pasos, del primero al último; `position` es el que se ve ahora. */
  get steps(): readonly { name: ChangeName; time: number }[] { return this.entries.map(({ name, time }) => ({ name, time })); }
  get position(): number { return this.at; }

  /** Anota un estado nuevo, si es distinto, y olvida lo deshecho. */
  push(state: string, pattern: number, name: ChangeName = { kind: 'change' }): void {
    if (state === this.state) return;
    this.entries.splice(this.at + 1, Infinity, { state, pattern, name, time: this.now() });
    let weight = this.entries.reduce((sum, e) => sum + e.state.length, 0);
    while (this.entries.length > LIMIT + 1 || (weight > MOST && this.entries.length > LEAST + 1)) weight -= this.entries.shift()!.state.length;
    this.at = this.entries.length - 1;
  }

  /** El paso de antes del que se ve. */
  get before(): string | undefined { return this.entries[this.at - 1]?.state; }

  /** Rehace el último paso, que todavía no se ha acabado. Si queda como estaba antes, desaparece. */
  amend(state: string, pattern: number, name: ChangeName = { kind: 'change' }): void {
    if (this.at === 0 || this.canRedo) return this.push(state, pattern, name);
    if (state === this.before) {
      this.entries.pop();
      this.at--;
    } else this.entries[this.at] = { state, pattern, name, time: this.now() };
  }

  undo(): { state: string; pattern: number } | undefined {
    return this.canUndo ? this.goTo(this.at - 1) : undefined;
  }

  redo(): { state: string; pattern: number } | undefined {
    return this.canRedo ? this.goTo(this.at + 1) : undefined;
  }

  /**
   * Va a ese paso. El patrón es el del cambio más cercano de los que se deshacen o se rehacen,
   * para enseñar dónde se nota. Nada si ya está ahí o no existe.
   */
  goTo(step: number): { state: string; pattern: number } | undefined {
    if (!Number.isInteger(step) || step < 0 || step >= this.entries.length || step === this.at) return undefined;
    const back = step < this.at;
    this.at = step;
    return { state: this.state, pattern: this.entries[back ? step + 1 : step].pattern };
  }
}
