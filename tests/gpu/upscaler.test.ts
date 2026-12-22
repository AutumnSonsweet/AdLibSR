// The WebGL2 pipeline itself, in a real browser.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeResult } from '../../src/app/save.ts';
import type { RgbaImage } from '../../src/core/image.ts';
import { prepareSource } from '../../src/core/source.ts';
import { type RenderOptions, Superseded, Upscaler } from '../../src/engine/upscaler.ts';
import { compareDownsampled } from '../downsampled.ts';
import { facade, grass, photo, pixelate, random, rock, sky } from '../unit/synth.ts';

/** A picture with something of everything: shading, saturated boards with small dark marks. */
function street(width: number, height: number, seed = 3): RgbaImage {
  const img = photo(width, height, seed);
  const rnd = random(seed + 100);
  const d = img.data;
  for (let k = 0; k < 6; k++) {
    const bw = 20 + Math.floor(rnd() * 40);
    const bh = 12 + Math.floor(rnd() * 20);
    const bx = Math.floor(rnd() * (width - bw));
    const by = Math.floor(rnd() * (height - bh));
    const hue = [rnd() * 255, rnd() * 255, rnd() * 255];
    for (let y = by; y < by + bh; y++) {
      for (let x = bx; x < bx + bw; x++) {
        const p = (y * width + x) * 4;
        const ink = (x - bx) % 4 < 2 && (y - by) % 5 < 3 && rnd() > 0.3;
        for (let c = 0; c < 3; c++) d[p + c] = ink ? 30 : 160 + hue[c] * 0.35;
      }
    }
  }
  return img;
}

async function bytes(sr: Upscaler, o: RenderOptions, tile?: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const { width, height } = await sr.readBands(
    o,
    (_y, _h, rgba) => {
      parts.push(rgba.slice());
    },
    tile,
  );
  const all = new Uint8Array(width * height * 4);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

async function decode(blob: Blob): Promise<{ width: number; height: number; data: Uint8Array }> {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.drawImage(bmp, 0, 0);
  const data = new Uint8Array(ctx.getImageData(0, 0, bmp.width, bmp.height).data.buffer);
  return { width: bmp.width, height: bmp.height, data };
}

function differing(a: Uint8Array, b: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < a.length; i += 4)
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
  return n / (a.length / 4);
}

let sr: Upscaler;
const img = street(96, 72);
const src = prepareSource(img);

beforeAll(async () => {
  sr = new Upscaler(document.createElement('canvas'));
  await sr.ready();
  sr.setImage(src);
});

afterAll(() => sr.dispose());

