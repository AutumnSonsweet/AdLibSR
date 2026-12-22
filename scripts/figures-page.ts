// The part of scripts/figures.ts that needs a browser: decoding, the GPU, encoding. Imported by a
// page of the dev server; returns the files to write, base64 by path.

import { bicubic } from '../src/core/bicubic.ts';
import { prepareSource } from '../src/core/source.ts';
import { Upscaler } from '../src/engine/upscaler.ts';
import { COMPARISONS, EXAMPLES, METHOD, SCALE, type Source, TEASER } from '../src/ui/figures.ts';

type Image = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
type Box = readonly [number, number, number, number];

/** WebP quality of the crops: at this the grain survives (checked against PNG by eye). */
const QUALITY = 0.9;

async function decode(url: string, ground?: string): Promise<Image> {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
  if (ground) {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, c.width, c.height) as Image;
}

/** Lanczos-3 weights for resampling `n` cells out of the span [from, from + span) of `size`. */
function lanczosTaps(from: number, span: number, n: number, size: number) {
  const k = span / n;
  const s = Math.max(1, k);
  const L = (x: number) =>
    x === 0
      ? 1
      : Math.abs(x) < 3
        ? (3 * Math.sin(Math.PI * x) * Math.sin((Math.PI * x) / 3)) / (Math.PI * Math.PI * x * x)
        : 0;
  return Array.from({ length: n }, (_, i) => {
    const c = from + (i + 0.5) * k;
    const lo = Math.max(0, Math.floor(c - 3 * s));
    const hi = Math.min(size - 1, Math.ceil(c + 3 * s));
    const w: number[] = [];
    for (let j = lo; j <= hi; j++) w.push(L((j + 0.5 - c) / s));
    const sum = w.reduce((a, b) => a + b, 0);
    return { lo, w: w.map((v) => v / sum) };
  });
}

/** The part `box` of `img` (in pixels, may be fractional) resampled to w x h. */
function lanczos(img: Image, [bx, by, bw, bh]: Box, w: number, h: number): Image {
  const cols = lanczosTaps(bx, bw, w, img.width);
  const rows = lanczosTaps(by, bh, h, img.height);
  const across = new Float32Array(img.height * w * 3);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < w; x++) {
      const { lo, w: wt } = cols[x];
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let j = 0; j < wt.length; j++) v += img.data[(y * img.width + lo + j) * 4 + c] * wt[j];
        across[(y * w + x) * 3 + c] = v;
      }
    }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const { lo, w: wt } = rows[y];
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let j = 0; j < wt.length; j++) v += across[((lo + j) * w + x) * 3 + c] * wt[j];
        data[(y * w + x) * 4 + c] = v;
      }
      data[(y * w + x) * 4 + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/** Replace a box of the picture by squares of their mean colour, in place. */
function pixelate(img: Image, [bx, by, bw, bh]: Box, block: number): void {
  for (let y0 = by; y0 < by + bh; y0 += block)
    for (let x0 = bx; x0 < bx + bw; x0 += block) {
      const sum = [0, 0, 0];
      const cell: number[] = [];
      for (let y = y0; y < Math.min(y0 + block, by + bh); y++)
        for (let x = x0; x < Math.min(x0 + block, bx + bw); x++) cell.push((y * img.width + x) * 4);
      for (const p of cell) for (let c = 0; c < 3; c++) sum[c] += img.data[p + c];
      for (const p of cell) for (let c = 0; c < 3; c++) img.data[p + c] = sum[c] / cell.length;
    }
}

/** The low-resolution input a source makes. */
async function input(s: Source, originals: Record<string, string>): Promise<Image> {
  const img = await decode(originals[s.file], s.ground);
  const [fx, fy, fw, fh] = s.part ?? [0, 0, 1, 1];
  const box = [fx * img.width, fy * img.height, fw * img.width, fh * img.height] as const;
  const out = lanczos(img, box, s.size[0], s.size[1]);
  if (s.mosaic) pixelate(out, s.mosaic.box, s.mosaic.block);
  return out;
}

/** The input upscaled SCALE times with seed 1, as the page's "Save PNG" gives it. */
async function ours(up: Upscaler, img: Image, debug = 0): Promise<Image> {
  up.setImage(prepareSource(img));
  const W = img.width * SCALE;
  const data = new Uint8ClampedArray(W * img.height * SCALE * 4);
  await up.readBands({ scale: SCALE, seed: 1, debug }, (y, _rows, rgba) => {
    data.set(rgba, y * W * 4);
  });
  return { width: W, height: img.height * SCALE, data };
}

function cut(img: Image, [x, y, w, h]: Box): Image {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++)
    data.set(
      img.data.subarray(((y + j) * img.width + x) * 4, ((y + j) * img.width + x + w) * 4),
      j * w * 4,
    );
  return { width: w, height: h, data };
}

