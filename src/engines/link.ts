import type { ToMixer } from '../core/mixer.ts';
import { MAX_VOICES } from '../core/types.ts';
import type { ToProcessor } from '../worklets/protocol.ts';
import { EVERYONE, join, MAIL, mixerMail, partMail, REPORT, type Data, type FromEngine, type ToEngine } from './mail.ts';

/** Por donde se habla con el motor: el puerto de un nodo o lo que haga sus veces. */
export interface EnginePort {
  postMessage(message: ToEngine, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent<FromEngine>) => void) | null;
}

/** Un canal del motor. */
export interface Part {
  /** El audio que vaya en `transfer` se entrega; lo demás se copia. */
  send(message: ToProcessor, transfer?: Transferable[]): void;
  /** Espera a que haya llegado todo lo anterior. */
  flush(): Promise<void>;
  /** Apaga lo que suene y lo cierra. `closed`, cuando ya no queda nada. */
  close(closed?: () => void): void;
}

const isData = (message: ToProcessor | ToMixer): message is Data =>
  message.type === 'sample' || message.type === 'table' || message.type === 'bank' || message.type === 'impulse'
  || (message.type === 'swap' && 'sample' in message);

/** La página hablando con el motor: pone cada mensaje en números y reparte lo que cuenta. */
export class Link {
  /** Los canales abiertos, por su número: los que esperan contestación y a quién avisar cuando se cierre. */
  private readonly parts: ({ pongs: (() => void)[]; closed?: () => void } | undefined)[] = [];
  /** Lo que cuenta del mixer. */
  onReport: (kind: number, numbers: Float64Array, samples: Float32Array) => void = () => {};

  /** `failed` rechaza si el motor falla: quien espere algo de él, también. */
  constructor(private readonly port: EnginePort, private readonly failed?: Promise<never>) {
    port.onmessage = ({ data }) => this.receive(data);
  }

  post(message: ToMixer): void {
    if (isData(message)) this.port.postMessage({ to: EVERYONE, data: message }, []);
    else this.mail(EVERYONE, MAIL[message.type], join(...mixerMail(message)));
  }

  private mail(to: number, kind: number, mail: Float64Array<ArrayBuffer>): void {
    this.port.postMessage({ to, kind, mail }, [mail.buffer]);
  }

  open(): Part {
    const free = this.parts.findIndex((p) => !p);
    const to = free < 0 ? this.parts.length : free;
    const part: { pongs: (() => void)[]; closed?: () => void } = { pongs: [] };
    this.parts[to] = part;
    this.mail(to, MAIL.open, join([MAX_VOICES]));
    let open = true;
    const send = (message: ToProcessor, transfer: Transferable[] = []) => {
      // Cerrado, su número puede ser ya de otro.
      if (!open) return;
      if (isData(message)) this.port.postMessage({ to, data: message }, transfer);
      else this.mail(to, MAIL[message.type], join(...partMail(message)));
    };
    return {
      send,
      flush: async () => {
        if (!open) return;
        const pong = new Promise<void>((resolve) => part.pongs.push(resolve));
        send({ type: 'ping' });
        await (this.failed ? Promise.race([pong, this.failed]) : pong);
      },
      close(closed) {
        part.closed = closed;
        send({ type: 'close' });
        open = false;
      },
    };
  }

  private receive({ numbers, samples }: FromEngine): void {
    let sample = 0;
    for (let i = 0; i < numbers.length;) {
      const [kind, count, length] = numbers.subarray(i, i + 3);
      const x = numbers.subarray(i + 3, i + 3 + count);
      i += 3 + count;
      const audio = samples.subarray(sample, sample + length);
      sample += length;
      if (kind === REPORT.pong && x[0] !== EVERYONE) this.parts[x[0]]?.pongs.shift()?.();
      else if (kind === REPORT.closed) {
        const part = this.parts[x[0]];
        this.parts[x[0]] = undefined;
        part?.pongs.forEach((pong) => pong());
        part?.closed?.();
      } else this.onReport(kind, x, audio);
    }
  }
}