describe('Upscaler', () => {
  it('compiles every shader and renders at the output size', () => {
    const r = sr.measure({ scale: 4, seed: 1 });
    expect([r.width, r.height]).toEqual([384, 288]);
    expect(r.ms).toBeGreaterThan(0);
    expect(r.used.length).toBeGreaterThan(1);
  });

  it.each([2, 3, 4, 8])('downsamples back to the input at %dx', async (scale) => {
    const c = await sr.check({ scale, seed: 1 });
    expect(c.pixels).toBe(96 * 72);
    expect(c.meanDiff).toBeLessThanOrEqual(1);
    expect(c.meanDiff).toBeLessThan(0.05);
    expect(c.exact).toBeGreaterThan(0.98);
    // The GPU check agrees with one done on the CPU from the very pixels.
    const cpu = compareDownsampled(await bytes(sr, { scale, seed: 1 }), src.data, 96, 72, scale);
    expect(cpu.pixels).toBe(c.pixels);
    expect(cpu.meanDiff).toBeCloseTo(c.meanDiff, 6);
    expect(cpu.maxDiff).toBe(c.maxDiff);
  });

  it('downsamples back to the input at a density other than the scale', async () => {
    const c = await sr.check({ scale: 4, seed: 2, density: 6 });
    expect(c.meanDiff).toBeLessThan(0.05);
  });

  it('is sparing with detail on skin', async () => {
    // The same faint noise on a cheek and on a wall as bright.
    const detail = async (rgb: [number, number, number]) => {
      const flat = { width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(255) };
      for (let i = 0; i < 64 * 64; i++)
        for (let k = 0; k < 3; k++) flat.data[i * 4 + k] = rgb[k] + (((i * 7919) >> 3) % 7) - 3;
      sr.setImage(prepareSource(flat));
      const px = await bytes(sr, { scale: 4, seed: 1 });
      let steps = 0;
      for (let i = 4; i < px.length; i += 4) steps += Math.abs(px[i + 1] - px[i - 3]);
      return steps / (px.length / 4);
    };
    const [skin, wall] = [await detail([224, 172, 140]), await detail([170, 182, 190])];
    sr.setImage(src);
    expect(skin).toBeLessThan(0.75 * wall);
  });

  it('puts nothing but grain on a greyscale face, not even where it is in shade', () => {
    // A light cheek with a dark, softly shaded hollow in it, as an eye is, and faint noise.
    const [w, h] = [96, 72];
    const face = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
    for (let i = 0; i < w * h; i++) {
      const r = Math.hypot((i % w) - 48, Math.floor(i / w) - 36);
      const light = 60 + 130 * Math.min(1, Math.max(0, (r - 16) / 18));
      face.data.fill(light + (((i * 7919) >> 3) % 7) - 3, i * 4, i * 4 + 3);
    }
    sr.setImage(prepareSource(face));
    const used = new Set([1, 2, 3, 4, 5, 6].flatMap((seed) => sr.measure({ scale: 4, seed }).used));
    sr.setImage(src);
    expect([...used]).toEqual(['grain']);
  });

  it('leaves the flat colours of a drawing clean', async () => {
    // A cartoon: a purple shape with an outline on a light ground.
    const [w, h] = [96, 72];
    const drawing = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let i = 0; i < w * h; i++) {
      const r = Math.hypot((i % w) - 48, Math.floor(i / w) - 36);
      const rgb = r < 24 ? [110, 70, 170] : r < 26 ? [40, 20, 70] : [240, 240, 240];
      drawing.data.set([...rgb, 255], i * 4);
    }
    sr.setImage(prepareSource(drawing));
    const px = await bytes(sr, { scale: 4, seed: 1 });
    sr.setImage(src);
    let most = 0;
    for (let y = 36 * 4 - 40; y < 36 * 4 + 40; y++)
      for (let x = 48 * 4 - 40; x < 48 * 4 + 40; x++)
        most = Math.max(most, Math.abs(px[(y * w * 4 + x) * 4 + 1] - 70));
    expect(most).toBeLessThanOrEqual(1);
  });

  it('finds where its patterns show, not where the picture has none', async () => {
    // The picture with its left half blacked out, where nothing can grow.
    const half = { ...img, data: img.data.slice() };
    for (let i = 0; i < half.data.length; i += 4)
      if ((i / 4) % img.width < img.width / 2) half.data.set([0, 0, 0], i);
    sr.setImage(prepareSource(half));
    const at = await sr.liveliest({ scale: 4, seed: 1 }, 16);
    sr.setImage(src);
    expect(at?.[0]).toBeGreaterThan(img.width / 2);
  });

  it('gives the same pixels for the same seed, and different ones for another', async () => {
    const a = await bytes(sr, { scale: 4, seed: 5 });
    const b = await bytes(sr, { scale: 4, seed: 5 });
    const c = await bytes(sr, { scale: 4, seed: 6 });
    expect(differing(a, b)).toBe(0);
    expect(differing(a, c)).toBeGreaterThan(0.5);
  });

  it('gives the same pixels however the result is cut into tiles', async () => {
    const a = await bytes(sr, { scale: 4, seed: 3 }, 2048);
    const b = await bytes(sr, { scale: 4, seed: 3 }, 64);
    expect(differing(a, b)).toBe(0);
  });

  it('renders a part of the result as the same pixels as the whole', async () => {
    const whole = await bytes(sr, { scale: 4, seed: 4 });
    const view = [10, 7, 30, 20] as const;
    const part = await bytes(sr, { scale: 4, seed: 4, view });
    let diff = 0;
    for (let y = 0; y < view[3] * 4; y++) {
      for (let x = 0; x < view[2] * 4; x++) {
        const p = (y * view[2] * 4 + x) * 4;
        const q = ((y + view[1] * 4) * 384 + x + view[0] * 4) * 4;
        if (part[p] !== whole[q] || part[p + 1] !== whole[q + 1] || part[p + 2] !== whole[q + 2])
          diff++;
      }
    }
    expect(diff).toBe(0);
  });

  it('handles a fractional mosaic, leaving the rest consistent', async () => {
    const m = pixelate(photo(120, 90, 8), 7.5, 2, 3, { x: 30, y: 20, w: 60, h: 45 });
    const prepared = prepareSource(m);
    expect(prepared.mosaic?.block).toBeCloseTo(7.5, 1);
    sr.setImage(prepared);
    const c = await sr.check({ scale: 4, seed: 1 });
    expect(c.pixels).toBeLessThan(120 * 90);
    expect(c.meanDiff).toBeLessThan(0.05);
    sr.setImage(src);
  });

  it('saves a PNG with the very pixels of the result', async () => {
    const blob = await encodeResult(
      () => sr,
      { input: { width: 96, height: 72 }, width: 192, height: 144, renderScale: 2 },
      7,
    );
    expect(blob.type).toBe('image/png');
    const back = await decode(blob);
    expect([back.width, back.height]).toEqual([192, 144]);
    const want = await bytes(sr, { scale: 2, seed: 7 });
    expect(differing(back.data, want)).toBe(0);
  });

  it('saves a fractional size at exactly that size', async () => {
    let last = 0;
    const blob = await encodeResult(
      () => sr,
      { input: { width: 96, height: 72 }, width: 250, height: 188, renderScale: 3 },
      7,
      (f) => {
        last = f;
      },
    );
    const back = await decode(blob);
    expect([back.width, back.height]).toEqual([250, 188]);
    expect(last).toBe(1);
  });

  it('presents a slot and the original onto the canvas', () => {
    const r = sr.render('main', { scale: 4, seed: 1, density: 2 });
    expect(r.cached).toBe(false);
    expect(sr.render('main', { scale: 4, seed: 1, density: 2 }).cached).toBe(true);
    sr.clear([0.1, 0.1, 0.1]);
    sr.present('main', [0, 0, r.width, r.height], [0, 0, 100, 75]);
    sr.present('original', [0, 0, 96, 72], [100, 0, 100, 75], [100, 0, 75, 75]);
  });
});