/** Mixed with white: `amount` 0 leaves it, 1 makes it white. */
function pale(img: Image, amount: number): Image {
  const data = img.data.map((v, i) => (i % 4 === 3 ? v : v + (255 - v) * amount));
  return { width: img.width, height: img.height, data };
}

/** Each pixel as a k x k square. */
function nearest(img: Image, k: number): Image {
  const W = img.width * k;
  const data = new Uint8ClampedArray(W * img.height * k * 4);
  for (let y = 0; y < img.height * k; y++)
    for (let x = 0; x < W; x++)
      data.set(
        img.data.subarray(
          (Math.floor(y / k) * img.width + Math.floor(x / k)) * 4,
          (Math.floor(y / k) * img.width + Math.floor(x / k)) * 4 + 4,
        ),
        (y * W + x) * 4,
      );
  return { width: W, height: img.height * k, data };
}

async function encode(
  img: Image,
  type: 'image/webp' | 'image/png',
  quality = QUALITY,
): Promise<string> {
  const c = new OffscreenCanvas(img.width, img.height);
  (c.getContext('2d') as OffscreenCanvasRenderingContext2D).putImageData(
    new ImageData(img.data, img.width, img.height),
    0,
    0,
  );
  const bytes = new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Every file the page needs from its sources, base64 by path. */
export async function allFigures(
  originals: Record<string, string>,
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const up = new Upscaler(new OffscreenCanvas(1, 1));
  await up.ready();
  const fig = (name: string) => `public/figures/${name}.webp`;

  // Figure 1's input, and the method figure made from the very pixels the page will load.
  const streetFile = await encode(await input(TEASER.source, originals), 'image/webp', 0.92);
  files[`public/${TEASER.url}`] = streetFile;
  const street = await decode(`data:image/webp;base64,${streetFile}`);

  for (const c of COMPARISONS) {
    const img = await input(c.source, originals);
    files[`out/figures/inputs/${c.name}.png`] = await encode(img, 'image/png');
    files[fig(`${c.name}-input`)] = await encode(img, 'image/webp', 0.85);
    const a = cut(bicubic(img, SCALE), c.crop);
    const b = cut(await ours(up, img), c.crop);
    files[fig(`${c.name}-bicubic`)] = await encode(a, 'image/webp');
    files[fig(`${c.name}-ours`)] = await encode(b, 'image/webp');
    files[`out/figures/crops/${c.name}-bicubic.png`] = await encode(a, 'image/png');
    files[`out/figures/crops/${c.name}-ours.png`] = await encode(b, 'image/png');
  }

  // The method figure: one part of Figure 1's street, step by step.
  const [mx, my, mw, mh] = METHOD.crop;
  for (const [name, debug] of METHOD.steps) {
    const step =
      debug < 0
        ? nearest(cut(street, [mx / SCALE, my / SCALE, mw / SCALE, mh / SCALE]), SCALE)
        : cut(await ours(up, street, debug), METHOD.crop);
    // (The region view's colours are a debugging tool's: paled, as a figure in print would have them.)
    files[fig(`method-${name}`)] = await encode(
      debug === 1 ? pale(step, 0.45) : step,
      'image/webp',
    );
  }

  for (const e of EXAMPLES) {
    const img = await decode(e.url);
    const [w, h] = [192, Math.round((192 * img.height) / img.width)];
    files[fig(e.name.replace(/\.png$/, ''))] = await encode(
      lanczos(img, [0, 0, img.width, img.height], w, h),
      'image/webp',
      0.85,
    );
  }
  up.dispose();
  return files;
}
