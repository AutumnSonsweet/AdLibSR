// Finding pixelation ("mosaics") in a picture, on the CPU: over all of it or over a face or a line
// of text, on grids of their own, squares a fractional number of pixels wide, saved as JPEG since.
//
// What gives a mosaic away is its steps: what two neighbouring squares differ by is all in the
// line between them, and nothing happens inside. One measure of that is used throughout: how much
// likelier a side of a square is in a mosaic than in any other picture, as a logarithm, so that
// the evidence of many squares adds up. Large blocks need a few squares, small ones many.
//   1. wherever a line down meets a line across, weigh the four squares around it, in every size;
//   2. from the best of those places, spread over the grid while the squares hold up, fit the grid
//      to the lines found, and spread again; then leave out squares with more inside than a mosaic
//      has, for it spreads into what is next to one as well;
//   3. where patches overlap, the one with more to say for itself there stays. It is a mosaic if
//      its evidence is beyond what turns up by chance, counting a step between the same two colours
//      once (pixel art and printed squares have few), and if the same grid does not run on through
//      the rest of the picture (JPEG's own blocks do).

import type { Area, RgbaImage } from './image.ts';

/** 3-pixel "blocks" turn up by chance in any low-resolution photo. */
const MIN_BLOCK = 4;
export const MAX_BLOCK = 128;

/** A grid of square blocks, `block` pixels wide (maybe fractional), one corner at (ox, oy). */
export interface MosaicGrid {
  block: number;
  /** Where a block edge lies, in pixel-edge coordinates, 0 <= ox, oy < block. */
  ox: number;
  oy: number;
}

/** The squares of a grid laid over the picture. */
interface Lattice extends MosaicGrid {
  /** Left and top edge of cell (0, 0), at or before the picture's. */
  x0: number;
  y0: number;
  cols: number;
  rows: number;
}

export interface Mosaic extends Lattice {
  /** Cells found to be part of the mosaic. */
  cells: number;
  /** Per cell, row by row: 1 in the mosaic. */
  mask: Uint8Array;
}

/** Brightness with summed-area tables, so that the mean and variance of any box are a few reads. */
class Luma {
  readonly w: number;
  readonly h: number;
  readonly y: Uint8Array;
  // (Sums wrap around at 2^32; differences over boxes of a block's size come out right all the same.)
  readonly sum: Uint32Array;
  private readonly squares: Uint32Array;

  constructor({ data: d, width: w, height: h }: RgbaImage) {
    this.w = w;
    this.h = h;
    this.y = new Uint8Array(w * h);
    const W = w + 1;
    this.sum = new Uint32Array(W * (h + 1));
    this.squares = new Uint32Array(W * (h + 1));
    for (let y = 0, i = 0; y < h; y++) {
      let s = 0;
      let q = 0;
      let at = (y + 1) * W + 1;
      for (let x = 0; x < w; x++, i++, at++) {
        const v = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29 + 128) >> 8;
        this.y[i] = v;
        s += v;
        q += v * v;
        this.sum[at] = this.sum[at - W] + s;
        this.squares[at] = this.squares[at - W] + q;
      }
    }
  }

  mean(x0: number, y0: number, x1: number, y1: number): number {
    return boxOf(this.sum, this.w + 1, x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
  }

  deviation(x0: number, y0: number, x1: number, y1: number): number {
    const mean = this.mean(x0, y0, x1, y1);
    const squares = boxOf(this.squares, this.w + 1, x0, y0, x1, y1);
    return Math.sqrt(Math.max(0, squares / ((x1 - x0) * (y1 - y0)) - mean * mean));
  }
}

/** The sum over a box, from a summed-area table with rows of `W`. */
function boxOf(t: Uint32Array, W: number, x0: number, y0: number, x1: number, y1: number): number {
  return (t[y1 * W + x1] - t[y0 * W + x1] - t[y1 * W + x0] + t[y0 * W + x0]) >>> 0;
}

// --- evidence ---------------------------------------------------------------------------------

/**
 * The evidence in one side of a square p wide: the step at it against the `inside` steps up to the
 * next line, all added up. In a picture of anything else a step is as large as any other, whatever
 * p is; in compressed mosaics the likelihood ratio was measured to rise with the logarithm of how
 * much larger it is, from even at 2.5 times. A straight edge of something else falls on a given
 * line one time in p: no side can say more than that.
 */
function weigh(step: number, inside: number, p: number): number {
  if (step + inside < 4) return 0;
  const ratio = ((step + 0.01) * p) / (2.5 * (inside + 1));
  return Math.max(-2, Math.min(1 + Math.log(p), 1.5 * Math.log(ratio)));
}

/** Of one square: the evidence in its left, right, top and bottom side, then the steps there. */
type Sides = Float64Array;