/**
 * How strongly what `full` adds to `plain` repeats itself: the largest autocorrelation of the
 * difference in brightness at shifts of 7 to 24 pixels (past the size of a grain), over windows of
 * 64 pixels. A pattern that tiles (bricks, a grid, dots) has its next tile there; noise does not.
 */
function repeats(full: Uint8Array, plain: Uint8Array, width: number, height: number): number {
  const N = 64;
  const diff = new Float64Array(width * height);
  for (let i = 0; i < diff.length; i++) {
    const p = i * 4;
    const y = (a: Uint8Array) => 0.299 * a[p] + 0.587 * a[p + 1] + 0.114 * a[p + 2];
    diff[i] = y(full) - y(plain);
  }
  const shifts: [number, number][] = [];
  for (let dy = 0; dy <= 24; dy++)
    for (let dx = -24; dx <= 24; dx++) {
      const r = Math.hypot(dx, dy);
      if (r >= 7 && r <= 24 && (dy > 0 || dx > 0)) shifts.push([dx, dy]);
    }
  let most = 0;
  const w = new Float64Array(N * N);
  for (let y0 = 0; y0 + N <= height; y0 += N / 2)
    for (let x0 = 0; x0 + N <= width; x0 += N / 2) {
      for (let j = 0; j < N; j++)
        w.set(diff.subarray((y0 + j) * width + x0, (y0 + j) * width + x0 + N), j * N);
      const mean = w.reduce((a, v) => a + v, 0) / w.length;
      for (let k = 0; k < w.length; k++) w[k] -= mean;
      const variance = w.reduce((a, v) => a + v * v, 0) / w.length;
      if (variance < 0.25) continue;
      for (const [dx, dy] of shifts) {
        let sum = 0;
        for (let j = 0; j + dy < N; j++)
          for (let i = Math.max(0, -dx); i < Math.min(N, N - dx); i++)
            sum += w[j * N + i] * w[(j + dy) * N + i + dx];
        most = Math.max(most, sum / ((N - dy) * (N - Math.abs(dx))) / variance);
      }
    }
  return most;
}

