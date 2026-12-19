const LIMIT = 200;

interface Entry {
  state: string;
  /** Patrón en el que se hizo el cambio que llevó a este estado. */
  pattern: number;
}

/** Historial de instantáneas del proyecto, ya convertidas a texto. */
export class History {
  private readonly entries: Entry[];
  private at = 0;

  constructor(state: string) {
    this.entries = [{ state, pattern: 0 }];
  }

  get state(): string { return this.entries[this.at].state; }
  get canUndo(): boolean { return this.at > 0; }
  get canRedo(): boolean { return this.at < this.entries.length - 1; }

  /** Anota un estado nuevo, si es distinto, y olvida lo deshecho. */
  push(state: string, pattern: number): void {
    if (state === this.state) return;
    this.entries.splice(this.at + 1, Infinity, { state, pattern });
    if (this.entries.length > LIMIT + 1) this.entries.shift();
    this.at = this.entries.length - 1;
  }

  undo(): Entry | undefined {
    if (!this.canUndo) return undefined;
    const { pattern } = this.entries[this.at--];
    return { state: this.state, pattern };
  }

  redo(): Entry | undefined {
    if (!this.canRedo) return undefined;
    return { ...this.entries[++this.at] };
  }
}
