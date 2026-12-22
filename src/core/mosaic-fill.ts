// Making a picture out of a mosaic. All that is known of it is the mean colour of every square, so
// whatever is drawn keeps to that: averaged over its squares it gives the mosaic again.
//
// First come outlines and shading, from the squares alone: a smooth surface through them whose soft
// slopes are then drawn together into edges. Over that go pieces of the rest of the picture that
// would look alike if they were pixelated: letters next to letters, leaves next to leaves.

import type { RgbaImage } from './image.ts';
import { type Mosaic, span } from './mosaic.ts';
import { borrow } from './mosaic-borrow.ts';

/** Part of a picture as floating-point planes (red, green, blue), and which pixels are to be made. */
export interface Patchwork {
  /** Its top left corner in the picture. */
  x: number;
  y: number;
  w: number;
  h: number;
  planes: [Float32Array, Float32Array, Float32Array];
  mask: Uint8Array;
}

/** The squares of a mosaic as `Patchwork` sees them. */
export interface Cells {
  cols: number;
  rows: number;
  /** Edges of the columns and rows, in the patchwork's pixels. */
  xs: Int32Array;
  ys: Int32Array;
  /** Mean colours, 3 to a cell, and whether the cell is part of the mosaic. */
  mean: Float32Array;
  inside: Uint8Array;
}

/**
 * Redraw the mosaic's squares in `out` (RGBA, same size as the picture); their alpha is set to 255
 * to mark them. `taken` marks the pixels of every mosaic in the picture: nothing is borrowed there.
 */
export function fillMosaic(out: Uint8Array, img: RgbaImage, m: Mosaic, taken: Uint8Array): void {
  const { work, cells } = cutOut(img, m);
  smoothSurface(work, cells, m);
  drawTogether(work, cells, m.block);
  const found = borrow(img, work, cells, m.block, taken);
  if (found) keepMeans(work, cells, 1, 0.6, found.hold);
  const [r, g, b] = work.planes;
  for (let y = 0, i = 0; y < work.h; y++)
    for (let x = 0; x < work.w; x++, i++) {
      if (!work.mask[i]) continue;
      const q = ((y + work.y) * img.width + x + work.x) * 4;
      out[q] = clamp8(r[i]);
      out[q + 1] = clamp8(g[i]);
      out[q + 2] = clamp8(b[i]);
      out[q + 3] = 255;
    }
}

const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** The mosaic with two squares of what is around it. */
function cutOut(img: RgbaImage, m: Mosaic): { work: Patchwork; cells: Cells } {
  let [c0, c1, r0, r1] = [m.cols, 0, m.rows, 0];
  m.mask.forEach((v, i) => {
    if (!v) return;
    const c = i % m.cols;
    const r = (i - c) / m.cols;
    c0 = Math.min(c0, c);
    c1 = Math.max(c1, c + 1);
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r + 1);
  });
  c0 = Math.max(0, c0 - 2);
  r0 = Math.max(0, r0 - 2);
  c1 = Math.min(m.cols, c1 + 2);
  r1 = Math.min(m.rows, r1 + 2);
  const edges = (start: number, from: number, to: number, size: number) =>
    Int32Array.from(
      { length: to - from + 1 },
      (_, k) => span(0, start + (from + k) * m.block, size)[1],
    );
  const xs = edges(m.x0, c0, c1, img.width);
  const ys = edges(m.y0, r0, r1, img.height);
  const [x, y] = [xs[0], ys[0]];
  const [w, h] = [xs[xs.length - 1] - x, ys[ys.length - 1] - y];
  const [cols, rows] = [c1 - c0, r1 - r0];
  const planes = [0, 1, 2].map(() => new Float32Array(w * h)) as Patchwork['planes'];
  const mask = new Uint8Array(w * h);
  const mean = new Float32Array(cols * rows * 3);
  const inside = new Uint8Array(cols * rows);
  for (let i = 0; i < xs.length; i++) xs[i] -= x;
  for (let i = 0; i < ys.length; i++) ys[i] -= y;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const cell = r * cols + c;
      inside[cell] = m.mask[(r + r0) * m.cols + c + c0];
      const sum = [0, 0, 0];
      for (let v = ys[r]; v < ys[r + 1]; v++)
        for (let u = xs[c]; u < xs[c + 1]; u++) {
          const q = ((v + y) * img.width + u + x) * 4;
          const i = v * w + u;
          mask[i] = inside[cell];
          for (let k = 0; k < 3; k++) {
            planes[k][i] = img.data[q + k];
            sum[k] += img.data[q + k];
          }
        }
      const n = Math.max(1, (xs[c + 1] - xs[c]) * (ys[r + 1] - ys[r]));
      for (let k = 0; k < 3; k++) mean[cell * 3 + k] = sum[k] / n;
    }
  return { work: { x, y, w, h, planes, mask }, cells: { cols, rows, xs, ys, mean, inside } };
}

