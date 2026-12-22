// The picture as the GPU pipeline receives it: opaque RGBA whose alpha marks mosaic pixels.

import type { RgbaImage } from './image.ts';
import {
  detectMosaics,
  eachCell,
  type Mosaic,
  type MosaicBox,
  type MosaicGrid,
  mosaicIn,
} from './mosaic.ts';
import { fillMosaic } from './mosaic-fill.ts';

export interface PreparedMosaic extends MosaicGrid {
  cells: number;
}

export interface Source {
  width: number;
  height: number;
  /** RGB as given (but mosaics redrawn); alpha 255 on mosaic pixels, else 0. */
  data: Uint8Array<ArrayBuffer>;
  /** The pixels as given, where the fill has changed them; null when `data` has the same. */
  original: Uint8Array<ArrayBuffer> | null;
  /** No colour to speak of: skin cannot be told by its hue. */
  gray: boolean;
  /** How much it is drawn in flat colours, as screenshots and cartoons are, 0..1. */
  flat: number;
  mosaic: PreparedMosaic | null;
  /**
   * Block size used for each mosaic pointed out by hand; 0 where the box missed the picture or
   * held no mosaic, and changed nothing.
   */
  boxes: number[];
}

/** A greyscale picture: no sampled pixel has channels more than a few levels apart. */
export function isGray({ data, width, height }: RgbaImage): boolean {
  // A grid of points over the whole picture, each row shifted so that no column is looked at twice in a row.
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 16384)));
  for (let y = 0, row = 0; y < height; y += step, row++) {
    for (let x = (row * 7) % step; x < width; x += step) {
      const i = (y * width + x) * 4;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 10) return false;
    }
  }
  return true;
}

/**
 * How much a picture is drawn in flat colours, as screenshots and cartoons are, 0..1: in those
 * more than half of all pixels are exactly like their neighbours, in photographs hardly any.
 */
export function flatness(data: Uint8Array, width: number, height: number): number {
  if (width < 2 || height < 2) return 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 65536)));
  let same = 0;
  let seen = 0;
  for (let y = 0, row = 0; y < height - 1; y += step, row++) {
    for (let x = (row * 7) % step; x < width - 1; x += step) {
      const i = (y * width + x) * 4;
      const below = i + width * 4;
      let alike = true;
      for (let k = 0; k < 3; k++)
        alike &&= data[i + k] === data[i + 4 + k] && data[i + k] === data[below + k];
      if (alike) same++;
      seen++;
    }
  }
  return Math.min(1, Math.max(0, (same / seen - 0.35) / 0.15));
}

/** `boxes` are mosaics pointed out by hand, on top of those found. */
export function prepareSource(img: RgbaImage, boxes: readonly MosaicBox[] = []): Source {
  const { width, height } = img;
  const data = new Uint8Array(img.data);
  for (let i = 3; i < data.length; i += 4) data[i] = 0;
  const marked = boxes.map((b) => mosaicIn(img, b));
  // (Where a box was drawn around a mosaic, what was found there before does not count.)
  const drawn = boxes.filter((_, i) => marked[i]);
  const found = [
    ...marked.filter((m) => m !== null),
    ...detectMosaics(img).filter((m) => !drawn.length || leaveOut(m, drawn)),
  ];
  const original = found.length ? new Uint8Array(img.data) : null;
  if (found.length) {
    const taken = new Uint8Array(width * height);
    for (const m of found)
      eachCell(m, width, height, (x0, y0, x1, y1) => {
        for (let y = y0; y < y1; y++) taken.fill(1, y * width + x0, y * width + x1);
      });
    for (const m of found) fillMosaic(data, img, m, taken);
  }
  const m = found[0];
  return {
    width,
    height,
    data,
    original,
    gray: isGray(img),
    flat: flatness(data, width, height),
    mosaic: m ? { block: m.block, ox: m.ox, oy: m.oy, cells: m.cells } : null,
    boxes: marked.map((b) => b?.block ?? 0),
  };
}

/** Take the squares inside the boxes out of a mosaic; false if none are left. */
function leaveOut(m: Mosaic, boxes: readonly MosaicBox[]): boolean {
  m.mask.forEach((v, i) => {
    const c = i % m.cols;
    const x = m.x0 + (c + 0.5) * m.block;
    const y = m.y0 + ((i - c) / m.cols + 0.5) * m.block;
    if (v && boxes.some(({ area: a }) => x > a.x && x < a.x + a.w && y > a.y && y < a.y + a.h)) {
      m.mask[i] = 0;
      m.cells--;
    }
  });
  return m.cells > 0;
}
