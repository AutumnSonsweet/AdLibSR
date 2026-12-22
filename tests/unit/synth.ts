// Synthetic pictures for the tests: deterministic, so a failure can be replayed.

import type { RgbaImage } from '../../src/core/image.ts';

/** A small seeded random generator (mulberry32), 0..1. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Something like a photo: smooth shading with fine noise, so no two neighbours are equal. */
export function photo(width: number, height: number, seed = 1): RgbaImage {
  const rnd = random(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const base =
        128 + 60 * Math.sin(x * 0.07 + y * 0.03) + 40 * Math.sin(x * 0.013 - y * 0.05 + seed);
      const p = (y * width + x) * 4;
      data[p] = clamp8(base + 20 + (rnd() - 0.5) * 14);
      data[p + 1] = clamp8(base + (rnd() - 0.5) * 14);
      data[p + 2] = clamp8(base - 25 + (rnd() - 0.5) * 14);
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

export function solid(width: number, height: number, rgb: [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = rgb[0];
    data[p + 1] = rgb[1];
    data[p + 2] = rgb[2];
    data[p + 3] = 255;
  }
  return { width, height, data };
}

export function gradient(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      data[p] = clamp8((x / (width - 1)) * 255);
      data[p + 1] = clamp8((y / (height - 1)) * 255);
      data[p + 2] = 128;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Pixelate `img` inside `region` (all of it by default) with square blocks `block` pixels wide,
 * a block edge at (ox, oy): each pixel takes the mean colour of its block. A fractional block is
 * what a pixelated picture scaled with nearest-neighbour sampling looks like.
 */
export function pixelate(
  img: RgbaImage,
  block: number,
  ox: number,
  oy: number,
  region: Rect = { x: 0, y: 0, w: img.width, h: img.height },
): RgbaImage {
  const { width: w } = img;
  const data = new Uint8ClampedArray(img.data);
  const cell = (x: number, y: number) =>
    `${Math.floor((x + 0.5 - ox) / block)},${Math.floor((y + 0.5 - oy) / block)}`;
  const sums = new Map<string, number[]>();
  for (let y = region.y; y < region.y + region.h; y++) {
    for (let x = region.x; x < region.x + region.w; x++) {
      const k = cell(x, y);
      const s = sums.get(k) ?? [0, 0, 0, 0];
      sums.set(k, s);
      const p = (y * w + x) * 4;
      s[0] += img.data[p];
      s[1] += img.data[p + 1];
      s[2] += img.data[p + 2];
      s[3]++;
    }
  }
  for (let y = region.y; y < region.y + region.h; y++) {
    for (let x = region.x; x < region.x + region.w; x++) {
      const s = sums.get(cell(x, y)) as number[];
      const p = (y * w + x) * 4;
      data[p] = clamp8(s[0] / s[3]);
      data[p + 1] = clamp8(s[1] / s[3]);
      data[p + 2] = clamp8(s[2] / s[3]);
    }
  }
  return { width: img.width, height: img.height, data };
}

/** Add uniform noise of +-amount levels to every channel (a stand-in for compression noise). */
export function noisy(img: RgbaImage, amount: number, seed = 7): RgbaImage {
  const rnd = random(seed);
  const data = new Uint8ClampedArray(img.data);
  for (let p = 0; p < data.length; p += 4) {
    const n = Math.round((rnd() * 2 - 1) * amount);
    data[p] = clamp8(data[p] + n);
    data[p + 1] = clamp8(data[p + 1] + n);
    data[p + 2] = clamp8(data[p + 2] + n);
  }
  return { width: img.width, height: img.height, data };
}

const LUMA_TABLE = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];

/** What JPEG at this quality does to a picture's brightness, 8x8 block by block; colour is kept. */
export function jpeg(img: RgbaImage, quality: number): RgbaImage {
  const scale = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const table = LUMA_TABLE.map((q) => Math.max(1, Math.floor((q * scale + 50) / 100)));
  const wave = Array.from({ length: 64 }, (_, i) => {
    const [u, x] = [i >> 3, i & 7];
    return Math.sqrt(u ? 0.25 : 0.125) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  });
  /** One pass over the rows, transposing; `back` undoes it. */
  const pass = (a: number[], back: boolean) =>
    Array.from({ length: 64 }, (_, i) => {
      const [u, y] = [i >> 3, i & 7];
      let sum = 0;
      for (let k = 0; k < 8; k++) sum += a[y * 8 + k] * wave[back ? k * 8 + u : u * 8 + k];
      return sum;
    });
  const { width: w, height: h } = img;
  const out = { width: w, height: h, data: new Uint8ClampedArray(img.data) };
  for (let by = 0; by < h; by += 8)
    for (let bx = 0; bx < w; bx += 8) {
      const at = (i: number) =>
        (Math.min(h - 1, by + (i >> 3)) * w + Math.min(w - 1, bx + (i & 7))) * 4;
      const before = Array.from({ length: 64 }, (_, i) => {
        const p = at(i);
        return 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2] - 128;
      });
      // (Transposed twice: rows are rows again, for the table as for the picture.)
      const spectrum = pass(pass(before, false), false).map(
        (v, i) => Math.round(v / table[i]) * table[i],
      );
      const after = pass(pass(spectrum, true), true);
      for (let i = 0; i < 64; i++) {
        if (by + (i >> 3) >= h || bx + (i & 7) >= w) continue;
        const p = at(i);
        for (let k = 0; k < 3; k++) out.data[p + k] = img.data[p + k] + after[i] - before[i];
      }
    }
  return out;
}

/** Lines of dark strokes on white paper, about like print. */
export function text(width: number, height: number, seed = 1): RgbaImage {
  const img = solid(width, height, [255, 255, 255]);
  const rnd = random(seed);
  for (let top = 12; top + 16 < height; top += 26)
    for (let x = 14; x < width - 24; x += 12) {
      if (rnd() < 0.12) continue;
      for (let n = 0; n < 5; n++) {
        const upright = rnd() < 0.5;
        const [dx, dy] = [Math.floor(rnd() * 8), Math.floor(rnd() * 13)];
        const [sw, sh] = upright ? [2, Math.min(15 - dy, 9)] : [Math.min(10 - dx, 8), 2];
        for (let y = top + dy; y < top + dy + sh; y++)
          for (let q = x + dx; q < x + dx + sw; q++)
            img.data.set([40, 40, 40], (y * width + q) * 4);
      }
    }
  return img;
}

/** Squares drawn in a handful of colours: pixel art. */
export function pixelArt(cols: number, rows: number, block: number, colours: number): RgbaImage {
  const rnd = random(colours);
  const palette = Array.from({ length: colours }, () =>
    [0, 1, 2].map(() => Math.floor(rnd() * 256)),
  );
  const cells = Array.from({ length: cols * rows }, () => palette[Math.floor(rnd() * colours)]);
  const img = solid(cols * block, rows * block, [0, 0, 0]);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      img.data.set(
        cells[Math.floor(y / block) * cols + Math.floor(x / block)],
        (y * img.width + x) * 4,
      );
  return img;
}

/** Smooth value noise for the natural pictures: `cell` pixels to a lattice step, 0..1. */
function valueNoise(seed: number, cell: number): (x: number, y: number) => number {
  const rnd = random(seed);
  const n = 64;
  const table = Array.from({ length: n * n }, () => rnd());
  const at = (i: number, j: number) => table[(((j % n) + n) % n) * n + (((i % n) + n) % n)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const [u, v] = [x / cell, y / cell];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [s, t] = [ease(u - i), ease(v - j)];
    const top = at(i, j) * (1 - s) + at(i + 1, j) * s;
    const bottom = at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s;
    return top * (1 - t) + bottom * t;
  };
}

/** Sky: deep blue at the top to pale at the horizon, soft clouds, a little sensor noise. */
export function sky(width: number, height: number, seed = 1): RgbaImage {
  const rnd = random(seed + 50);
  const big = valueNoise(seed, 24);
  const small = valueNoise(seed + 1, 7);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const t = y / (height - 1);
      const cloud = Math.max(0, big(x, y) * 0.75 + small(x, y) * 0.25 - 0.55) * 2.6;
      const c = [40 + 90 * t, 90 + 80 * t, 190 + 50 * t].map(
        (v, k) => v + (235 - k * 3 - v) * Math.min(1, cloud) + (rnd() - 0.5) * 5,
      );
      data.set([clamp8(c[0]), clamp8(c[1]), clamp8(c[2]), 255], (y * width + x) * 4);
    }
  return { width, height, data };
}