/** A quadratic B-spline through the squares: no grid is left, and no edge either. */
function smoothSurface(work: Patchwork, cells: Cells, m: Mosaic): void {
  const { cols, rows, xs, ys, mean } = cells;
  const { w } = work;
  const p = m.block;
  const weights = (edges: Int32Array, n: number) =>
    Array.from({ length: n }, (_, c) => {
      const out: number[][] = [];
      for (let x = edges[c]; x < edges[c + 1]; x++) {
        // (Squares at the picture's border are clipped: their far edge is the one to go by.)
        const t = c === 0 ? 1 - (edges[c + 1] - x - 0.5) / p : (x + 0.5 - edges[c]) / p;
        const u = t - 0.5;
        out.push([0.5 * (0.5 - u) ** 2, 0.75 - u * u, 0.5 * (0.5 + u) ** 2]);
      }
      return out;
    });
  const wx = weights(xs, cols);
  const wy = weights(ys, rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (!cells.inside[r * cols + c]) continue;
      for (let k = 0; k < 3; k++) {
        const near: number[] = [];
        for (let j = -1; j <= 1; j++)
          for (let i = -1; i <= 1; i++) {
            const at = clamp(r + j, rows) * cols + clamp(c + i, cols);
            near.push(mean[at * 3 + k]);
          }
        for (let y = ys[r]; y < ys[r + 1]; y++) {
          const v = wy[r][y - ys[r]];
          const line = [0, 1, 2].map(
            (i) => near[i] * v[0] + near[3 + i] * v[1] + near[6 + i] * v[2],
          );
          for (let x = xs[c]; x < xs[c + 1]; x++) {
            const u = wx[c][x - xs[c]];
            work.planes[k][y * w + x] = line[0] * u[0] + line[1] * u[1] + line[2] * u[2];
          }
        }
      }
    }
  keepMeans(work, cells, 2);
}

const clamp = (i: number, n: number) => Math.max(0, Math.min(n - 1, i));

/** Bring every square's mean back to what it was, spreading the difference smoothly. */
function keepMeans(
  work: Patchwork,
  cells: Cells,
  rounds: number,
  by = 1.25,
  hold?: Float32Array,
): void {
  const { cols, rows, xs, ys, mean, inside } = cells;
  const { w, h, planes, mask } = work;
  const left = new Float32Array(cols * rows);
  // For every pixel, the square before its centre and how far on it is towards the next.
  const along = (edges: Int32Array, n: number, size: number) => {
    const at = new Int32Array(size);
    const part = new Float32Array(size);
    const mid = (c: number) => (edges[c] + edges[c + 1]) / 2;
    for (let c = 0; c < n; c++)
      for (let x = edges[c]; x < edges[c + 1]; x++) {
        const a = x + 0.5 < mid(c) ? c - 1 : c;
        at[x] = a;
        part[x] =
          a < 0 || a + 1 >= n ? (a < 0 ? 1 : 0) : (x + 0.5 - mid(a)) / (mid(a + 1) - mid(a));
      }
    return { at, part };
  };
  const ax = along(xs, cols, w);
  const ay = along(ys, rows, h);
  for (let round = 0; round < rounds; round++)
    for (let k = 0; k < 3; k++) {
      const plane = planes[k];
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const cell = r * cols + c;
          left[cell] = 0;
          if (!inside[cell]) continue;
          let sum = 0;
          for (let y = ys[r]; y < ys[r + 1]; y++)
            for (let i = y * w + xs[c]; i < y * w + xs[c + 1]; i++) sum += plane[i];
          const n = (xs[c + 1] - xs[c]) * (ys[r + 1] - ys[r]);
          left[cell] = (mean[cell * 3 + k] - sum / Math.max(1, n)) * (hold ? hold[cell] : 1);
        }
      for (let y = 0; y < h; y++) {
        const r = ay.at[y];
        const v = ay.part[y];
        const above = clamp(r, rows) * cols;
        const below = clamp(r + 1, rows) * cols;
        for (let x = 0, i = y * w; x < w; x++, i++) {
          if (!mask[i]) continue;
          const c = ax.at[x];
          const u = ax.part[x];
          const c0 = clamp(c, cols);
          const c1 = clamp(c + 1, cols);
          const a = left[above + c0] * (1 - u) + left[above + c1] * u;
          const b = left[below + c0] * (1 - u) + left[below + c1] * u;
          plane[i] += by * (a * (1 - v) + b * v);
        }
      }
    }
}