describe('natural surfaces', () => {
  const pictures = { sky, grass, rock };

  it.each(Object.keys(pictures) as (keyof typeof pictures)[])(
    'grows only natural detail on %s, nothing that repeats',
    async (name) => {
      sr.setImage(prepareSource(pictures[name](128, 96, 1)));
      for (const seed of [1, 2, 3]) {
        const full = await bytes(sr, { scale: 4, seed });
        expect(sr.measure({ scale: 4, seed }).used).toEqual(['grain']);
        const plain = await bytes(sr, { scale: 4, seed, strength: 0 });
        expect(repeats(full, plain, 512, 384)).toBeLessThan(0.25);
      }
      sr.setImage(src);
    },
  );

  it('still grows made patterns where the picture is built', () => {
    sr.setImage(prepareSource(facade(128, 96, 1)));
    const used = new Set([1, 2, 3].flatMap((seed) => sr.measure({ scale: 4, seed }).used));
    sr.setImage(src);
    expect(used.size).toBeGreaterThan(2);
  });
});

describe('outlines', () => {
  const show = async (picture: RgbaImage, o: RenderOptions) => {
    sr.setImage(prepareSource(picture));
    const px = await bytes(sr, o);
    sr.setImage(src);
    return px;
  };
  const blank = (w: number, h: number): RgbaImage => ({
    width: w,
    height: h,
    data: new Uint8ClampedArray(w * h * 4).fill(255),
  });

  it('enlarges pixel art as the very squares it is made of', async () => {
    // Two inks in runs and blocks, as on a 1-bit tile sheet.
    const [w, h, s] = [64, 48, 4];
    const art = blank(w, h);
    const rnd = random(11);
    const inks = [
      [34, 32, 52],
      [223, 246, 245],
    ];
    const ink = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = rnd();
      ink[i] =
        r < 0.55 && i % w ? ink[i - 1] : r < 0.8 && i >= w ? ink[i - w] : rnd() < 0.4 ? 1 : 0;
      art.data.set(inks[ink[i]], i * 4);
    }
    const px = await show(art, { scale: s, seed: 1 });
    let off = 0;
    for (let y = 0; y < h * s; y++)
      for (let x = 0; x < w * s; x++) {
        const a = (y * w * s + x) * 4;
        const b = (Math.floor(y / s) * w + Math.floor(x / s)) * 4;
        for (let c = 0; c < 3; c++) if (px[a + c] !== art.data[b + c]) off++;
      }
    expect(off).toBe(0);
  });

  it('draws a slanted outline sharp and straight, with no halo', async () => {
    // Dark below a line that rises one pixel in three, each pixel the average of what it covers.
    const [w, h, s] = [64, 48, 4];
    const [dark, light] = [40, 220];
    const edge = blank(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let cover = 0;
        for (let j = 0; j < 8; j++)
          for (let i = 0; i < 8; i++)
            if (y + (j + 0.5) / 8 > 34.3 - (x + (i + 0.5) / 8) / 3) cover++;
        const v = Math.round(light + ((dark - light) * cover) / 64);
        edge.data.set([v, v, v], (y * w + x) * 4);
      }
    const px = await show(edge, { scale: s, seed: 1 });
    const at = (x: number, y: number) => px[(y * w * s + x) * 4 + 1];
    let [least, most, steepest] = [255, 0, 0];
    const crossings: number[] = [];
    for (let x = 8 * s; x < (w - 8) * s; x++) {
      let cross = Number.NaN;
      for (let y = 1; y < h * s; y++) {
        const [a, b] = [at(x, y - 1), at(x, y)];
        least = Math.min(least, b);
        most = Math.max(most, b);
        steepest = Math.max(steepest, b - a, a - b);
        if (a > 130 && b <= 130 && Number.isNaN(cross)) cross = y - 1 + (a - 130) / (a - b);
      }
      crossings.push(cross);
    }
    // How far the line through the half-way level strays from a straight one.
    const n = crossings.length;
    const mx = (n - 1) / 2;
    const my = crossings.reduce((a, b) => a + b, 0) / n;
    let [sxy, sxx] = [0, 0];
    crossings.forEach((c, i) => {
      sxy += (i - mx) * (c - my);
      sxx += (i - mx) ** 2;
    });
    const stray = Math.sqrt(
      crossings.reduce((a, c, i) => a + (c - my - (sxy / sxx) * (i - mx)) ** 2, 0) / n,
    );
    // Measured: 9 levels past either colour, 2.0 pixels from one to the other, 0.06 astray. With
    // the blurred enlargement that back-projection had to sharpen: 34 levels, 2.9 pixels, 0.23.
    expect(least).toBeGreaterThanOrEqual(dark - 12);
    expect(most).toBeLessThanOrEqual(light + 12);
    expect((light - dark) / steepest).toBeLessThan(2.4);
    expect(stray).toBeLessThan(0.12);
  });

  it('has no seam where the nearest input pixels change', async () => {
    const [w, h, s] = [40, 30, 16];
    const px = await show(photo(w, h, 5), { scale: s, seed: 1, strength: 0 });
    // Steps from one column to the next, by where in the input pixel the column lies.
    const step = new Float64Array(s);
    for (let y = 2 * s; y < (h - 2) * s; y++)
      for (let x = 2 * s; x < (w - 2) * s; x++)
        step[x % s] += Math.abs(px[(y * w * s + x + 1) * 4 + 1] - px[(y * w * s + x) * 4 + 1]);
    const usual = [...step].sort((a, b) => a - b)[s / 2];
    // (1.3 as it is, steeper towards the borders of a pixel; 1.6 with squares showing.)
    expect(Math.max(...step) / usual).toBeLessThan(1.45);
  });
});

