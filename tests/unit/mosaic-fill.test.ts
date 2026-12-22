import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../../src/core/image.ts';
import { prepareSource } from '../../src/core/source.ts';
import { photo, pixelate, type Rect, solid, text } from './synth.ts';

/** Brightness inside a box: darkest, brightest, and mean step from one pixel to the next. */
function look(img: { data: ArrayLike<number>; width: number }, r: Rect) {
  let [dark, bright, steps] = [255, 0, 0];
  const at = (x: number, y: number) => {
    const i = (y * img.width + x) * 4;
    return 0.3 * img.data[i] + 0.59 * img.data[i + 1] + 0.11 * img.data[i + 2];
  };
  for (let y = r.y; y < r.y + r.h; y++)
    for (let x = r.x + 1; x < r.x + r.w; x++) {
      dark = Math.min(dark, at(x, y));
      bright = Math.max(bright, at(x, y));
      steps += Math.abs(at(x, y) - at(x - 1, y));
    }
  return { dark, bright, steps: steps / (r.w * r.h) };
}

/** Put one picture onto another. */
function paste(onto: RgbaImage, img: RgbaImage, left: number, top: number): void {
  for (let y = 0; y < img.height; y++)
    onto.data.set(
      img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4),
      ((y + top) * onto.width + left) * 4,
    );
}

describe('redrawing a mosaic', () => {
  it('keeps to the colour of every square', () => {
    const img = pixelate(photo(320, 240, 9), 10, 0, 0, { x: 60, y: 40, w: 180, h: 140 });
    const src = prepareSource(img);
    expect(src.mosaic?.block).toBe(10);
    for (let cy = 50; cy < 170; cy += 10)
      for (let cx = 70; cx < 230; cx += 10)
        for (let k = 0; k < 3; k++) {
          let sum = 0;
          for (let y = cy; y < cy + 10; y++)
            for (let x = cx; x < cx + 10; x++) sum += src.data[(y * 320 + x) * 4 + k];
          const was = img.data[(cy * 320 + cx) * 4 + k];
          expect(Math.abs(sum / 100 - was), `${cx},${cy}`).toBeLessThan(4);
        }
  });

  it('makes letters of pixelated letters when there are others to go by', () => {
    const page = text(480, 360);
    const region = { x: 45, y: 59, w: 270, h: 54 };
    const before = pixelate(page, 9, 0, 5, region);
    const src = prepareSource(before);
    expect(src.mosaic?.block).toBe(9);
    const inner = { x: 60, y: 62, w: 240, h: 46 };
    // Ink as dark as the page's, white paper, and about as many strokes.
    const made = look(src, inner);
    const real = look(page, inner);
    expect(look(before, inner).dark).toBeGreaterThan(90);
    expect(made.dark).toBeLessThan(80);
    expect(made.bright).toBeGreaterThan(245);
    expect(made.steps).toBeGreaterThan(0.5 * real.steps);
  });

  it('puts no letters on a face', () => {
    // A patch of skin, shaded like a cheek, next to a page of text.
    const img = text(480, 360);
    const face = solid(200, 200, [224, 172, 138]);
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 200; x++) {
        const s = 0.75 + 0.25 * Math.cos((x - 90) / 22) * Math.cos((y - 110) / 26);
        for (let k = 0; k < 3; k++) face.data[(y * 200 + x) * 4 + k] *= s;
      }
    paste(img, face, 240, 120);
    const src = prepareSource(pixelate(img, 12, 0, 0, { x: 264, y: 144, w: 144, h: 144 }));
    expect(src.mosaic?.block).toBe(12);
    const inner = { x: 276, y: 156, w: 120, h: 120 };
    expect(look(src, inner).steps).toBeLessThan(3 * look(img, inner).steps + 0.5);
    expect(look(src, inner).dark).toBeGreaterThan(look(img, inner).dark - 12);
  });
});
