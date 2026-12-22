import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../../src/core/image.ts';
import { detectMosaics } from '../../src/core/mosaic.ts';
import { prepareSource } from '../../src/core/source.ts';
import { facade, gradient, jpeg, noisy, photo, pixelArt, pixelate, solid, text } from './synth.ts';

/** Distance between two phases of a grid with period p. */
const phaseError = (a: number, b: number, p: number) => {
  const d = Math.abs(a - b) % p;
  return Math.min(d, p - d);
};

/** The largest mosaic found, or null. */
const largest = (img: RgbaImage) => detectMosaics(img)[0] ?? null;

describe('detectMosaics', () => {
  it.each([
    [8, 0, 0],
    [6, 2, 5],
    [5, 4, 1],
    [16, 9, 3],
  ])('finds an integer grid of %d px starting at (%d, %d)', (block, ox, oy) => {
    const m = largest(pixelate(photo(320, 240), block, ox, oy));
    expect(m).not.toBeNull();
    expect(m?.block).toBe(block);
    expect(m?.ox).toBe(ox);
    expect(m?.oy).toBe(oy);
  });

  it.each([
    [12.5, 0, 0],
    [12.5, 4.25, 9.5],
    [7.25, 3, 1],
    [9.6, 2.4, 6.1],
    [5.5, 1.5, 0.5],
  ])('finds a fractional grid of %f px starting at (%f, %f)', (block, ox, oy) => {
    const m = largest(pixelate(photo(400, 300), block, ox, oy));
    expect(m).not.toBeNull();
    if (!m) return;
    expect(Math.abs(m.block - block)).toBeLessThan(0.02);
    expect(phaseError(m.ox, ox, block)).toBeLessThan(0.6);
    expect(phaseError(m.oy, oy, block)).toBeLessThan(0.6);
  });

  it('finds a mosaic that covers only part of the picture', () => {
    const region = { x: 98, y: 61, w: 140, h: 112 };
    const m = largest(pixelate(photo(320, 240, 3), 7, 3, 5, region));
    expect(m).not.toBeNull();
    expect(m?.block).toBe(7);
    expect(m?.ox).toBe(3);
    expect(m?.oy).toBe(5);
    // 20 x 16 blocks, give or take the partly covered ones at the border.
    expect(m?.cells).toBeGreaterThan(250);
    expect(m?.cells).toBeLessThan(400);
  });

  it.each([90, 75, 60])('finds one over a fifth of the picture after JPEG at quality %d', (q) => {
    for (const [block, ox, oy] of [
      [12, 5, 10],
      [10, 3, 4],
      [17, 2, 9],
    ]) {
      const region = { x: ox + 4 * block, y: oy + 3 * block, w: 12 * block, h: 8 * block };
      const m = largest(jpeg(pixelate(photo(400, 300, 4), block, ox, oy, region), q));
      expect(m, `${block} px`).toMatchObject({ block, ox, oy });
      expect(m?.cells).toBeGreaterThan(80);
      expect(m?.cells).toBeLessThan(125);
    }
  });

  it('finds a line or two of text that has been made unreadable', () => {
    const region = { x: 45, y: 59, w: 270, h: 54 };
    const m = largest(jpeg(pixelate(text(420, 300), 9, 0, 5, region), 85));
    expect(m).toMatchObject({ block: 9, ox: 0, oy: 5 });
    expect(m?.cells).toBeGreaterThan(120);
    expect(m?.cells).toBeLessThan(200);
  });

  it('finds every mosaic of several, each on its own grid', () => {
    const one = pixelate(photo(420, 300, 6), 9, 4, 7, { x: 40, y: 52, w: 108, h: 90 });
    const two = pixelate(one, 14, 11, 3, { x: 235, y: 129, w: 126, h: 112 });
    const found = detectMosaics(jpeg(two, 92));
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ block: 14, ox: 11, oy: 3 });
    expect(found[1]).toMatchObject({ block: 9, ox: 4, oy: 7 });
  });

  it('stops at the edge of a mosaic whose lines run on in what is next to it', () => {
    for (const [x, y] of [
      [80, 60],
      [40, 100],
    ]) {
      const region = { x, y, w: 96, h: 72 };
      const found = detectMosaics(jpeg(pixelate(facade(320, 240), 12, x % 12, y % 12, region), 75));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ block: 12, ox: x % 12, oy: y % 12 });
      expect(found[0].cells).toBeGreaterThan(43);
      expect(found[0].cells).toBeLessThan(53);
    }
  });

  it('finds a mosaic once, not again on a third of its grid', () => {
    const region = { x: 40, y: 100, w: 96, h: 72 };
    const found = detectMosaics(pixelate(photo(320, 240, 4), 12, 4, 4, region));
    expect(found.map((m) => m.block)).toEqual([12]);
  });

  it('finds a mosaic under compression-like noise', () => {
    const m = largest(noisy(pixelate(photo(320, 240, 5), 8, 0, 0), 2));
    expect(m?.block).toBe(8);
  });

  it('finds no mosaic in an ordinary picture', () => {
    for (const seed of [1, 2, 3, 4]) expect(largest(photo(320, 240, seed))).toBeNull();
    expect(largest(noisy(photo(320, 240), 2))).toBeNull();
    expect(largest(noisy(solid(320, 240, [90, 140, 200]), 2))).toBeNull();
  });

  it('takes neither pixel art nor print nor JPEG blocks for a mosaic', () => {
    for (const q of [100, 85, 70]) {
      for (const [block, colours] of [
        [8, 12],
        [10, 2],
        [16, 5],
      ]) {
        const art = jpeg(pixelArt(30, 24, block, colours), q);
        expect(largest(art), `${colours} colours, ${block} px, quality ${q}`).toBeNull();
      }
      expect(largest(jpeg(text(420, 300), q)), `print, quality ${q}`).toBeNull();
    }
    for (const seed of [1, 2, 3]) expect(largest(jpeg(photo(400, 300, seed), 25))).toBeNull();
  });

  it('finds no mosaic in a gradient, a flat colour or a tiny picture', () => {
    expect(largest(gradient(320, 240))).toBeNull();
    expect(largest(solid(200, 120, [30, 90, 200]))).toBeNull();
    expect(largest(pixelate(photo(10, 10), 4, 0, 0))).toBeNull();
    expect(largest(photo(1, 1))).toBeNull();
  });
});

