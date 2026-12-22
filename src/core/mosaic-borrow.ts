// Filling a mosaic with pieces of the rest of the picture: for every square, a place whose squares
// would come out alike if it were pixelated too. The search is PatchMatch (Barnes et al., 2009):
// random guesses, then what the neighbours have found. Neighbours that go on where the last one
// left off are preferred, so that whole letters and branches come across in one piece.

import type { RgbaImage } from './image.ts';
import type { Cells, Patchwork } from './mosaic-fill.ts';
import { random } from './random.ts';

export interface Borrowed {
  /** Share of the squares for which something was found. */
  share: number;
  /** Per square, how far its mean still has to be what it was (0 to 1). */
  hold: Float32Array;
}

/** Summed-area tables of a picture's channels. */
class Sums {
  readonly w: number;
  readonly h: number;
  private readonly t: Float64Array[];

  constructor({ data: d, width: w, height: h }: RgbaImage, taken: Uint8Array) {
    this.w = w;
    this.h = h;
    const W = w + 1;
    this.t = [0, 1, 2, 3].map((k) => {
      const t = new Float64Array(W * (h + 1));
      for (let y = 0, i = 0; y < h; y++) {
        let sum = 0;
        for (let x = 0, at = (y + 1) * W + 1; x < w; x++, i++, at++) {
          sum += k < 3 ? d[i * 4 + k] : taken[i] ? 1 : 0;
          t[at] = t[at - W] + sum;
        }
      }
      return t;
    });
  }

  /** Sum over a box of one channel (3: pixels taken by a mosaic). */
  box(k: number, x0: number, y0: number, x1: number, y1: number): number {
    const t = this.t[k];
    const W = this.w + 1;
    return t[y1 * W + x1] - t[y0 * W + x1] - t[y1 * W + x0] + t[y0 * W + x0];
  }
}

