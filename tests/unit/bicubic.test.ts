import { describe, expect, it } from 'vitest';
import { bicubic } from '../../src/core/bicubic.ts';
import type { RgbaImage } from '../../src/core/image.ts';

/** A w x h picture whose red, green and blue are given by functions of the position. */
function picture(w: number, h: number, f: (x: number, y: number) => number[]): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data.set([...f(x, y), 255], (y * w + x) * 4);
  return { width: w, height: h, data };
}

const at = (img: { width: number; data: ArrayLike<number> }, x: number, y: number) =>
  Array.from({ length: 4 }, (_, k) => img.data[(y * img.width + x) * 4 + k]);

describe('bicubic', () => {
  const noisy = picture(9, 7, (x, y) => [(x * 37 + y * 91) % 256, (x * x * 13) % 256, y * 30]);

  it('gives the input back at one pixel per pixel', () => {
    const out = bicubic(noisy, 1);
    expect([out.width, out.height]).toEqual([9, 7]);
    expect(Array.from(out.data)).toEqual(Array.from(noisy.data));
  });

  it('keeps a flat colour flat and makes everything opaque', () => {
    const flat = picture(5, 4, () => [12, 130, 250]);
    flat.data[3] = 0;
    const out = bicubic(flat, 4);
    expect([out.width, out.height]).toEqual([20, 16]);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 20; x++) expect(at(out, x, y)).toEqual([12, 130, 250, 255]);
  });

  it('draws a ramp as a ramp away from the edges', () => {
    const ramp = picture(12, 3, (x) => [x * 20, 0, 0]);
    const out = bicubic(ramp, 4);
    // Output pixel i sits at input (i + 0.5) / 4 - 0.5.
    for (let i = 8; i < 40; i++)
      expect(Math.abs(at(out, i, 5)[0] - ((i + 0.5) / 4 - 0.5) * 20)).toBeLessThanOrEqual(0.51);
  });

  it('gives the same pixels for a crop as for the whole', () => {
    const whole = bicubic(noisy, 3);
    const part = bicubic(noisy, 3, [2, 1, 4, 5]);
    expect([part.width, part.height]).toEqual([12, 15]);
    for (let y = 0; y < 15; y++)
      for (let x = 0; x < 12; x++) expect(at(part, x, y)).toEqual(at(whole, x + 6, y + 3));
  });

  it('clamps the overshoot at a hard edge', () => {
    const step = picture(6, 2, (x) => (x < 3 ? [0, 0, 0] : [255, 255, 255]));
    const values = Array.from(bicubic(step, 8).data);
    expect(Math.min(...values)).toBe(0);
    expect(Math.max(...values)).toBe(255);
  });
});