function judge(l: Luma, x0: number, y0: number, x1: number, y1: number, out: Sides): void {
  const p = (x1 - x0 + y1 - y0) / 2;
  const inset = p >= 6 ? 1 : 0;
  const { sum } = l;
  const W = l.w + 1;
  for (let axis = 0; axis < 2; axis++) {
    const from = axis ? y0 : x0;
    const to = axis ? y1 : x1;
    const size = axis ? l.h : l.w;
    const across = (axis ? x1 - x0 : y1 - y0) - 2 * inset;
    // The means of the lines from pixel to pixel, out of the table of sums: this is where the time goes.
    const step = axis ? W : 1;
    const a = axis ? x0 + inset : (y0 + inset) * W;
    const b = axis ? a + across : a + across * W;
    let before = 0;
    let inside = 0;
    let first = 0;
    let last = 0;
    const start = Math.max(0, from - 1);
    const end = Math.min(size, to + 1);
    let upTo = sum[b + start * step] - sum[a + start * step];
    for (let i = start; i < end; i++) {
      const next = sum[b + (i + 1) * step] - sum[a + (i + 1) * step];
      const v = ((next - upTo) >>> 0) / across;
      upTo = next;
      if (i > from && i < to) inside += Math.abs(v - before);
      else if (i === from && i > 0) first = v - before;
      else if (i === to) last = v - before;
      before = v;
    }
    out[2 * axis] = from > 0 ? weigh(Math.abs(first), inside, p) : 0;
    out[2 * axis + 1] = to < size ? weigh(Math.abs(last), inside, p) : 0;
    out[4 + 2 * axis] = first;
    out[5 + 2 * axis] = last;
  }
}

const total = (s: Sides): number => s[0] + s[1] + s[2] + s[3];

/** Evidence down and across, as one: a grid has lines both ways. */
const both = (x: number, y: number): number => Math.min(x + y, 4 * Math.min(x, y));

// --- 1. where lines meet ----------------------------------------------------------------------

/** A place on a grid, and the size of the squares that look best there. */
interface Seed {
  x: number;
  y: number;
  block: number;
  evidence: number;
}

/** Sizes tried at every place: a little off is still seen there, and put right in fitting. */
const SIZES: number[] = [];
for (let p = MIN_BLOCK; p <= MAX_BLOCK; p = Math.max(p + 1, Math.round(p * 1.09))) SIZES.push(p);

/** Steps from pixel to pixel along x or y, three lines at a time, summed up over the picture. */
function stepsOf({ w, h, y: Y }: Luma, alongX: boolean): Uint32Array {
  const W = w + 1;
  const sum = new Uint32Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    const m = y * w;
    const u = y ? m - w : m;
    const d = y < h - 1 ? m + w : m;
    let s = 0;
    for (let x = 0; x < w; x++) {
      if (alongX && x) {
        s += Math.abs(Y[u + x] + Y[m + x] + Y[d + x] - Y[u + x - 1] - Y[m + x - 1] - Y[d + x - 1]);
      } else if (!alongX && y) {
        const a = x ? x - 1 : 0;
        const b = x < w - 1 ? x + 1 : x;
        s += Math.abs(Y[m + a] + Y[m + x] + Y[m + b] - Y[u + a] - Y[u + x] - Y[u + b]);
      }
      sum[m + w + y + 2 + x] = sum[m + y + 1 + x] + s;
    }
  }
  return sum;
}

/**
 * Places kept in one picture. Some, all of it drawn in squares, have ten times as many; so that
 * those kept are from all over it, it is gone through in rows this far apart, again and again.
 */
const MAX_SEEDS = 5000;
const APART = 31;

/** The places where a line down and a line across meet with squares around them, best first. */
function seedsIn(l: Luma, least: number): Seed[] {
  const { w, h } = l;
  const W = w + 1;
  const [X, Y] = [stepsOf(l, true), stepsOf(l, false)];
  const down = (x: number, y: number) => boxOf(X, W, x, y - 3, x + 1, y + 3);
  const across = (x: number, y: number) => boxOf(Y, W, x - 3, y, x + 3, y + 1);
  const out: Seed[] = [];
  const s: Sides = new Float64Array(8);
  for (let part = 0; part < APART; part++)
    for (let y = MIN_BLOCK + part; y <= h - MIN_BLOCK; y += APART) {
      if (out.length >= MAX_SEEDS) break;
      for (let x = MIN_BLOCK; x <= w - MIN_BLOCK; x++) {
        const v = down(x, y);
        if (v < 36) continue;
        const u = across(x, y);
        if (u < 36) continue;
        if (v < down(x - 1, y) || v <= down(x + 1, y)) continue;
        if (u < across(x, y - 1) || u <= across(x, y + 1)) continue;
        if (v < down(x - 2, y) || (x + 3 <= w && v <= down(x + 2, y))) continue;
        if (u < across(x, y - 2) || (y + 3 <= h && u <= across(x, y + 2))) continue;
        let evidence = least;
        let block = 0;
        for (const p of SIZES) {
          if (x < p || y < p || x + p > w || y + p > h) break;
          // (Seen roughly first, all four squares together.)
          const wide = (p + 1) / 1.6;
          const atX = boxOf(X, W, x, y - p, x + 1, y + p);
          if (atX * wide < boxOf(X, W, x - p + 1, y - p, x + p, y + p) + 6 * p) continue;
          const atY = boxOf(Y, W, x - p, y, x + p, y + 1);
          if (atY * wide < boxOf(Y, W, x - p, y - p + 1, x + p, y + p) + 6 * p) continue;
          const most = 2 + 2 * Math.log(p);
          let ex = 0;
          let ey = 0;
          for (let k = 0; k < 4 && 2 * (Math.min(ex, ey) + (4 - k) * most) > evidence; k++) {
            const a = k & 1 ? x : x - p;
            const b = k & 2 ? y : y - p;
            judge(l, a, b, a + p, b + p, s);
            ex += s[0] + s[1];
            ey += s[2] + s[3];
          }
          const e = 2 * Math.min(ex, ey);
          if (e < evidence) continue;
          evidence = e;
          block = p;
        }
        if (block) out.push({ x, y, block, evidence });
      }
    }
  return out.sort((a, b) => b.evidence - a.evidence || a.y - b.y || a.x - b.x);
}