export function borrow(
  img: RgbaImage,
  work: Patchwork,
  cells: Cells,
  block: number,
  taken: Uint8Array,
): Borrowed | null {
  const p = Math.round(block);
  const { cols, rows, xs, ys, mean, inside } = cells;
  const { width: W, height: H } = img;
  if (W < 4 * p || H < 4 * p) return null;
  const sums = new Sums(img, taken);
  const rnd = random(cols * 7919 + rows);
  const n = cols * rows;
  // What a square looks like: itself and its eight neighbours, as a middle colour, the direction
  // in which their colours differ most, and how far along it each of them lies. A piece is judged
  // and recoloured along these directions: yellow letters on black can stand in for red on blue.
  const want = Array.from({ length: n }, (_, cell) => {
    if (!inside[cell]) return null;
    const look = new Look();
    const c = cell % cols;
    const r = (cell - c) / cols;
    for (let j = 0, i = 0; j < 3; j++)
      for (let q = 0; q < 3; q++)
        for (let k = 0; k < 3; k++, i++)
          look.colours[i] = mean[(clamp(r + j - 1, rows) * cols + clamp(c + q - 1, cols)) * 3 + k];
    look.settle();
    return look;
  });
  // Per square: where its piece comes from (top left), how bad it is, and how to recolour it.
  const sx = new Int32Array(n).fill(-1);
  const sy = new Int32Array(n);
  const cost = new Float32Array(n).fill(Number.POSITIVE_INFINITY);
  const gain = new Float32Array(n).fill(1);
  const have = new Look();
  const area = p * p;
  let fitGain = 1;
  const see = (x: number, y: number) => {
    for (let j = 0, i = 0; j < 3; j++)
      for (let q = 0; q < 3; q++)
        for (let k = 0; k < 3; k++, i++) {
          const left = x + (q - 1) * p;
          const top = y + (j - 1) * p;
          have.colours[i] = sums.box(k, left, top, left + p, top + p) / area;
        }
    have.settle();
  };
  const judge = (cell: number, x: number, y: number): number => {
    if (x < p || y < p || x + 2 * p > W || y + 2 * p > H) return Number.POSITIVE_INFINITY;
    if (sums.box(3, x - p, y - p, x + 2 * p, y + 2 * p) > 0) return Number.POSITIVE_INFINITY;
    const w = want[cell] as Look;
    see(x, y);
    let ab = 0;
    let bb = 0;
    for (let i = 0; i < 9; i++) {
      ab += w.along[i] * have.along[i];
      bb += have.along[i] ** 2;
    }
    fitGain = bb > 12 ? ab / bb : 1;
    // Contrast may be turned up or down a little, and (at a price) inside out.
    let price = 0;
    if (fitGain < 0) price += 250;
    const size = Math.min(1.7, Math.max(0.6, Math.abs(fitGain)));
    fitGain = fitGain < 0 ? -size : size;
    price += 500 * Math.log(size) ** 2;
    let sum = 0;
    for (let i = 0; i < 9; i++)
      sum += (i === 4 ? 4 : 1) * (w.along[i] - fitGain * have.along[i]) ** 2;
    let colour = 0;
    for (let k = 0; k < 3; k++) colour += (w.middle[k] - have.middle[k]) ** 2;
    // Skin takes after skin and nothing else does: no letters on a face, no eyes on a wall.
    if (w.skin !== have.skin || (w.skin && fitGain < 0)) return Number.POSITIVE_INFINITY;
    const other = Math.min(40, grounds(w, have));
    return sum / 4 + price + colour * (w.skin ? 1.2 : 0.12) + (w.skin ? 0 : 20 * other);
  };
  const attempt = (cell: number, x: number, y: number, favour: number) => {
    const c = judge(cell, x, y) * favour;
    if (c >= cost[cell]) return;
    cost[cell] = c;
    sx[cell] = x;
    sy[cell] = y;
    gain[cell] = fitGain;
  };
  const list: number[] = [];
  for (let i = 0; i < n; i++) if (inside[i]) list.push(i);
  const TRIES = 80;
  for (const i of list)
    for (let k = 0; k < TRIES; k++)
      attempt(i, p + Math.floor(rnd() * (W - 3 * p)), p + Math.floor(rnd() * (H - 3 * p)), 1);
  for (let round = 0; round < 6; round++) {
    const back = round % 2 === 1;
    for (let q = 0; q < list.length; q++) {
      const i = list[back ? list.length - 1 - q : q];
      const c = i % cols;
      const r = (i - c) / cols;
      const d = back ? -1 : 1;
      for (const [dc, dr] of [
        [-d, 0],
        [0, -d],
      ]) {
        const [c2, r2] = [c + dc, r + dr];
        if (c2 < 0 || r2 < 0 || c2 >= cols || r2 >= rows) continue;
        const j = r2 * cols + c2;
        if (sx[j] >= 0) attempt(i, sx[j] - dc * p, sy[j] - dr * p, 0.5);
      }
      for (let reach = Math.max(W, H) / 2; reach >= 1 && sx[i] >= 0; reach /= 2)
        attempt(
          i,
          Math.round(sx[i] + (rnd() * 2 - 1) * reach),
          Math.round(sy[i] + (rnd() * 2 - 1) * reach),
          1,
        );
    }
  }
  // Lay the pieces, each a little larger than its square, fading into the next.
  const { w, h, planes, mask } = work;
  const fade = Math.max(1, Math.round(p * 0.15));
  const sum = [0, 1, 2].map(() => new Float32Array(w * h));
  const weight = new Float32Array(w * h);
  let found = 0;
  const hold = new Float32Array(n).fill(1);
  for (const i of list) {
    if (sx[i] < 0) continue;
    const to = want[i] as Look;
    see(sx[i], sy[i]);
    const c = i % cols;
    const r = (i - c) / cols;
    const trust = Math.min(1, Math.max(0, 2 - cost[i] / (to.skin ? ALIKE_SKIN : ALIKE)));
    found += trust;
    const centre = [0, 1, 2].map((k) => have.colours[12 + k]);
    // What is off the main direction keeps its own colour, if the two places are coloured alike.
    let apart = 0;
    for (let k = 0; k < 3; k++) apart += (to.middle[k] - have.middle[k]) ** 2;
    const own = Math.exp(-apart / 1800);
    // On the same paper (or the same black) a piece keeps its ground: letters may come out a little
    // lighter or heavier than they were, but not on a grey patch.
    const shift = Math.min(1, Math.max(0.15, (grounds(to, have) - 4) / 24));
    hold[i] = 1 - trust * (1 - shift);
    const off = [0, 1, 2].map((k) => mean[i * 3 + k] - centre[k]);
    const lighter = 0.3 * off[0] + 0.59 * off[1] + 0.11 * off[2];
    const base = off.map((d, k) => centre[k] + d - lighter * (1 - shift));
    for (let v = -fade; v < p + fade; v++) {
      const y = ys[r] + v;
      if (y < 0 || y >= h) continue;
      const wy = ramp(v, p, fade);
      for (let u = -fade; u < p + fade; u++) {
        const x = xs[c] + u;
        if (x < 0 || x >= w || !mask[y * w + x]) continue;
        const a = wy * ramp(u, p, fade) * trust;
        const q = ((sy[i] + v) * W + sx[i] + u) * 4;
        const d = [0, 1, 2].map((k) => img.data[q + k] - centre[k]);
        const t = d[0] * have.axis[0] + d[1] * have.axis[1] + d[2] * have.axis[2];
        weight[y * w + x] += a;
        for (let k = 0; k < 3; k++)
          sum[k][y * w + x] +=
            a *
            (base[k] +
              (1 + (gain[i] - 1) * shift) * t * to.axis[k] +
              own * (d[k] - t * have.axis[k]));
      }
    }
  }
  for (let i = 0; i < w * h; i++) {
    if (!weight[i]) continue;
    const t = Math.min(1, weight[i]);
    for (let k = 0; k < 3; k++) planes[k][i] = planes[k][i] * (1 - t) + (sum[k][i] / weight[i]) * t;
  }
  return found ? { share: found / list.length, hold } : null;
}