describe('prepareSource', () => {
  it('marks mosaic pixels and leaves no grid in their fill', () => {
    const region = { x: 64, y: 40, w: 160, h: 128 };
    const src = prepareSource(pixelate(photo(320, 240, 9), 8, 0, 0, region));
    expect(src.mosaic?.block).toBe(8);
    const { data, width } = src;
    const alpha = (x: number, y: number) => data[(y * width + x) * 4 + 3];
    expect(alpha(140, 100)).toBe(255);
    expect(alpha(10, 10)).toBe(0);
    expect(alpha(300, 220)).toBe(0);
    // Steps across block edges are no larger than steps inside blocks.
    let edge = 0;
    let inner = 0;
    let ne = 0;
    let ni = 0;
    for (let y = region.y + 8; y < region.y + region.h - 8; y++) {
      for (let x = region.x + 8; x < region.x + region.w - 8; x++) {
        const p = (y * width + x) * 4;
        const step = Math.abs(data[p] - data[p - 4]);
        if (x % 8 === 0) {
          edge += step;
          ne++;
        } else {
          inner += step;
          ni++;
        }
      }
    }
    expect(edge / ne).toBeLessThan(2 * (inner / ni) + 0.5);
  });

  it('leaves a picture without a mosaic as it was, with alpha cleared', () => {
    const img = photo(64, 48);
    const src = prepareSource(img);
    expect(src.mosaic).toBeNull();
    expect(src.gray).toBe(false);
    for (let p = 0; p < img.data.length; p += 4) {
      expect(src.data[p]).toBe(img.data[p]);
      expect(src.data[p + 3]).toBe(0);
    }
  });

  it('tells a greyscale picture', () => {
    expect(prepareSource(solid(32, 32, [120, 120, 121])).gray).toBe(true);
    // One coloured stripe, wherever it is.
    for (const at of [0, 100, 301, 590]) {
      const img = solid(592, 592, [120, 120, 121]);
      for (let y = 0; y < 592; y++)
        for (let x = at; x < Math.min(592, at + 12); x++)
          img.data.set([200, 60, 40], (y * 592 + x) * 4);
      expect(prepareSource(img).gray, `stripe at ${at}`).toBe(false);
    }
  });
});
