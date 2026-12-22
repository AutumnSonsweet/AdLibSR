// Decoding and preparing in a worker, so that a large picture does not hold up the page.

import type { RgbaImage } from '../core/image.ts';
import type { Limits } from '../core/limits.ts';
import type { MosaicBox } from '../core/mosaic.ts';
import { prepareSource, type Source } from '../core/source.ts';
import { type Loaded, loadFile } from './load.ts';

/** A file to open, or a picture to prepare again with mosaics pointed out by hand. */
export type Request =
  { file: Blob; name: string; limits: Limits } | { image: RgbaImage; boxes: MosaicBox[] };
export type Reply = Loaded | Source;

addEventListener('message', async (e: MessageEvent<Request>) => {
  const r = e.data;
  const reply: Reply =
    'file' in r ? await loadFile(r.file, r.name, r.limits) : prepareSource(r.image, r.boxes);
  const source = 'data' in reply ? reply : reply.ok ? reply.source : null;
  const buffers: Transferable[] = [];
  if (source) {
    buffers.push(source.data.buffer);
    if (source.original) buffers.push(source.original.buffer);
  }
  // (A port for every question: two files may be on their way at once.)
  e.ports[0].postMessage(reply, buffers);
});