/** Up to this cost a piece goes in as it is; at twice as much it is not used at all. */
const ALIKE = 2500;
const ALIKE_SKIN = 900;

/** Three by three squares: colours, their middle, main direction, and place along it. */
class Look {
  readonly colours = new Float32Array(27);
  readonly middle = new Float32Array(3);
  readonly axis = new Float32Array(3);
  readonly along = new Float32Array(9);
  skin = false;
  /** Brightness of the darkest and of the brightest square. */
  dark = 0;
  bright = 0;

  /** Work out the rest from the colours. */
  settle(): void {
    const { colours: c, middle: m, axis, along } = this;
    m.fill(0);
    for (let i = 0; i < 27; i++) m[i % 3] += c[i] / 9;
    let [rr, rg, rb, gg, gb, bb] = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 27; i += 3) {
      const [r, g, b] = [c[i] - m[0], c[i + 1] - m[1], c[i + 2] - m[2]];
      rr += r * r;
      rg += r * g;
      rb += r * b;
      gg += g * g;
      gb += g * b;
      bb += b * b;
    }
    // The main direction by a few power iterations from grey, which it mostly is.
    let [x, y, z] = [0.577, 0.578, 0.577];
    for (let k = 0; k < 4; k++) {
      const [a, b, d] = [
        rr * x + rg * y + rb * z,
        rg * x + gg * y + gb * z,
        rb * x + gb * y + bb * z,
      ];
      const size = Math.hypot(a, b, d);
      if (size < 1) break;
      [x, y, z] = [a / size, b / size, d / size];
    }
    if (0.3 * x + 0.59 * y + 0.11 * z < 0) [x, y, z] = [-x, -y, -z];
    axis[0] = x;
    axis[1] = y;
    axis[2] = z;
    for (let i = 0; i < 9; i++)
      along[i] = (c[i * 3] - m[0]) * x + (c[i * 3 + 1] - m[1]) * y + (c[i * 3 + 2] - m[2]) * z;
    this.skin = isSkin(c[12], c[13], c[14]);
    this.dark = 255;
    this.bright = 0;
    for (let i = 0; i < 27; i += 3) {
      const y = 0.3 * c[i] + 0.59 * c[i + 1] + 0.11 * c[i + 2];
      if (y < this.dark) this.dark = y;
      if (y > this.bright) this.bright = y;
    }
  }
}

/** How far apart the white (or black) two looks are written on is; none if it is neither. */
function grounds(a: Look, b: Look): number {
  const white = a.bright > 215 ? Math.abs(a.bright - b.bright) : 99;
  const black = a.dark < 30 ? Math.abs(a.dark - b.dark) : 99;
  return Math.min(white, black);
}

/** Skin, or something of its colour: from pale to brown, redder than it is blue. */
function isSkin(r: number, g: number, b: number): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 + 0.564 * (b - y);
  const cr = 128 + 0.713 * (r - y);
  return y > 50 && cb > 80 && cb < 125 && cr > 136 && cr < 172;
}

const clamp = (i: number, n: number) => Math.max(0, Math.min(n - 1, i));

/** 1 inside a piece, down to 0 over the margin on either side of its edge. */
function ramp(v: number, p: number, fade: number): number {
  const t = Math.min(v + fade + 0.5, p + fade - v - 0.5) / (2 * fade);
  return Math.max(0, Math.min(1, t));
}