/** Grass: saturated yellow-green ground covered in short blades leaning every which way. */
export function grass(width: number, height: number, seed = 1): RgbaImage {
  const rnd = random(seed);
  const shade = valueNoise(seed + 2, 16);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const s = 0.7 + 0.5 * shade(x, y);
      data.set([clamp8(150 * s), clamp8(165 * s), clamp8(40 * s), 255], (y * width + x) * 4);
    }
  for (let k = 0; k < (width * height) / 6; k++) {
    const [x0, y0] = [rnd() * width, rnd() * height];
    const lean = (rnd() - 0.5) * 1.6;
    const [len, light] = [4 + rnd() * 7, rnd() < 0.5 ? 0.55 : 1.35];
    for (let s = 0; s < len; s += 0.5) {
      const [x, y] = [Math.round(x0 + Math.sin(lean) * s), Math.round(y0 - Math.cos(lean) * s)];
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[p + c] = clamp8(data[p + c] * light);
    }
  }
  return { width, height, data };
}

/** Rock: grey stone, blotchy at every size, with dark pits and pale flecks. */
export function rock(width: number, height: number, seed = 1): RgbaImage {
  const rnd = random(seed + 9);
  const octaves = [32, 12, 5, 2].map((cell, i) => valueNoise(seed + 10 + i, cell));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = octaves.reduce((sum, o, i) => sum + (o(x, y) - 0.5) * [90, 60, 45, 35][i], 0);
      const fleck = rnd() < 0.03 ? (rnd() < 0.5 ? -50 : 40) : 0;
      const g = 120 + v + fleck;
      data.set([clamp8(g + 6), clamp8(g + 2), clamp8(g - 4), 255], (y * width + x) * 4);
    }
  return { width, height, data };
}

/** A facade: a plastered wall with rows of framed windows, slightly uneven light. */
export function facade(width: number, height: number, seed = 1): RgbaImage {
  const img = photo(width, height, seed);
  const rnd = random(seed + 30);
  const d = img.data;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const wall = 0.25 * (d[p] - 128);
      const [cx, cy] = [(x - 3) % 16, (y - 4) % 20];
      const frame = cx >= 0 && cx < 11 && cy >= 0 && cy < 14;
      const glass = cx >= 2 && cx < 9 && cy >= 2 && cy < 12 && cx !== 5 && cy !== 7;
      const v = glass ? 45 + rnd() * 10 : frame ? 225 : 175 + wall;
      d.set([clamp8(v + 12), clamp8(v + 4), clamp8(v - 10)], p);
    }
  return img;
}