// --- 2. patches -------------------------------------------------------------------------------

/** One square of a grid: column and row counted from (ox, oy). */
interface Square {
  c: number;
  r: number;
  sides: Sides;
}

/** Squares of one grid that hang together and speak for a mosaic. */
interface Patch extends MosaicGrid {
  squares: Map<number, Square>;
  evidence: number;
  /** Mean step at their sides. */
  step: number;
}

/** A square's place on its grid as one number. */
const keyOf = (c: number, r: number): number => (r + 16384) * 32768 + c + 16384;

/** The squares left, right, above and below of one. */
const BESIDE = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/** The pixels of a square. */
function pixelsOf({ block: p, ox, oy }: MosaicGrid, c: number, r: number): Rect {
  return [ox + c * p, oy + r * p, ox + (c + 1) * p, oy + (r + 1) * p].map(Math.round) as Rect;
}
type Rect = [x0: number, y0: number, x1: number, y1: number];

const within = ([x0, y0, x1, y1]: Rect, l: Luma): boolean =>
  x0 >= 0 && y0 >= 0 && x1 <= l.w && y1 <= l.h;

/** The squares that can be reached from a place over others that all speak for a mosaic. */
function spread(l: Luma, grid: MosaicGrid, x: number, y: number): Patch {
  const squares = new Map<number, Square>();
  const seen = new Set<number>();
  const queue: Square[] = [];
  const look = (c: number, r: number) => {
    const key = keyOf(c, r);
    if (seen.has(key)) return;
    seen.add(key);
    const at = pixelsOf(grid, c, r);
    if (!within(at, l)) return;
    const sides: Sides = new Float64Array(8);
    judge(l, ...at, sides);
    if (total(sides) <= 0) return;
    const square = { c, r, sides };
    squares.set(key, square);
    queue.push(square);
  };
  const c = Math.round((x - grid.ox) / grid.block);
  const r = Math.round((y - grid.oy) / grid.block);
  for (const [i, j] of [
    [0, 0],
    [-1, 0],
    [0, -1],
    [-1, -1],
  ])
    look(c + i, r + j);
  for (let n = 0; n < queue.length; n++) {
    const { c, r } = queue[n];
    look(c + 1, r);
    look(c - 1, r);
    look(c, r + 1);
    look(c, r - 1);
  }
  return patchOf(grid, squares);
}

/** Squares of one grid with what they say together. */
function patchOf({ block, ox, oy }: MosaicGrid, squares: Map<number, Square>): Patch {
  const evidence = [0, 0];
  let step = 0;
  for (const { c, r, sides } of squares.values()) {
    const before = [squares.get(keyOf(c, r - 1)), squares.get(keyOf(c - 1, r))];
    for (let k = 0; k < 4; k++) {
      const axis = k >> 1;
      const own = sides[4 + k];
      const last = before[axis]?.sides[4 + k];
      step += Math.abs(own);
      // A step that only goes on from the square before is the edge of something larger.
      if (last === undefined || Math.abs(own - last) > 1 + 0.1 * Math.abs(own))
        evidence[axis] += sides[k];
    }
  }
  const mean = step / (4 * squares.size || 1);
  return { block, ox, oy, squares, evidence: both(evidence[0], evidence[1]), step: mean };
}

/** A line of a grid: its number, where it was found, and how much there was to see of it. */
type Line = [n: number, at: number, weight: number];

