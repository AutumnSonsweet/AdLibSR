// The one EXIF field that changes pixels: how a camera asks for its image to be turned.

import { createImage, type RgbaImage } from '../core/image.ts';
import { findJpegSegment } from './sniff.ts';

/** EXIF orientation, 1..8; 1 = as stored. */
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

const ORIENTATION_TAG = 0x0112;

/** Orientation recorded in a JPEG's EXIF block; 1 when there is none or it cannot be read. */
export function jpegOrientation(bytes: Uint8Array): Orientation {
  const entry = orientationEntry(bytes);
  if (!entry) return 1;
  const value = entry.little
    ? bytes[entry.offset] | (bytes[entry.offset + 1] << 8)
    : (bytes[entry.offset] << 8) | bytes[entry.offset + 1];
  return value >= 1 && value <= 8 ? (value as Orientation) : 1;
}

/**
 * A copy of a JPEG whose EXIF orientation says 1, for decoders that would turn the picture
 * themselves (a browser's): the pixels come out as stored, to be turned by applyOrientation().
 * The bytes themselves when there is no orientation to take out.
 */
export function withoutOrientation(bytes: Uint8Array): Uint8Array {
  const entry = orientationEntry(bytes);
  if (!entry) return bytes;
  const copy = bytes.slice();
  copy[entry.offset] = entry.little ? 1 : 0;
  copy[entry.offset + 1] = entry.little ? 0 : 1;
  return copy;
}

/** Where the value of the orientation tag is, and in which byte order; null if there is none. */
function orientationEntry(bytes: Uint8Array): { offset: number; little: boolean } | null {
  const isExif = (marker: number, start: number, length: number) =>
    marker === 0xe1 &&
    length >= 14 &&
    String.fromCharCode(...bytes.subarray(start, start + 6)) === 'Exif\0\0';
  const segment = findJpegSegment(bytes, isExif);
  if (!segment) return null;
  const tiff = segment.start + 6;
  const end = segment.start + segment.length;
  if (tiff + 8 > end) return null;
  const order = String.fromCharCode(bytes[tiff], bytes[tiff + 1]);
  if (order !== 'II' && order !== 'MM') return null;
  const little = order === 'II';
  const u16 = (p: number) =>
    little ? bytes[p] | (bytes[p + 1] << 8) : (bytes[p] << 8) | bytes[p + 1];
  const u32 = (p: number) => (little ? u16(p) + u16(p + 2) * 65536 : u16(p) * 65536 + u16(p + 2));
  if (u16(tiff + 2) !== 42) return null;
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return null;
  const entries = u16(ifd);
  for (let i = 0; i < entries; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return null;
    if (u16(entry) === ORIENTATION_TAG) return { offset: entry + 8, little };
  }
  return null;
}

/** The image turned the way `orientation` asks; the same object for orientation 1. */
export function applyOrientation(image: RgbaImage, orientation: Orientation): RgbaImage {
  if (orientation === 1) return image;
  const { width: w, height: h } = image;
  const swaps = orientation >= 5;
  const out = createImage(swaps ? h : w, swaps ? w : h);
  const src = image.data;
  const dst = out.data;
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      let sx: number;
      let sy: number;
      switch (orientation) {
        case 2: // mirrored left to right
          sx = w - 1 - x;
          sy = y;
          break;
        case 3: // turned 180 degrees
          sx = w - 1 - x;
          sy = h - 1 - y;
          break;
        case 4: // mirrored top to bottom
          sx = x;
          sy = h - 1 - y;
          break;
        case 5: // mirrored along the main diagonal
          sx = y;
          sy = x;
          break;
        case 6: // turned 90 degrees clockwise
          sx = y;
          sy = h - 1 - x;
          break;
        case 7: // mirrored along the other diagonal
          sx = w - 1 - y;
          sy = h - 1 - x;
          break;
        default: // 8: turned 90 degrees anticlockwise
          sx = w - 1 - y;
          sy = x;
      }
      const from = (sy * w + sx) * 4;
      const to = (y * out.width + x) * 4;
      dst[to] = src[from];
      dst[to + 1] = src[from + 1];
      dst[to + 2] = src[from + 2];
      dst[to + 3] = src[from + 3];
    }
  }
  return out;
}
