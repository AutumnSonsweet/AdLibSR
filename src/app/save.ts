// Saving a result: rendered again band by band and handed to an encoder in a worker, so neither
// the picture nor a canvas its size is ever in memory, and the page stays usable meanwhile.

import { type Encoder, type EncoderSize, PngEncoder } from '../core/encoder.ts';
import type { Upscaler } from '../engine/upscaler.ts';
import type { Reply, Request } from './encoder.worker.ts';

export interface SavePlan {
  /** The input picture. */
  input: { width: number; height: number };
  /** The file's size. */
  width: number;
  height: number;
  /** Whole-number scale rendered; resampled down to width x height when that differs. */
  renderScale: number;
}

/** Larger results go to disk as they are made, where the browser allows. */
const DISK_PIXELS = 4096 * 4096;
/** Bands rendered ahead of the encoder. */
const AHEAD = 2;

/**
 * The PNG of a result. `take` gives the upscaler with the picture in it, once the encoder is there:
 * that may take a while, and another picture may have come by then. `onProgress` gets the fraction
 * done, from 0 to 1.
 */
export async function encodeResult(
  take: () => Upscaler,
  plan: SavePlan,
  seed: number,
  onProgress: (fraction: number) => void = () => {},
  diskPixels = DISK_PIXELS,
): Promise<Blob> {
  const size: EncoderSize = {
    fromWidth: plan.input.width * plan.renderScale,
    fromHeight: plan.input.height * plan.renderScale,
    width: plan.width,
    height: plan.height,
  };
  const encoder = await startEncoder(size, plan.width * plan.height > diskPixels);
  try {
    await take().readBands({ scale: plan.renderScale, seed }, async (y, rows, rgba) => {
      await encoder.addRows(rgba, rows);
      onProgress((y + rows) / size.fromHeight);
    });
    return await encoder.finish();
  } catch (e) {
    encoder.abort();
    throw e;
  }
}

async function startEncoder(size: EncoderSize, disk: boolean): Promise<Encoder> {
  try {
    const remote = new RemoteEncoder();
    await remote.start(size, disk ? `${crypto.randomUUID()}.png` : null);
    return remote;
  } catch {
    return new PngEncoder(size);
  }
}

/** The encoder in its worker. */
class RemoteEncoder implements Encoder {
  private readonly worker = new Worker(new URL('./encoder.worker.ts', import.meta.url), {
    type: 'module',
  });
  private readonly waiting: { resolve(file?: Blob): void; reject(e: Error): void }[] = [];
  private readonly sent: Promise<unknown>[] = [];

  constructor() {
    this.worker.addEventListener('message', (e: MessageEvent<Reply>) => {
      const w = this.waiting.shift();
      if (e.data.ok) w?.resolve(e.data.file);
      else w?.reject(new Error(e.data.message));
    });
    this.worker.addEventListener('error', (e) => {
      e.preventDefault();
      for (const w of this.waiting.splice(0)) w.reject(new Error(e.message || 'worker failed'));
    });
  }

  start(size: EncoderSize, disk: string | null): Promise<unknown> {
    return this.ask({ do: 'start', size, disk });
  }

  /** Resolves when the encoder is at most AHEAD bands behind. */
  async addRows(rgba: Uint8Array<ArrayBuffer>, rows: number): Promise<void> {
    const done = this.ask({ do: 'rows', rgba, rows }, [rgba.buffer]);
    done.catch(() => {});
    this.sent.push(done);
    if (this.sent.length >= AHEAD) await this.sent.shift();
  }

  async finish(): Promise<Blob> {
    await Promise.all(this.sent.splice(0));
    const file = await this.ask({ do: 'finish' });
    this.worker.terminate();
    if (!file) throw new Error('no file came back');
    return file;
  }

  abort(): void {
    this.ask({ do: 'abort' })
      .catch(() => {})
      .finally(() => this.worker.terminate());
  }

  private ask(m: Request, transfer: Transferable[] = []): Promise<Blob | undefined> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      this.worker.postMessage(m, transfer);
    });
  }
}

/** Hand a file to the browser's download. */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  // Some browsers start reading the URL only after this task: revoke it later.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