/** The grid through the steps between a patch's squares; one of whole pixels if that will do. */
function fitted(l: Luma, patch: Patch): MosaicGrid {
  const { block: p, ox, oy, squares } = patch;
  const inset = p >= 6 ? 1 : 0;
  const reach = Math.max(2, Math.ceil(p * 0.05));
  const lines = [true, false].map((down): Line[] => {
    const found = new Map<number, Float64Array>();
    const [origin, size] = down ? [ox, l.w] : [oy, l.h];
    for (const { c, r } of squares.values()) {
      if (!squares.has(down ? keyOf(c + 1, r) : keyOf(c, r + 1))) continue;
      const [x0, y0, x1, y1] = pixelsOf(patch, c, r);
      const at = down ? x1 : y1;
      if (at < reach + 1 || at > size - reach - 1) continue;
      const n = (down ? c : r) + 1;
      const steps = found.get(n) ?? new Float64Array(2 * reach + 1);
      found.set(n, steps);
      let before = 0;
      for (let d = -reach - 1; d <= reach; d++) {
        const v = down
          ? l.mean(at + d, y0 + inset, at + d + 1, y1 - inset)
          : l.mean(x0 + inset, at + d, x1 - inset, at + d + 1);
        if (d >= -reach) steps[d + reach] += Math.abs(v - before);
        before = v;
      }
    }
    return [...found].map(([n, steps]) => {
      const most = Math.max(...steps);
      let weight = 0;
      let moment = 0;
      steps.forEach((s, i) => {
        if (s <= 0.5 * most) return;
        weight += s;
        moment += s * (i - reach);
      });
      return [n, Math.round(origin + n * p) + (weight ? moment / weight : 0), weight];
    });
  });
  // Least squares, with one block size for both ways.
  let top = 0;
  let bottom = 0;
  const middle = lines.map((of) => {
    const weight = of.reduce((s, [, , w]) => s + w, 0);
    if (!weight) return null;
    const n = of.reduce((s, [n, , w]) => s + w * n, 0) / weight;
    const at = of.reduce((s, [, at, w]) => s + w * at, 0) / weight;
    for (const [k, x, w] of of) {
      top += w * (k - n) * (x - at);
      bottom += w * (k - n) ** 2;
    }
    return { n, at };
  });
  const free = bottom > 1e-6 && Math.abs(top / bottom - p) <= 1 + 0.05 * p ? top / bottom : p;
  const through = (block: number) => middle.map((m, i) => (m ? m.at - m.n * block : [ox, oy][i]));
  const off = (block: number, origin: number[]) => {
    let sum = 0;
    let weight = 1e-6;
    lines.forEach((of, i) => {
      for (const [n, at, w] of of) {
        sum += w * Math.abs(at - origin[i] - n * block);
        weight += w;
      }
    });
    return sum / weight;
  };
  const whole = Math.round(free);
  const [a, b] = [through(free), through(whole).map(Math.round)];
  return off(whole, b) < 1.2 * off(free, a) + 0.15
    ? { block: whole, ox: b[0], oy: b[1] }
    : { block: free, ox: a[0], oy: a[1] };
}

/** The patch around a place, on the grid that fits it. */
function grow(l: Luma, { x, y, block }: Seed): Patch {
  let best = spread(l, { block, ox: x, oy: y }, x, y);
  for (let n = 0; n < 6 && best.squares.size > 1; n++) {
    const grid = fitted(l, best);
    if (grid.block < MIN_BLOCK) break;
    if (grid.block === best.block && grid.ox === best.ox && grid.oy === best.oy) break;
    const next = spread(l, grid, x, y);
    if (next.evidence < 0.95 * best.evidence) break;
    const settled = next.evidence <= 1.01 * best.evidence;
    best = next;
    if (settled) break;
  }
  return best;
}

/** What there may be inside a square, against the steps at its sides. */
const MAX_ROUGH = 0.4;

/**
 * The part of a patch with most evidence whose squares are level inside. (Against half the steps
 * there are on the average at least: in a mosaic too there are squares much like those around them.)
 */
function levelPart(l: Luma, patch: Patch, rough: number): Patch {
  const inset = patch.block >= 12 ? 2 : patch.block >= 6 ? 1 : 0;
  const level = new Map<number, Square>();
  for (const [key, square] of patch.squares) {
    const { c, r, sides: s } = square;
    const [x0, y0, x1, y1] = pixelsOf(patch, c, r);
    const step = (Math.abs(s[4]) + Math.abs(s[5]) + Math.abs(s[6]) + Math.abs(s[7])) / 4;
    const inside = l.deviation(x0 + inset, y0 + inset, x1 - inset, y1 - inset);
    if (inside <= rough * Math.max(step, patch.step / 2)) level.set(key, square);
  }
  if (level.size === patch.squares.size) return patch;
  let best = patchOf(patch, new Map());
  while (level.size) {
    const part = new Map<number, Square>();
    const queue = [level.keys().next().value as number];
    for (let n = 0; n < queue.length; n++) {
      const square = level.get(queue[n]);
      if (!square) continue;
      level.delete(queue[n]);
      part.set(queue[n], square);
      for (const [x, y] of BESIDE) queue.push(keyOf(square.c + x, square.r + y));
    }
    const next = patchOf(patch, part);
    if (next.evidence > best.evidence) best = next;
  }
  return best;
}

/** Whether a pixel lies in one of a patch's squares. */
const covers = ({ block, ox, oy, squares }: Patch, x: number, y: number): boolean =>
  squares.has(keyOf(Math.floor((x - ox) / block), Math.floor((y - oy) / block)));

