// From a file to pixels: checked by intake(), decoded by the browser, turned upright, put on white
// and brought within the input limits, its mosaic found and filled. Every failure comes back as a
// Problem, never a throw. Runs in a worker or on the page.

import { flattenOntoWhite, type RgbaImage } from '../core/image.ts';
import type { Limits } from '../core/limits.ts';
import { prepareSource, type Source } from '../core/source.ts';
import { applyOrientation } from './exif.ts';
import { type Format, inputSize, intake, type Note, type Problem, tooLarge } from './intake.ts';
import { jpegComponents } from './sniff.ts';

export type Loaded =
  { ok: false; problem: Problem } | { ok: true; source: Source; format: Format; notes: Note[] };

/** Formats a browser may well not decode; failing on these is "not supported here", not damage. */
const OPTIONAL: readonly Format[] = ['heic', 'tiff', 'avif'];

const MIME: Record<Format, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  heic: 'image/heic',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
};

export async function loadFile(file: Blob, name: string, limits: Limits): Promise<Loaded> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { ok: false, problem: { code: 'not-image' } };
  }
  const checked = intake(bytes, name);
  if (!checked.ok) return checked;
  const { format, notes } = checked;

  let bitmap: ImageBitmap;
  try {
    const blob = new Blob([checked.bytes as Uint8Array<ArrayBuffer>], { type: MIME[format] });
    bitmap = await createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'default',
    });
  } catch {
    if (format === 'jpeg' && jpegComponents(checked.bytes) === 4) return refuse({ code: 'cmyk' });
    return refuse({ code: OPTIONAL.includes(format) ? 'cannot-decode' : 'damaged', format });
  }
  try {
    const { width, height } = bitmap;
    if (width < 1 || height < 1) return refuse({ code: 'no-pixels', format });
    if (tooLarge(width, height)) return refuse({ code: 'too-large', width, height });
    const size = inputSize(width, height, limits);
    const stored = readPixels(bitmap, size.width, size.height);
    if (!stored) return refuse({ code: 'damaged', format });
    if (flattenOntoWhite(stored)) notes.push({ code: 'transparent' });
    const image = applyOrientation(stored, checked.orientation);
    if (size.width !== width || size.height !== height) {
      const turned = checked.orientation >= 5;
      notes.push({
        code: 'scaled',
        fromWidth: turned ? height : width,
        fromHeight: turned ? width : height,
        width: image.width,
        height: image.height,
      });
    }
    return { ok: true, source: prepareSource(image), format, notes };
  } catch {
    // Not enough memory for the pixels.
    return refuse({ code: 'damaged', format });
  } finally {
    bitmap.close();
  }
}

const refuse = (problem: Problem): Loaded => ({ ok: false, problem });

/** The bitmap's pixels at width x height, halving first so a large reduction does not alias. */
function readPixels(bitmap: ImageBitmap, width: number, height: number): RgbaImage | null {
  let src: ImageBitmap | Canvas = bitmap;
  let sw = bitmap.width;
  let sh = bitmap.height;
  while (sw >= width * 2 && sh >= height * 2) {
    const half = canvas(Math.ceil(sw / 2), Math.ceil(sh / 2));
    if (!half) return null;
    half.ctx.drawImage(src, 0, 0, half.c.width, half.c.height);
    if (src instanceof ImageBitmap) src.close();
    else free(src);
    src = half.c;
    sw = half.c.width;
    sh = half.c.height;
  }
  const out = canvas(width, height);
  if (!out) return null;
  out.ctx.drawImage(src, 0, 0, width, height);
  if (!(src instanceof ImageBitmap)) free(src);
  const data = out.ctx.getImageData(0, 0, width, height).data;
  free(out.c);
  return { width, height, data };
}

type Canvas = HTMLCanvasElement | OffscreenCanvas;

/** Give a canvas's pixels back now rather than when it is collected. */
function free(c: Canvas): void {
  c.width = 0;
  c.height = 0;
}

function canvas(width: number, height: number) {
  const c: Canvas =
    typeof document === 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = c.getContext('2d', { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { c, ctx };
}
