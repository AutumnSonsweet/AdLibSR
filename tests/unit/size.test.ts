import { describe, expect, it } from 'vitest';
import { PHONE } from '../../src/core/limits.ts';
import {
  formatScale,
  maxScaleFor as maxScale,
  planSize as plan,
  type SizeRequest,
} from '../../src/core/size.ts';
import { tileLayout } from '../../src/core/tiles.ts';

const planSize = (w: number, h: number, request: SizeRequest) => plan(w, h, request, PHONE);
const maxScaleFor = (w: number, h: number) => maxScale(w, h, PHONE);

describe('planSize', () => {
  it('turns a whole scale into a size, and that size back into the scale', () => {
    const a = planSize(768, 512, { kind: 'scale', scale: 4 });
    expect(a).toMatchObject({
      ok: true,
      width: 3072,
      height: 2048,
      renderScale: 4,
      resample: false,
    });
    const b = planSize(768, 512, { kind: 'width', width: 3072 });
    expect(b).toMatchObject({ ok: true, scale: 4, height: 2048, renderScale: 4, resample: false });
    const c = planSize(768, 512, { kind: 'height', height: 2048 });
    expect(c).toMatchObject({ ok: true, scale: 4, width: 3072, resample: false });
  });

  it('renders a fractional size at the next whole scale and resamples', () => {
    const p = planSize(500, 300, { kind: 'width', width: 1920 });
    expect(p).toMatchObject({
      ok: true,
      width: 1920,
      height: 1152,
      renderScale: 4,
      resample: true,
    });
    if (p.ok) expect(p.scale).toBeCloseTo(3.84, 10);
    const q = planSize(500, 300, { kind: 'scale', scale: 2.5 });
    expect(q).toMatchObject({ ok: true, width: 1250, height: 750, renderScale: 3, resample: true });
  });

  it('keeps the aspect ratio when a width is asked for', () => {
    const p = planSize(640, 427, { kind: 'width', width: 1920 });
    expect(p).toMatchObject({ ok: true, width: 1920, height: 1281 });
  });

  it('refuses sizes smaller than the input', () => {
    expect(planSize(800, 600, { kind: 'width', width: 400 })).toMatchObject({
      ok: false,
      reason: 'too-small',
    });
    expect(planSize(800, 600, { kind: 'scale', scale: 0.5 })).toMatchObject({
      reason: 'too-small',
    });
  });

  it('refuses nonsense', () => {
    for (const scale of [Number.NaN, Number.POSITIVE_INFINITY, 0, -2])
      expect(planSize(100, 100, { kind: 'scale', scale })).toMatchObject({ reason: 'invalid' });
    expect(planSize(0, 100, { kind: 'scale', scale: 2 })).toMatchObject({ reason: 'invalid' });
  });

  it('refuses results over the limits and says how far it can go', () => {
    const big = planSize(4000, 3000, { kind: 'scale', scale: 4 });
    expect(big).toMatchObject({ ok: false, reason: 'too-large' });
    if (!big.ok) {
      expect(big.maxScale).toBe(maxScaleFor(4000, 3000));
      const fits = planSize(4000, 3000, { kind: 'scale', scale: big.maxScale });
      expect(fits.ok).toBe(true);
      if (fits.ok) expect(fits.width * fits.height).toBeLessThanOrEqual(PHONE.outputPixels);
    }
    // A long thin picture runs into the side limit before the area limit.
    const thin = planSize(5000, 50, { kind: 'scale', scale: 4 });
    expect(thin).toMatchObject({ ok: false, reason: 'too-large' });
    if (!thin.ok) expect(5000 * thin.maxScale).toBeLessThanOrEqual(PHONE.outputSide);
    expect(planSize(10, 10, { kind: 'scale', scale: 17 })).toMatchObject({ reason: 'too-large' });
    expect(planSize(1024, 1024, { kind: 'scale', scale: 8 }).ok).toBe(true);
  });

  it('writes scales the way people do', () => {
    expect(formatScale(4)).toBe('4');
    expect(formatScale(3.8399999)).toBe('3.84');
    expect(formatScale(2.5)).toBe('2.5');
  });
});

describe('tileLayout', () => {
  /** Every rendered pixel is covered exactly once. */
  function coverage(width: number, height: number, l: ReturnType<typeof tileLayout>): boolean {
    const seen = new Uint8Array(width * height);
    for (const t of l.tiles)
      for (let y = t.oy; y < t.oy + t.th; y++)
        for (let x = t.ox; x < t.ox + t.tw; x++) seen[y * width + x]++;
    return seen.every((v) => v === 1);
  }

  it('renders a small result in one tile', () => {
    const l = tileLayout(2048, 1360, 4, 2048, 16384);
    expect(l.tiles).toHaveLength(1);
    expect(l.pad).toBe(12);
  });

  it('cuts a result larger than the GPU allows into tiles that fit', () => {
    // 1024 x 1024 at 8x on a phone whose textures stop at 4096.
    const l = tileLayout(8192, 8192, 8, 8192, 4096);
    expect(l.tileIn + 2 * l.pad).toBeLessThanOrEqual(4096);
    expect(l.tileIn % 8).toBe(0);
    expect(l.tiles.length).toBeGreaterThan(4);
    expect(coverage(8192, 8192, l)).toBe(true);
  });

  it('starts every tile on an input pixel', () => {
    const l = tileLayout(1500, 900, 3, 512, 16384);
    for (const t of l.tiles) {
      expect(t.ox % 3).toBe(0);
      expect(t.oy % 3).toBe(0);
    }
    expect(coverage(1500, 900, l)).toBe(true);
  });

  it('refuses a density no tile can hold', () => {
    expect(() => tileLayout(4000, 4000, 700, 2048, 4096)).toThrow();
  });
});
