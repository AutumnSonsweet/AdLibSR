// What a file is, before a browser decoder gets it: a refusal with its reason, or notes on what
// will be done to make it usable. Messages are codes; the page words them (ui/i18n.ts).

import type { Limits } from '../core/limits.ts';
import { jpegOrientation, type Orientation, withoutOrientation } from './exif.ts';
import {
  type HeaderSize,
  headerSize,
  type ImageFormat,
  isAnimated,
  isComplete,
  type OtherFormat,
  otherHeaderSize,
  sniff,
} from './sniff.ts';

export type Format = ImageFormat | OtherFormat;

/** Refused without decoding: no canvas holds more, and decoding it could take the page down. */
export const REFUSE_SIDE = 32_768;
export const REFUSE_PIXELS = 100e6;

export type Problem =
  | { code: 'empty' }
  | { code: 'not-image' }
  | { code: 'unsupported'; format: Format }
  | { code: 'bad-header'; format: Format }
  | { code: 'truncated'; format: Format }
  | { code: 'no-pixels'; format: Format }
  | { code: 'too-large'; width: number; height: number }
  | { code: 'cannot-decode'; format: Format }
  | { code: 'cmyk' }
  | { code: 'damaged'; format: Format };

export type Note =
  | { code: 'extension'; extension: string; format: Format }
  | { code: 'animated' }
  | { code: 'transparent' }
  | { code: 'scaled'; fromWidth: number; fromHeight: number; width: number; height: number };

export type Intake =
  | { ok: false; problem: Problem }
  | {
      ok: true;
      format: Format;
      /** From the header, before turning; null when the header does not say (AVIF, HEIC, TIFF). */
      size: HeaderSize | null;
      orientation: Orientation;
      /** The bytes to decode: a JPEG with its EXIF orientation taken out (turn it afterwards). */
      bytes: Uint8Array;
      notes: Note[];
    };

const EXTENSIONS: Record<string, Format> = {
  png: 'png',
  apng: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  jpe: 'jpeg',
  jfif: 'jpeg',
  gif: 'gif',
  webp: 'webp',
  bmp: 'bmp',
  dib: 'bmp',
  tif: 'tiff',
  tiff: 'tiff',
  heic: 'heic',
  heif: 'heic',
  avif: 'avif',
  svg: 'svg',
  pdf: 'pdf',
};

export function intake(bytes: Uint8Array, name: string): Intake {
  const refuse = (problem: Problem): Intake => ({ ok: false, problem });
  if (bytes.length === 0) return refuse({ code: 'empty' });
  const format = sniff(bytes);
  if (format === null) return refuse({ code: 'not-image' });
  // A vector picture has no pixels to enlarge; a PDF is not a picture.
  if (format === 'svg' || format === 'pdf') return refuse({ code: 'unsupported', format });

  const notes: Note[] = [];
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
  const claimed = EXTENSIONS[extension];
  if (claimed && claimed !== format) notes.push({ code: 'extension', extension, format });

  let size: HeaderSize | null;
  if (format === 'png' || format === 'jpeg') {
    size = headerSize(bytes, format);
    if (!size) return refuse({ code: 'bad-header', format });
    if (!isComplete(bytes, format)) return refuse({ code: 'truncated', format });
  } else size = otherHeaderSize(bytes, format);
  if (size) {
    if (size.width < 1 || size.height < 1) return refuse({ code: 'no-pixels', format });
    if (tooLarge(size.width, size.height)) return refuse({ code: 'too-large', ...size });
  }
  if (isAnimated(bytes, format)) notes.push({ code: 'animated' });

  const orientation = format === 'jpeg' ? jpegOrientation(bytes) : 1;
  return {
    ok: true,
    format,
    size,
    orientation,
    bytes: format === 'jpeg' ? withoutOrientation(bytes) : bytes,
    notes,
  };
}

export const tooLarge = (width: number, height: number): boolean =>
  width > REFUSE_SIDE || height > REFUSE_SIDE || width * height > REFUSE_PIXELS;

/** The size to work at: the picture itself, or scaled down to fit the input limits. */
export function inputSize(
  width: number,
  height: number,
  limits: Limits,
): { width: number; height: number } {
  const f = Math.min(
    1,
    limits.inputSide / Math.max(width, height),
    Math.sqrt(limits.inputPixels / (width * height)),
  );
  if (f >= 1) return { width, height };
  return {
    width: Math.max(1, Math.floor(width * f)),
    height: Math.max(1, Math.floor(height * f)),
  };
}