/** Every line of large blocks is one of small ones too: as much evidence says more for large. */
const rank = ({ evidence, block }: { evidence: number; block: number }): number =>
  evidence * Math.sqrt(block);

/** Places tried in one picture. */
const MAX_TRIES = 60;

/**
 * The patches in a picture, those with most evidence first; each place only in the best on it.
 * They start from places with `least` evidence or more.
 */
function patchesIn(l: Luma, least: number): Patch[] {
  const grown: Patch[] = [];
  for (const seed of seedsIn(l, least)) {
    if (grown.length === MAX_TRIES) break;
    const like = (q: Patch) => Math.abs(q.block - seed.block) < Math.max(1, 0.06 * q.block);
    if (!grown.some((q) => like(q) && covers(q, seed.x + 1, seed.y + 1))) grown.push(grow(l, seed));
  }
  grown.sort((a, b) => rank(b) - rank(a));
  const out: Patch[] = [];
  for (const p of grown) {
    const beaten = out.some((q) => {
      let there = 0;
      // (Looked up at their corners: of small squares inside a large one, those in the middle have
      // no steps to show, and are missing.)
      for (const { c, r, sides } of q.squares.values())
        if (covers(p, q.ox + c * q.block + 1, q.oy + r * q.block + 1)) there += total(sides);
      return there > 0.5 * p.evidence;
    });
    if (!beaten) out.push(p);
  }
  return out;
}

// --- 3. mosaics -------------------------------------------------------------------------------

/** Evidence at one place from which it is looked into. */
const MIN_SEED = 8;
/** Mean step of a mosaic, in levels: nobody sees less. */
const MIN_STEP = 2;
/** Share of its steps that may be between two colours of a palette. */
const MAX_DRAWN = 0.7;
/** What its grid may say for itself around it, against what it says inside. */
const MAX_AROUND = 0.45;
/** Squares looked at in a large patch, and over the rest of the picture. */
const SAMPLE = 300;
const SAMPLE_AROUND = 3000;
const OFF = 0.38;

/** Evidence it takes on the average of its squares. */
const MIN_EACH = 1.2;

/** The evidence it takes: more in a large picture, where more turns up by chance, and from many. */
const enough = (l: Luma, squares: number): number =>
  16 + 0.2 * squares + 6 * Math.max(0, Math.log((l.w * l.h) / 90000));

function isMosaic(img: RgbaImage, l: Luma, patch: Patch): boolean {
  const least = Math.max(enough(l, 0), MIN_EACH * patch.squares.size);
  if (patch.step < MIN_STEP || patch.evidence < least) return false;
  const every = Math.ceil(patch.squares.size / SAMPLE);
  const squares = [...patch.squares.values()].filter((_, i) => i % every === 0);
  const sides = sidesOf(img, patch, squares);
  return (
    Math.min(patch.evidence, newsIn(sides)) >= enough(l, squares.length) &&
    drawn(sides) <= MAX_DRAWN &&
    fitAround(l, patch) <= MAX_AROUND
  );
}

/** One side of a square, between two colours: a square has the same array at all its sides. */
interface Side {
  a: number[];
  b: number[];
  evidence: number;
  axis: number;
}

/** The sides between two squares of a patch: one at its edge may be the edge of anything. */
function sidesOf(img: RgbaImage, patch: Patch, squares: readonly Square[]): Side[] {
  const colours = new Map<number, number[]>();
  const colourAt = (c: number, r: number): number[] => {
    const key = keyOf(c, r);
    const colour = colours.get(key) ?? meanColour(img, pixelsOf(patch, c, r));
    colours.set(key, colour);
    return colour;
  };
  const out: Side[] = [];
  for (const { c, r, sides } of squares)
    BESIDE.forEach(([x, y], k) => {
      if (Math.abs(sides[4 + k]) < 1 || !patch.squares.has(keyOf(c + x, r + y))) return;
      const [own, other] = [colourAt(c, r), colourAt(c + x, r + y)];
      const [a, b] = k % 2 ? [own, other] : [other, own];
      out.push({ a, b, evidence: sides[k], axis: k >> 1 });
    });
  return out;
}

const apart = (a: readonly number[], b: readonly number[]): number => {
  let most = 0;
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
  return most;
};

/**
 * The evidence in some sides, with steps from one colour to another counted once each: the edge of
 * a frame is straight as well, and as long as it likes.
 */
function newsIn(sides: readonly Side[]): number {
  const known: { side: Side; times: number }[] = [];
  const of = sides.map((side) => {
    const { a, b, axis } = side;
    const same = Math.max(1.5, 0.15 * apart(a, b));
    const like = known.find(
      (q) => q.side.axis === axis && apart(q.side.a, a) <= same && apart(q.side.b, b) <= same,
    );
    const it = like ?? { side, times: 0 };
    if (!like) known.push(it);
    it.times++;
    return it;
  });
  const news = [0, 0];
  sides.forEach(({ axis, evidence }, i) => {
    news[axis] += evidence / of[i].times;
  });
  return both(news[0], news[1]);
}