describe('zooming past the pixels of the result', () => {
  const N = 256;

  /** A square window of N pixels with its corner at (x, y), as RGBA bytes. */
  async function window(
    x: number,
    y: number,
    zoom: number,
    view?: [number, number, number, number],
  ) {
    await expect.poll(() => sr.deepReady, { timeout: 30_000 }).toBe(true);
    const gl = sr.gl;
    gl.canvas.width = N;
    gl.canvas.height = N;
    const at: [number, number, number, number] = [Math.floor(x), Math.floor(y), 2, 2];
    const density = Math.min(64, Math.ceil(zoom));
    sr.render('main', { scale: 4, seed: 1, density, view: view ?? at });
    const size = { width: N, height: N, coarseness: 1 };
    sr.renderDeep('main', { x, y, zoom, magnification: zoom / 4, ...size });
    sr.presentDeep('main', N, N, [0, 0, N, N]);
    const px = new Uint8Array(N * N * 4);
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  }

  it('looks the same at a spot whatever was rendered around it', async () => {
    const a = await window(40.3, 30.4, 700);
    await window(10, 10, 3000);
    const b = await window(40.3, 30.4, 700, [30, 20, 30, 30]);
    let most = 0;
    for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
    expect(most).toBeLessThanOrEqual(1);
  });

  /** How far brightness strays from its mean, and how far the colours are from grey, in 0..255. */
  function look(px: Uint8Array): { contrast: number; colour: number } {
    let [sum, squares, colour] = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += y;
      squares += y * y;
      colour += Math.max(r, g, b) - Math.min(r, g, b);
    }
    const n = px.length / 4;
    return { contrast: Math.sqrt(squares / n - (sum / n) ** 2), colour: colour / n };
  }

  const plain = (rgb: [number, number, number]) => {
    const data = new Uint8ClampedArray(96 * 72 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
    return prepareSource({ width: 96, height: 72, data });
  };

  it('reads a window back as it would be shown', async () => {
    const shown = await window(40.3, 30.4, 700);
    const read = sr.readDeep({ scale: 4, seed: 1 }, [40.3, 30.4, N / 700, N / 700], 700);
    expect([read.width, read.height]).toEqual([N, N]);
    // (The canvas is read from the bottom up.)
    let most = 0;
    for (let y = 0; y < N; y++)
      for (let i = 0; i < N * 4; i++)
        most = Math.max(most, Math.abs(shown[(N - 1 - y) * N * 4 + i] - read.rgba[y * N * 4 + i]));
    expect(most).toBeLessThanOrEqual(1);
  });

  it('never runs out of contrast or colour, not even on white, grey or black', async () => {
    for (const v of [250, 120, 6]) {
      sr.setImage(plain([v, v, v]));
      for (const n of [7, 8, 9, 10, 11, 12]) {
        const { contrast, colour } = look(await window(40.3, 30.4, 4 * 3 * 4 ** n));
        expect(contrast, `contrast on ${v} at level ${n}`).toBeGreaterThan(12);
        expect(colour, `colour on ${v} at level ${n}`).toBeGreaterThan(10);
      }
    }
    sr.setImage(src);
  });

  it('keeps skin clean for a few hundred times, then lets it grow too', async () => {
    sr.setImage(plain([214, 168, 140]));
    for (const m of [4, 30, 150, 400]) {
      const { contrast } = look(await window(40.3, 30.4, 4 * m));
      expect(contrast, `at ${m}x`).toBeLessThan(6);
    }
    expect(look(await window(40.3, 30.4, 4 * 3000)).contrast).toBeGreaterThan(14);
    sr.setImage(src);
  });

  it('shows the next picture, not the last, when both are the same size', async () => {
    const a = await window(40.3, 30.4, 700);
    const blue = { ...img, data: img.data.slice() };
    for (let i = 0; i < blue.data.length; i += 4) blue.data.set([20, 40, 200], i);
    sr.setImage(prepareSource(blue));
    const b = await window(40.3, 30.4, 700);
    sr.setImage(src);
    const again = await window(40.3, 30.4, 700);
    expect(differing(a, b)).toBeGreaterThan(0.9);
    expect(b[2]).toBeGreaterThan(b[0] + 60);
    expect(differing(a, again)).toBe(0);
  });

  it('puts a window together in strips as it does at once', async () => {
    const a = await window(40.3, 30.4, 700);
    // Wide enough for several strips; its left part is the window above.
    const wide = { x: 40.3, y: 30.4, zoom: 700, magnification: 175, coarseness: 1 };
    const w = { ...wide, width: 8192, height: N };
    const job = sr.startDeep('main', w);
    let steps = 1;
    while (!job.step()) steps++;
    expect(steps).toBeGreaterThan(2);
    expect(sr.hasDeep('main', w)).toBe(true);
    sr.presentDeep('main', 8192, N, [0, 0, 8192, N]);
    const b = new Uint8Array(a.length);
    sr.gl.readPixels(0, 0, N, N, sr.gl.RGBA, sr.gl.UNSIGNED_BYTE, b);
    let most = 0;
    for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
    expect(most).toBeLessThanOrEqual(1);
  });

  it.each([40, 160, 640, 2560, 1e5, 1e7, 2 ** 32])(
    'has detail as fine as the screen at %d pixels to the input pixel',
    async (zoom) => {
      const px = await window(60.321, 30.123, zoom);
      // Blocks would show as neighbours that are mostly equal, with a step now and then.
      let equal = 0;
      let change = 0;
      for (let y = 0; y < N; y++) {
        for (let x = 1; x < N; x++) {
          const d = Math.abs(px[(y * N + x) * 4 + 1] - px[(y * N + x - 1) * 4 + 1]);
          change += d;
          if (!d) equal++;
        }
      }
      const pairs = N * (N - 1);
      expect(change / pairs).toBeGreaterThan(0.4);
      expect(equal / pairs).toBeLessThan(0.75);
    },
  );
});

