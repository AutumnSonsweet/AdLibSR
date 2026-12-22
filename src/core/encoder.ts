// From rendered rows to the saved file: resampled if the size asked for is not a whole multiple,
// then written as a PNG. Runs in a worker, or on the page where there are none.

import { type ByteSink, PngWriter } from './png.ts';
import { AreaResampler } from './resample.ts';

export interface EncoderSize {
  /** Size of what is rendered. */
  fromWidth: number;
  fromHeight: number;
  /** Size of the file. */
  width: number;
  height: number;
}

export interface Encoder {
  /** Rendered rows, top to bottom, as RGBA; the array may be taken over. */
  addRows(rgba: Uint8Array<ArrayBuffer>, rows: number): Promise<void>;
  finish(): Promise<Blob>;
  abort(): void;
}

export class PngEncoder implements Encoder {
  private readonly png: PngWriter;
  private readonly resampler: AreaResampler | null;

  constructor(s: EncoderSize, out?: ByteSink) {
    this.png = new PngWriter(s.width, s.height, out);
    this.resampler =
      s.fromWidth === s.width && s.fromHeight === s.height
        ? null
        : new AreaResampler(s.fromWidth, s.fromHeight, s.width, s.height);
  }

  async addRows(rgba: Uint8Array<ArrayBuffer>, rows: number): Promise<void> {
    const out = this.resampler?.push(rgba, rows) ?? { rgba, rows };
    if (out.rows) await this.png.addRows(out.rgba, out.rows);
  }

  finish(): Promise<Blob> {
    return this.png.finish();
  }

  abort(): void {
    this.png.abort();
  }
}
