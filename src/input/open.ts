// Opening a file from the page: in a worker where there are any that can draw, else right here.

import type { Limits } from '../core/limits.ts';
import type { MosaicBox } from '../core/mosaic.ts';
import { prepareSource, type Source } from '../core/source.ts';
import type { Loaded } from './load.ts';
import type { Reply, Request } from './load.worker.ts';

/** A worker that has decoded a picture this large is let go, and its memory with it. */
const LARGE = 2048 * 2048;

let worker: Worker | null = null;
let broken = typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined';

/** Start the worker ahead of the first file. */
export function prepareToOpen(): void {
  if (broken) return;
  try {
    worker ??= new Worker(new URL('./load.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    broken = true;
  }
}

/** Read, check, decode and prepare a picture. Never throws: failures come back as a Problem. */
export async function openPicture(file: Blob, name: string, limits: Limits): Promise<Loaded> {
  const loaded = await inWorker<Loaded>({ file, name, limits }, (l) => (l.ok ? l.source : null));
  if (loaded) return loaded;
  const { loadFile } = await import('./load.ts');
  return loadFile(file, name, limits);
}

/** Prepare a picture again, with mosaics pointed out by hand. */
export async function markMosaics(source: Source, boxes: MosaicBox[]): Promise<Source> {
  const { width, height } = source;
  const image = { width, height, data: source.original ?? source.data };
  return (await inWorker<Source>({ image, boxes }, (s) => s)) ?? prepareSource(image, boxes);
}

/** Null where there are no workers, or the worker failed: it is not asked again. */
async function inWorker<T extends Reply>(
  request: Request,
  pictureIn: (reply: T) => Source | null,
): Promise<T | null> {
  prepareToOpen();
  if (!worker) return null;
  const w = worker;
  try {
    const reply = (await askWorker(w, request)) as T;
    const picture = pictureIn(reply);
    if (picture && picture.width * picture.height > LARGE) letGo(w);
    return reply;
  } catch {
    broken = true;
    letGo(w);
    return null;
  }
}

/** Files each worker is still busy with. */
const busy = new WeakMap<Worker, number>();

function askWorker(w: Worker, request: Request): Promise<Reply> {
  busy.set(w, (busy.get(w) ?? 0) + 1);
  return new Promise<Reply>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e: MessageEvent<Reply>) => {
      port1.close();
      resolve(e.data);
    };
    w.addEventListener('error', (e) => {
      e.preventDefault();
      reject(new Error(e.message));
    });
    w.postMessage(request, [port2]);
  }).finally(() => busy.set(w, (busy.get(w) ?? 1) - 1));
}

/** Start the next file in a new worker; this one goes once it has finished what it was given. */
function letGo(w: Worker): void {
  if (worker === w) worker = null;
  if (busy.get(w)) setTimeout(() => letGo(w), 500);
  else w.terminate();
}
