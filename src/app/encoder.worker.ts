// The encoder in a worker, so that compressing a large result does not hold up the page.

import { type EncoderSize, PngEncoder } from '../core/encoder.ts';
import { openDiskSink } from './disk.ts';

export type Request =
  /** `disk` names the file to write to on disk, if it can be. */
  | { do: 'start'; size: EncoderSize; disk: string | null }
  | { do: 'rows'; rgba: Uint8Array<ArrayBuffer>; rows: number }
  | { do: 'finish' }
  | { do: 'abort' };

/** One for every request, in order. */
export type Reply = { ok: true; file?: Blob } | { ok: false; message: string };

let encoder: PngEncoder | null = null;

async function handle(m: Request): Promise<Blob | undefined> {
  if (m.do === 'start') {
    const sink = m.disk ? await openDiskSink(m.disk) : null;
    encoder = new PngEncoder(m.size, sink ?? undefined);
    return undefined;
  }
  if (!encoder) throw new Error('not started');
  if (m.do === 'finish') return encoder.finish();
  if (m.do === 'rows') await encoder.addRows(m.rgba, m.rows);
  else encoder.abort();
  return undefined;
}

let turn: Promise<void> = Promise.resolve();

addEventListener('message', (e: MessageEvent<Request>) => {
  const reply = (r: Reply) => postMessage(r);
  turn = turn.then(() =>
    handle(e.data).then(
      (file) => reply({ ok: true, file }),
      (err) => reply({ ok: false, message: String(err) }),
    ),
  );
});
