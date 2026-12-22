import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { resultName } from '../../src/core/naming.ts';
import { crc32, PngWriter } from '../../src/core/png.ts';
import { AreaResampler } from '../../src/core/resample.ts';
import { photo } from './synth.ts';

/** Read back a PNG written by PngWriter: check every CRC, inflate, undo the Paeth filter. */
function readPng(bytes: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  let p = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  const types: string[] = [];
  while (p < bytes.length) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const crc = (crc32(bytes.subarray(p + 4, p + 8 + len)) ^ 0xffffffff) >>> 0;
    expect(view.getUint32(p + 8 + len)).toBe(crc);
    types.push(type);
    if (type === 'IHDR') {
      width = view.getUint32(p + 8);
      height = view.getUint32(p + 12);
      expect([bytes[p + 16], bytes[p + 17]]).toEqual([8, 2]);
    }
    if (type === 'IDAT') idat.push(bytes.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  expect(types[0]).toBe('IHDR');
  expect(types.at(-1)).toBe('IEND');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 3;
  const rgb = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    expect(raw[y * (stride + 1)]).toBe(4);
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? rgb[y * stride + i - 3] : 0;
      const b = y > 0 ? rgb[(y - 1) * stride + i] : 0;
      const c = i >= 3 && y > 0 ? rgb[(y - 1) * stride + i - 3] : 0;
      const q = a + b - c;
      const pa = Math.abs(q - a);
      const pb = Math.abs(q - b);
      const pc = Math.abs(q - c);
      const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      rgb[y * stride + i] = (raw[y * (stride + 1) + 1 + i] + pred) & 0xff;
    }
  }
  return { width, height, rgb };
}

describe('PngWriter', () => {
  it('writes a picture given in bands that reads back exactly', async () => {
    const img = photo(37, 23);
    const png = new PngWriter(37, 23);
    await png.addRows(img.data.subarray(0, 37 * 10 * 4), 10);
    await png.addRows(img.data.subarray(37 * 10 * 4), 13);
    const back = readPng(new Uint8Array(await (await png.finish()).arrayBuffer()));
    expect([back.width, back.height]).toEqual([37, 23]);
    for (let i = 0; i < 37 * 23; i++) {
      expect(back.rgb[i * 3]).toBe(img.data[i * 4]);
      expect(back.rgb[i * 3 + 2]).toBe(img.data[i * 4 + 2]);
    }
  });

  it('refuses missing or extra rows', async () => {
    const png = new PngWriter(4, 2);
    await png.addRows(new Uint8Array(4 * 4), 1);
    await expect(png.finish()).rejects.toThrow();
    await expect(new PngWriter(4, 1).addRows(new Uint8Array(32), 2)).rejects.toThrow();
    expect(() => new PngWriter(0, 5)).toThrow();
  });
});

describe('AreaResampler', () => {
  function run(
    src: Uint8Array | Uint8ClampedArray,
    sw: number,
    sh: number,
    dw: number,
    dh: number,
    band: number,
  ) {
    const r = new AreaResampler(sw, sh, dw, dh);
    const out: number[] = [];
    let rows = 0;
    for (let y = 0; y < sh; y += band) {
      const n = Math.min(band, sh - y);
      const got = r.push(src.subarray(y * sw * 4, (y + n) * sw * 4), n);
      rows += got.rows;
      out.push(...got.rgba);
    }
    expect(rows).toBe(dh);
    return new Uint8Array(out);
  }

  it('averages whole blocks when the ratio is whole', () => {
    const src = new Uint8ClampedArray([
      0, 0, 0, 255, 100, 0, 0, 255, 8, 8, 8, 255, 8, 8, 8, 255, 200, 0, 0, 255, 100, 0, 0, 255, 8,
      8, 8, 255, 8, 8, 8, 255,
    ]);
    const out = run(src, 4, 2, 2, 1, 1);
    expect([...out]).toEqual([100, 0, 0, 255, 8, 8, 8, 255]);
  });

  it('keeps the overall brightness at a fractional ratio, whatever the bands', () => {
    const img = photo(100, 60);
    const a = run(img.data, 100, 60, 96, 57, 7);
    const b = run(img.data, 100, 60, 96, 57, 60);
    expect([...a]).toEqual([...b]);
    const mean = (d: ArrayLike<number>) => {
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += d[i];
      return s / (d.length / 4);
    };
    expect(Math.abs(mean(a) - mean(img.data))).toBeLessThan(0.5);
  });

  it('only scales down', () => {
    expect(() => new AreaResampler(10, 10, 20, 10)).toThrow();
  });
});

describe('resultName', () => {
  it('names the scale and the guess', () => {
    expect(resultName('街景.jpg', { scale: 4, width: 3072, height: 2048 }, 3)).toBe(
      '街景_adlibsr_4x_seed3.png',
    );
  });

  it('adds the size when the scale is fractional', () => {
    expect(resultName('a.png', { scale: 1920 / 500, width: 1920, height: 1152 }, 1)).toBe(
      'a_adlibsr_3.84x_1920x1152_seed1.png',
    );
  });

  it('cleans names file systems refuse', () => {
    expect(resultName('a:b*c?.webp', { scale: 2, width: 2, height: 2 }, 9)).toBe(
      'a_b_c__adlibsr_2x_seed9.png',
    );
    expect(resultName('.png', { scale: 2, width: 2, height: 2 }, 1)).toBe(
      'image_adlibsr_2x_seed1.png',
    );
  });
});