/**
 * Draw soft slopes together into edges: a coherence-enhancing shock filter (Weickert, 2003).
 * Either side of an inflection spreads towards it, along the direction the picture runs in there.
 */
function drawTogether(work: Patchwork, cells: Cells, block: number): void {
  const { w, h, planes, mask } = work;
  const n = w * h;
  const steps = Math.max(4, Math.round(0.75 * block));
  const luma = new Float32Array(n);
  const [jxx, jxy, jyy] = [0, 1, 2].map(() => new Float32Array(n));
  const sign = new Float32Array(n);
  const next = new Float32Array(n);
  const spare = new Float32Array(n);
  for (let step = 0; step < steps; step++) {
    if (step % 3 === 0) {
      // Where to: the sign of the second derivative across the local direction.
      for (let i = 0; i < n; i++)
        luma[i] = 0.3 * planes[0][i] + 0.59 * planes[1][i] + 0.11 * planes[2][i];
      blur(luma, w, h, Math.max(1, 0.16 * block), spare);
      for (let y = 0; y < h; y++)
        for (let x = 0, i = y * w; x < w; x++, i++) {
          const gx = (luma[x + 1 < w ? i + 1 : i] - luma[x ? i - 1 : i]) / 2;
          const gy = (luma[y + 1 < h ? i + w : i] - luma[y ? i - w : i]) / 2;
          jxx[i] = gx * gx;
          jxy[i] = gx * gy;
          jyy[i] = gy * gy;
        }
      for (const j of [jxx, jxy, jyy]) blur(j, w, h, Math.max(1, 0.45 * block), spare);
      for (let y = 1; y < h - 1; y++)
        for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
          const a = Math.atan2(2 * jxy[i], jxx[i] - jyy[i]) / 2;
          const [c, s] = [Math.cos(a), Math.sin(a)];
          const xx = luma[i + 1] - 2 * luma[i] + luma[i - 1];
          const yy = luma[i + w] - 2 * luma[i] + luma[i - w];
          const xy = (luma[i + w + 1] - luma[i + w - 1] - luma[i - w + 1] + luma[i - w - 1]) / 4;
          const v = c * c * xx + 2 * c * s * xy + s * s * yy;
          sign[i] = Math.tanh(v * 1.5);
        }
    }
    for (const u of planes) {
      for (let y = 1; y < h - 1; y++)
        for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
          next[i] = u[i];
          const s = sign[i];
          if (!mask[i] || !s) continue;
          // Upwind differences: grow the bright side where s < 0, the dark one where s > 0.
          const [e, o, t, b] = [u[i + 1] - u[i], u[i] - u[i - 1], u[i] - u[i - w], u[i + w] - u[i]];
          const gx = s > 0 ? Math.max(0, o, -e) : Math.max(0, -o, e);
          const gy = s > 0 ? Math.max(0, t, -b) : Math.max(0, -t, b);
          next[i] = u[i] - 0.5 * s * Math.sqrt(gx * gx + gy * gy);
        }
      for (let y = 1; y < h - 1; y++)
        for (let i = y * w + 1; i < y * w + w - 1; i++) if (mask[i]) u[i] = next[i];
    }
    if (step % 3 === 2 || step === steps - 1) keepMeans(work, cells, 1);
  }
}

/** Three box blurs: near enough a Gaussian of this standard deviation. */
function blur(a: Float32Array, w: number, h: number, sigma: number, spare: Float32Array): void {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  for (let pass = 0; pass < 3; pass++) {
    boxRows(a, spare, w, h, r);
    boxColumns(spare, a, w, h, r);
  }
}

function boxRows(a: Float32Array, out: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const at = (x: number) => a[y * w + clamp(x, w)];
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += at(x);
    for (let x = 0; x < w; x++) {
      out[y * w + x] = sum / n;
      sum += at(x + r + 1) - at(x - r);
    }
  }
}

function boxColumns(a: Float32Array, out: Float32Array, w: number, h: number, r: number): void {
  const n = 2 * r + 1;
  const sum = new Float32Array(w);
  for (let y = -r; y <= r; y++)
    for (let x = 0, i = clamp(y, h) * w; x < w; x++, i++) sum[x] += a[i];
  for (let y = 0; y < h; y++) {
    const add = clamp(y + r + 1, h) * w;
    const less = clamp(y - r, h) * w;
    for (let x = 0; x < w; x++) {
      out[y * w + x] = sum[x] / n;
      sum[x] += a[add + x] - a[less + x];
    }
  }
}