/**
 * The share of the steps between squares that are from one colour of a palette to another: nearly
 * all in what was drawn in squares, pixel art, a chessboard or a QR code. Such a colour comes back,
 * the same but for compression; an average has more colours near it than that are the same.
 */
function drawn(sides: readonly Side[]): number {
  const steps = sides.filter((s) => apart(s.a, s.b) >= 5);
  const all = [...new Set(sides.flatMap((s) => [s.a, s.b]))];
  const shares = [1.5, 3].map((reach) => {
    const palette = new Set(
      all.filter((c) => {
        let same = -1;
        let near = 0;
        for (const d of all) {
          const far = apart(c, d);
          if (far <= reach) same++;
          else if (far <= 3 * reach) near++;
        }
        return same > Math.max(1, near);
      }),
    );
    return steps.filter((s) => palette.has(s.a) && palette.has(s.b)).length / (steps.length || 1);
  });
  return Math.max(...shares);
}

/** Mean colour of a box, but for its rim. */
function meanColour({ data: d, width, height }: RgbaImage, [x0, y0, x1, y1]: Rect): number[] {
  const inset = x1 - x0 >= 12 ? 2 : x1 - x0 >= 6 ? 1 : 0;
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.max(0, y0 + inset); y < Math.min(height, y1 - inset); y++)
    for (let x = Math.max(0, x0 + inset); x < Math.min(width, x1 - inset); x++, n++)
      for (let k = 0; k < 3; k++) sum[k] += d[(y * width + x) * 4 + k];
  return sum.map((v) => v / (n || 1));
}

/**
 * How much more the squares around a patch say for its grid than for the same one moved off, each
 * against one inside: nothing by chance, as much where the grid is all over the picture, as that of
 * a JPEG is. (Out of a hundred more than there are: a few squares do not tell.)
 */
function fitAround(l: Luma, patch: Patch): number {
  const { block: p, ox, oy, squares } = patch;
  const cols = Math.floor(l.w / p);
  const rows = Math.floor(l.h / p);
  const every = Math.ceil((cols * rows) / SAMPLE_AROUND);
  const s: Sides = new Float64Array(8);
  const evidence = (c: number, r: number): number => {
    const at = pixelsOf(patch, c, r);
    if (!within(at, l)) return 0;
    judge(l, ...at, s);
    return total(s);
  };
  let more = 0;
  let all = 100;
  for (let i = 0; i < cols * rows; i += every) {
    const c = (i % cols) - Math.floor(ox / p);
    const r = Math.floor(i / cols) - Math.floor(oy / p);
    if (squares.has(keyOf(c, r)) || BESIDE.some(([a, b]) => squares.has(keyOf(c + a, r + b))))
      continue;
    // (Not half a block: every other line of a JPEG is one of its lines too.)
    const e = evidence(c, r) - evidence(c + OFF, r + OFF);
    more += e;
    if (e) all++;
  }
  return more / all / (patch.evidence / squares.size);
}

/** First and one-past-last pixel whose centre lies in [a, b), clamped to [0, size]. */
export function span(a: number, b: number, size: number): [number, number] {
  return [
    Math.max(0, Math.min(size, Math.ceil(a - 0.5))),
    Math.max(0, Math.min(size, Math.ceil(b - 0.5))),
  ];
}

const mod = (a: number, n: number): number => ((a % n) + n) % n;

function lay(grid: MosaicGrid, w: number, h: number): Lattice {
  const { block: p } = grid;
  const ox = mod(grid.ox, p);
  const oy = mod(grid.oy, p);
  const x0 = ox > 1e-6 ? ox - p : 0;
  const y0 = oy > 1e-6 ? oy - p : 0;
  const cols = Math.ceil((w - x0) / p - 1e-6);
  const rows = Math.ceil((h - y0) / p - 1e-6);
  return { block: p, ox, oy, x0, y0, cols, rows };
}

/** Visit the mosaic's cells as boxes of whole pixels. */
export function eachCell(
  m: Mosaic,
  w: number,
  h: number,
  visit: (x0: number, y0: number, x1: number, y1: number, cell: number) => void,
): void {
  for (let i = 0; i < m.mask.length; i++) {
    if (!m.mask[i]) continue;
    const c = i % m.cols;
    const r = (i - c) / m.cols;
    const [xa, xb] = span(m.x0 + c * m.block, m.x0 + (c + 1) * m.block, w);
    const [ya, yb] = span(m.y0 + r * m.block, m.y0 + (r + 1) * m.block, h);
    if (xb > xa && yb > ya) visit(xa, ya, xb, yb, i);
  }
}

