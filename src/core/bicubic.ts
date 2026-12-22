// Bicubic interpolation (Keys' kernel, a = -0.5), the usual reference upscale in super-resolution
// papers: what the page puts next to ours.

import type { RgbaImage } from './image.ts';

/** [x, y, w, h] in input pixels. */
export type Crop = readonly [number, number, number, number];

/** Keys' cubic convolution kernel with a = -0.5. */
function kernel(t: number): number {
  const x = Math.abs(t);
  if (x <= 1) return (1.5 * x - 2.5) * x * x + 1;
  if (x < 2) return ((-0.5 * x + 2.5) * x - 4) * x + 2;
  return 0;
}

/** For each of `n` output pixels: the four input pixels it reads (clamped to the edge) and how much. */
function taps(from: number, n: number, density: number, size: number) {
  const at = new Int32Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const u = from + (i + 0.5) / density - 0.5;
    const i0 = Math.floor(u);
    const f = u - i0;
    for (let k = 0; k < 4; k++) {
      at[i * 4 + k] = Math.min(size - 1, Math.max(0, i0 - 1 + k));
      weights[i * 4 + k] = kernel(f + 1 - k);
    }
  }
  return { at, weights };
}

/**
 * Part of `src` (all of it by default) at `density` pixels per input pixel, a whole number >= 1;
 * opaque RGBA. Pixel centres line up: output pixel i of the whole picture sits at input
 * (i + 0.5) / density - 0.5.
 */
export function bicubic(
  src: RgbaImage,
  density: number,
  crop: Crop = [0, 0, src.width, src.height],
): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const [x, y, w, h] = crop;
  const W = Math.round(w * density);
  const H = Math.round(h * density);
  const cols = taps(x, W, density, src.width);
  const rows = taps(y, H, density, src.height);
  // Across first, for the input rows the output reads.
  const top = rows.at.reduce((a, b) => Math.min(a, b), src.height);
  const bottom = rows.at.reduce((a, b) => Math.max(a, b), 0);
  const across = new Float32Array((bottom - top + 1) * W * 3);
  const s = src.data;
  for (let r = top; r <= bottom; r++) {
    const line = r * src.width;
    const o = (r - top) * W * 3;
    for (let i = 0; i < W; i++) {
      let R = 0;
      let G = 0;
      let B = 0;
      for (let k = 0; k < 4; k++) {
        const p = (line + cols.at[i * 4 + k]) * 4;
        const wt = cols.weights[i * 4 + k];
        R += s[p] * wt;
        G += s[p + 1] * wt;
        B += s[p + 2] * wt;
      }
      across[o + i * 3] = R;
      across[o + i * 3 + 1] = G;
      across[o + i * 3 + 2] = B;
    }
  }
  const out = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let R = 0;
      let G = 0;
      let B = 0;
      for (let k = 0; k < 4; k++) {
        const p = ((rows.at[j * 4 + k] - top) * W + i) * 3;
        const wt = rows.weights[j * 4 + k];
        R += across[p] * wt;
        G += across[p + 1] * wt;
        B += across[p + 2] * wt;
      }
      const q = (j * W + i) * 4;
      // (Uint8ClampedArray rounds and clamps the overshoot at hard edges.)
      out[q] = R;
      out[q + 1] = G;
      out[q + 2] = B;
      out[q + 3] = 255;
    }
  }
  return { width: W, height: H, data: out };
}