describe('large pictures', () => {
  // Small ones stand in: the limits come down instead.
  const large = () =>
    new Upscaler(document.createElement('canvas'), undefined, {
      scratchSide: 128,
      analysisPixels: 1000,
      maxTexture: 256,
    });

  it('keeps to the input when analysed at half its resolution, in tiles the device can hold', async () => {
    const small = large();
    small.setImage(src);
    for (const scale of [2, 4]) {
      const c = await small.check({ scale, seed: 1 });
      expect(c.pixels).toBe(96 * 72);
      expect(c.meanDiff).toBeLessThan(0.05);
    }
    // The tiles meet without a trace: other tiles, the same pixels.
    const a = await bytes(small, { scale: 4, seed: 3 }, 64);
    const b = await bytes(small, { scale: 4, seed: 3 }, 100);
    expect(a.length).toBe(96 * 72 * 16 * 4);
    expect(a.every((v, i) => v === b[i])).toBe(true);
    expect(small.usedNames().length).toBeGreaterThan(1);
    small.dispose();
  });

  it('gives a long render up when another picture comes', async () => {
    const check = sr.check({ scale: 32, seed: 1 });
    sr.setImage(src);
    await expect(check).rejects.toBeInstanceOf(Superseded);
  });

  it('writes the same file to disk as in memory', async () => {
    const plan = { input: { width: 96, height: 72 }, width: 250, height: 188, renderScale: 3 };
    const memory = await encodeResult(() => sr, plan, 1);
    const disk = await encodeResult(() => sr, plan, 1, undefined, 0);
    expect(disk).toBeInstanceOf(File);
    expect(disk.type).toBe('image/png');
    expect(new Uint8Array(await disk.arrayBuffer())).toEqual(
      new Uint8Array(await memory.arrayBuffer()),
    );
  });
});