/** Lay a patch's grid over the picture and mark its squares, with those between them. */
function mark(l: Luma, patch: Patch): Mosaic {
  const lattice = lay(patch, l.w, l.h);
  const m = { ...lattice, cells: 0, mask: new Uint8Array(lattice.cols * lattice.rows) };
  const c0 = Math.round((patch.ox - m.x0) / m.block);
  const r0 = Math.round((patch.oy - m.y0) / m.block);
  for (const { c, r, sides } of patch.squares.values()) {
    // A level bit of picture next to a square has one step too.
    if (sides.slice(0, 4).filter((e) => e > 0).length < 2) continue;
    m.mask[(r + r0) * m.cols + c + c0] = 1;
  }
  enclose(m, l, patch.step);
  return m;
}

/** Level cells between others of the mosaic, whose steps are `step`, belong to it too. */
function enclose(m: Mosaic, l: Luma, step: number): void {
  const { cols, rows, mask, block } = m;
  for (let pass = 0; pass < 3; pass++) {
    const before = mask.slice();
    const near = (i: number, step: number, room: number) => {
      for (let k = 1; k <= Math.min(3, room); k++) if (before[i + k * step]) return true;
      return false;
    };
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (before[i]) continue;
        const [e, w] = [near(i, 1, cols - 1 - c), near(i, -1, c)];
        const [s, n] = [near(i, cols, rows - 1 - r), near(i, -cols, r)];
        const beside = e && w;
        const between = n && s;
        // (A corner is next to the mosaic on two sides.)
        const corner = (e || w) && (n || s);
        if (!beside && !between && !corner) continue;
        const [xa, xb] = span(m.x0 + c * block, m.x0 + (c + 1) * block, l.w);
        const [ya, yb] = span(m.y0 + r * block, m.y0 + (r + 1) * block, l.h);
        const inset = xb - xa > 5 && yb - ya > 5 ? 1 : 0;
        const box = [xa + inset, ya + inset, xb - inset, yb - inset] as const;
        if (box[2] <= box[0] || box[3] <= box[1]) continue;
        const [most, share] =
          beside && between ? [5, 0.5] : beside || between ? [3, 0.3] : [1, 0.2];
        if (l.deviation(...box) < Math.max(most, share * step)) mask[i] = 1;
      }
  }
  m.cells = mask.reduce((n, v) => n + v, 0);
}

/** The mosaics in a picture, the largest first; none in most. */
export function detectMosaics(img: RgbaImage): Mosaic[] {
  if (Math.min(img.width, img.height) < 3 * MIN_BLOCK) return [];
  const l = new Luma(img);
  return patchesIn(l, MIN_SEED)
    .map((p) => levelPart(l, p, MAX_ROUGH))
    .filter((p) => isMosaic(img, l, p))
    .map((p) => mark(l, p))
    .sort((a, b) => b.cells * b.block ** 2 - a.cells * a.block ** 2);
}

// --- pointed out by hand ----------------------------------------------------------------------

/** A mosaic pointed out by hand, with the size of its blocks if that was given too. */
export interface MosaicBox {
  area: Area;
  block?: number;
  /** All of the box is one, whether it looks like it or not. */
  force?: boolean;
}

/** Part of a picture as a picture of its own, and where in the picture it is. */
type Part = RgbaImage & Area;

/** The part of a picture in a rectangle, cut to what there is of it. */
function partOf(img: RgbaImage, x: number, y: number, w: number, h: number): Part {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const width = Math.max(0, Math.min(img.width, x + w) - x0);
  const height = Math.max(0, Math.min(img.height, y + h) - y0);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y0 + row) * img.width + x0) * 4;
    data.set(img.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { x: x0, y: y0, w: width, h: height, width, height, data };
}

/** The same in a box drawn by hand, where it takes less, and the share of the box to be filled. */
const POINTED_SEED = 3;
const POINTED_ENOUGH = 6;
const POINTED_ROUGH = 0.5;
const POINTED_SHARE = 0.09;

/**
 * The mosaic inside a box drawn by hand: the squares there that are level, with all that two
 * neighbours differ by in the step between them, on the grid that fits them best, or redrawn with
 * blocks of the size given. Null if the box misses the picture or holds no such squares.
 */
