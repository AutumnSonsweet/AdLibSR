import { describe, expect, it } from 'vitest';
import { compareDownsampled } from '../downsampled.ts';

/** Enlarge with each input pixel repeated as an s x s block (alpha cleared). */
function blocks(input: Uint8Array, w: number, h: number, s: number): Uint8Array {
  const out = new Uint8Array(w * s * h * s * 4);
  for (let y = 0; y < h * s; y++) {
    for (let x = 0; x < w * s; x++) {
      const i = (Math.floor(y / s) * w + Math.floor(x / s)) * 4;
      out.set(input.subarray(i, i + 3), (y * w * s + x) * 4);
    }
  }
  return out;
}

const input = new Uint8Array([10, 20, 30, 0, 200, 100, 0, 0, 255, 255, 255, 0, 0, 0, 0, 0]);

describe('compareDownsampled', () => {
  it('finds an exact enlargement exact', () => {
    const c = compareDownsampled(blocks(input, 2, 2, 3), input, 2, 2, 3);
    expect(c).toEqual({ pixels: 4, meanDiff: 0, exact: 1, maxDiff: 0 });
  });

  it('allows zero-mean detail inside a block', () => {
    const out = blocks(input, 2, 2, 2);
    out[0] += 6; // first block, red: +6 on one pixel, -6 on another
    out[4] -= 6;
    expect(compareDownsampled(out, input, 2, 2, 2).exact).toBe(1);
  });

  it('measures a shifted block, rounding half up', () => {
    const out = blocks(input, 2, 2, 2);
    // Red of the first block: 10, 10, 10, 12 averages to 10.5, which rounds to 11.
    out[(1 * 4 + 1) * 4] = 12;
    const c = compareDownsampled(out, input, 2, 2, 2);
    expect(c.exact).toBe(0.75);
    expect(c.maxDiff).toBe(1);
    expect(c.meanDiff).toBeCloseTo(1 / 3 / 4, 10);
  });

  it('skips pixels marked in the alpha channel', () => {
    const marked = input.slice();
    marked[3] = 255;
    const out = blocks(input, 2, 2, 2);
    out[0] = 0;
    out[4] = 0;
    out[16] = 0;
    out[20] = 0;
    expect(compareDownsampled(out, marked, 2, 2, 2)).toEqual({
      pixels: 3,
      meanDiff: 0,
      exact: 1,
      maxDiff: 0,
    });
  });
});
