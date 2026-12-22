// A PNG writer that takes rows a band at a time, so a result larger than any canvas can be saved
// with only one band in memory. 8-bit RGB (results are opaque), Paeth filter, deflate by the
// platform's CompressionStream; each piece of compressed data becomes an IDAT chunk of its own.

const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  let c = crc;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return c;
}

/** A PNG chunk: length, type, data, CRC of type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

/** Where the bytes of a file go as they are made. */
export interface ByteSink {
  write(bytes: Uint8Array<ArrayBuffer>): void;
  /** The file; nothing can be written after. */
  close(): Promise<Blob>;
  /** Give the file up. */
  abort(): void;
}

/** Bytes gathered in this many are handed to the browser, which may keep them on disk. */
const PART = 4 * 2 ** 20;

/** A file put together in memory. */
export class BlobSink implements ByteSink {
  private readonly type: string;
  private parts: Blob[] = [];
  private loose: Uint8Array<ArrayBuffer>[] = [];
  private held = 0;

  constructor(type: string) {
    this.type = type;
  }

  write(bytes: Uint8Array<ArrayBuffer>): void {
    this.loose.push(bytes);
    this.held += bytes.length;
    if (this.held >= PART) this.gather();
  }

  async close(): Promise<Blob> {
    this.gather();
    return new Blob(this.parts, { type: this.type });
  }

  abort(): void {
    this.parts = [];
    this.loose = [];
  }

  private gather(): void {
    if (this.loose.length) this.parts.push(new Blob(this.loose));
    this.loose = [];
    this.held = 0;
  }
}

export class PngWriter {
  readonly width: number;
  readonly height: number;
  private readonly out: ByteSink;
  private rowsWritten = 0;
  /** The last row of the band before, unfiltered. */
  private prev: Uint8Array<ArrayBuffer>;
  private readonly writer: WritableStreamDefaultWriter<BufferSource>;
  private readonly drained: Promise<void>;

  constructor(width: number, height: number, out: ByteSink = new BlobSink('image/png')) {
    if (!(width >= 1 && height >= 1 && width <= 0x7fffffff && height <= 0x7fffffff))
      throw new Error(`bad PNG size ${width}x${height}`);
    this.width = width;
    this.height = height;
    this.out = out;
    this.prev = new Uint8Array(width * 3);
    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    header[8] = 8; // bit depth
    header[9] = 2; // colour type: RGB
    out.write(SIGNATURE.slice());
    out.write(chunk('IHDR', header));
    const stream = new CompressionStream('deflate');
    this.writer = stream.writable.getWriter();
    this.drained = this.drain(stream.readable.getReader());
    // Reported by finish() or, through the stream, by the next addRows().
    this.drained.catch(() => {});
    this.writer.closed.catch(() => {});
  }

  /** Add `rows` rows of RGBA pixels (alpha is dropped). */
  async addRows(rgba: Uint8Array | Uint8ClampedArray, rows: number): Promise<void> {
    const w = this.width;
    if (rgba.length < rows * w * 4) throw new Error('fewer pixels than rows');
    if (this.rowsWritten + rows > this.height) throw new Error('more rows than the picture has');
    const n = w * 3;
    const out = new Uint8Array(rows * (1 + n));
    let prev = this.prev;
    let cur = new Uint8Array(n);
    for (let y = 0; y < rows; y++) {
      for (let i = 0, s = y * w * 4; i < n; i += 3, s += 4) {
        cur[i] = rgba[s];
        cur[i + 1] = rgba[s + 1];
        cur[i + 2] = rgba[s + 2];
      }
      let o = y * (1 + n);
      out[o++] = 4; // Paeth
      // The first pixel has nothing to its left: the predictor is the pixel above.
      for (let i = 0; i < 3; i++) out[o++] = cur[i] - prev[i];
      for (let i = 3; i < n; i++) {
        const a = cur[i - 3];
        const b = prev[i];
        const c = prev[i - 3];
        const toA = Math.abs(b - c);
        const toB = Math.abs(a - c);
        const toC = Math.abs(a + b - 2 * c);
        out[o++] = cur[i] - (toA <= toB && toA <= toC ? a : toB <= toC ? b : c);
      }
      [prev, cur] = [cur, prev];
    }
    this.prev = prev;
    this.rowsWritten += rows;
    await this.writer.write(out);
  }

  /** The finished file. */
  async finish(): Promise<Blob> {
    if (this.rowsWritten !== this.height)
      throw new Error(`PNG has ${this.rowsWritten} of ${this.height} rows`);
    await Promise.all([this.writer.close(), this.drained]);
    this.out.write(chunk('IEND', new Uint8Array(0)));
    return this.out.close();
  }

  /** Give the file up. */
  abort(): void {
    this.writer.abort().catch(() => {});
    this.out.abort();
  }

  private async drain(reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>): Promise<void> {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value.length) this.out.write(chunk('IDAT', value));
      }
    } catch (e) {
      // Nowhere to put more (the disk is full, say): stop the writing end as well.
      reader.cancel(e).catch(() => {});
      throw e;
    }
  }
}