export function mosaicIn(img: RgbaImage, box: MosaicBox): Mosaic | null {
  const x = Math.max(0, Math.round(box.area.x));
  const y = Math.max(0, Math.round(box.area.y));
  const w = Math.min(img.width, Math.round(box.area.x + box.area.w)) - x;
  const h = Math.min(img.height, Math.round(box.area.y + box.area.h)) - y;
  if (w < 3 || h < 3) return null;
  const given =
    box.block || box.force ? gridIn(new Luma(partOf(img, x, y, w, h)), box.block) : null;
  // Squares are judged whole: with some of what is around the box.
  const margin = Math.ceil(given?.block ?? Math.max(4, Math.min(24, Math.min(w, h) / 6)));
  const wide = partOf(img, x - margin, y - margin, w + 2 * margin, h + 2 * margin);
  const inBox = { x: x - wide.x, y: y - wide.y, w, h };
  // Where the box is pixelated is one question and the size of the blocks to redraw another: a
  // size that someone is still adjusting does not make the mosaic come and go.
  const found = box.force ? null : pointedOut(wide, inBox);
  const grid = given
    ? { block: given.block, ox: given.ox + x, oy: given.oy + y }
    : found && { block: found.block, ox: found.ox + wide.x, oy: found.oy + wide.y };
  if (!grid || !(found || box.force)) return null;
  const m: Mosaic = { ...lay(grid, img.width, img.height), cells: 0, mask: new Uint8Array(0) };
  m.mask = new Uint8Array(m.cols * m.rows);
  for (let i = 0; i < m.mask.length; i++) {
    const c = i % m.cols;
    const cx = m.x0 + (c + 0.5) * m.block;
    const cy = m.y0 + ((i - c) / m.cols + 0.5) * m.block;
    if (cx < x || cy < y || cx > x + w || cy > y + h) continue;
    if (found && !marked(found, cx - wide.x, cy - wide.y)) continue;
    m.mask[i] = 1;
    m.cells++;
  }
  return m.cells ? m : null;
}

/** Whether a place is in a mosaic. */
function marked(m: Mosaic, x: number, y: number): boolean {
  const c = Math.floor((x - m.x0) / m.block);
  const r = Math.floor((y - m.y0) / m.block);
  return c >= 0 && r >= 0 && c < m.cols && r < m.rows && m.mask[r * m.cols + c] > 0;
}

/**
 * The mosaic with most to say for itself where someone has drawn a box, or null. It takes less
 * than unasked, and pixel art passes: whoever boxes that asks for it.
 */
function pointedOut(img: Part, box: Area): Mosaic | null {
  const l = new Luma(img);
  let best: Mosaic | null = null;
  let most = 0;
  for (const all of patchesIn(l, POINTED_SEED)) {
    const patch = levelPart(l, all, POINTED_ROUGH);
    const squares = [...patch.squares.values()];
    const evidence = Math.min(patch.evidence, newsIn(sidesOf(img, patch, squares)));
    const weight = rank({ evidence, block: patch.block });
    if (weight <= most || evidence < POINTED_ENOUGH || patch.step < MIN_STEP) continue;
    const m = mark(l, patch);
    let inside = 0;
    eachCell(m, l.w, l.h, (x0, y0, x1, y1) => {
      const across = Math.min(x1, box.x + box.w) - Math.max(x0, box.x);
      const down = Math.min(y1, box.y + box.h) - Math.max(y0, box.y);
      if (across > 0 && down > 0) inside += across * down;
    });
    if (inside < POINTED_SHARE * box.w * box.h) continue;
    best = m;
    most = weight;
  }
  return best;
}

/**
 * The likeliest grid of whole pixels over all of a box, of a given block size or any: at every
 * size the lines go where the picture steps most, and the evidence of all squares is added up,
 * against what as many sides come to where there is no mosaic.
 */
function gridIn(l: Luma, block?: number): MosaicGrid {
  const most = Math.min(MAX_BLOCK, Math.floor(Math.min(l.w, l.h) / 2));
  const steps = [new Float64Array(l.w), new Float64Array(l.h)];
  for (let y = 0; y < l.h; y++)
    for (let x = 0; x < l.w; x++) {
      const i = y * l.w + x;
      if (x) steps[0][x] += Math.abs(l.y[i] - l.y[i - 1]);
      if (y) steps[1][y] += Math.abs(l.y[i] - l.y[i - l.w]);
    }
  const at = (p: number): MosaicGrid => {
    const [ox, oy] = steps.map((of) => {
      const sums = new Float64Array(Math.ceil(p));
      const lines = new Float64Array(sums.length);
      of.forEach((v, i) => {
        if (!i) return;
        sums[Math.floor(i % p)] += v;
        lines[Math.floor(i % p)]++;
      });
      const mean = sums.map((v, i) => v / (lines[i] || 1));
      return mean.indexOf(Math.max(...mean));
    });
    return { block: p, ox, oy };
  };
  if (block) return at(block);
  let best: MosaicGrid | null = null;
  let score = 15;
  const s: Sides = new Float64Array(8);
  for (let p = MIN_BLOCK; p <= most; p++) {
    const grid = at(p);
    let evidence = 0;
    let sides = 0;
    for (let r = -1; r * p < l.h; r++)
      for (let c = -1; c * p < l.w; c++) {
        const box = pixelsOf(grid, c, r);
        if (!within(box, l)) continue;
        judge(l, ...box, s);
        for (let k = 0; k < 4; k++) {
          if (!s[k]) continue;
          evidence += s[k] + 1;
          sides++;
        }
      }
    // (Against how much it would vary by chance; weighted for size as patches are.)
    const z = (evidence / Math.sqrt(sides || 1)) * Math.sqrt(p);
    if (z <= score) continue;
    score = z;
    best = grid;
  }
  // Nothing to go by: about ten blocks across.
  return best ?? at(Math.max(MIN_BLOCK, Math.min(32, Math.round(Math.min(l.w, l.h) / 10))));
}
