import { describe, expect, it } from 'vitest';
import { depthOf, QUIET_UNTIL } from '../../src/engine/depths.ts';
import { DEEP_TEMPLATES, TEMPLATES } from '../../src/engine/templates.ts';

const DEPTHS = Array.from({ length: 16 }, (_, i) => i + 1);
const at = (n: number, seed: number) => depthOf(n, seed, TEMPLATES, DEEP_TEMPLATES);
const names = [...TEMPLATES, ...DEEP_TEMPLATES].map((t) => t.name);
/** The templates a level has regions for. */
const onLevel = (n: number, seed: number, where: 'any' | 'quiet' | 'natural' = 'any') =>
  names.filter((_, i) => at(n, seed).shares[i][where][1] > 0);

describe('what the levels are made of', () => {
  it('gives every region to exactly one template', () => {
    for (const n of DEPTHS)
      for (const where of ['any', 'quiet', 'natural'] as const) {
        const shares = at(n, 3)
          .shares.map((s) => s[where])
          .filter((s) => s[1] > 0)
          .sort((a, b) => a[0] - b[0]);
        expect(shares[0][0]).toBe(0);
        expect(shares.at(-1)?.[1]).toBe(1);
        for (let i = 1; i < shares.length; i++) expect(shares[i][0]).toBeCloseTo(shares[i - 1][1]);
      }
  });

  it('never shows a template on two levels in a row, once below the surface', () => {
    for (const seed of [1, 2, 3, 77, 123456])
      for (const n of DEPTHS.slice(2)) {
        const next = onLevel(n + 1, seed);
        expect(onLevel(n, seed).filter((t) => next.includes(t))).toEqual([]);
      }
  });

  it('brings in every deep template, and only below the surface', () => {
    const deep = DEEP_TEMPLATES.map((t) => t.name);
    expect(deep.length).toBeGreaterThanOrEqual(5);
    expect([1, 2].flatMap((n) => onLevel(n, 1)).filter((t) => deep.includes(t))).toEqual([]);
    expect(new Set(DEPTHS.flatMap((n) => onLevel(n, 1)))).toEqual(new Set(names));
  });

  it('is the same for the same guess, and another for another', () => {
    expect(at(7, 5)).toEqual(at(7, 5));
    expect(DEPTHS.some((n) => onLevel(n, 5).join() !== onLevel(n, 6).join())).toBe(true);
  });

  it('leaves quiet places to grain until deep down', () => {
    for (const n of DEPTHS)
      if (n < QUIET_UNTIL) expect(onLevel(n, 1, 'quiet')).toEqual(['grain']);
      else expect(onLevel(n, 1, 'quiet')).toEqual(onLevel(n, 1));
  });

  it('keeps made patterns out of natural places near the surface, as the result does', () => {
    const natural = TEMPLATES.filter((t) => t.natural).map((t) => t.name);
    expect(natural).toContain('grain');
    for (const seed of [1, 2, 3])
      for (const n of DEPTHS)
        if (n <= 2) expect(onLevel(n, seed, 'natural')).toEqual(natural);
        else expect(onLevel(n, seed, 'natural')).toEqual(onLevel(n, seed));
  });

  it('turns to another colour at every level', () => {
    for (const n of DEPTHS.slice(2)) {
      const [a, b] = [at(n, 1).tint, at(n + 1, 1).tint];
      const dot = a.reduce((s, v, i) => s + v * b[i], 0);
      expect(dot / Math.hypot(...a) / Math.hypot(...b)).toBeLessThan(0.5);
    }
  });
});
