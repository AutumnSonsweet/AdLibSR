import { describe, expect, it } from 'vitest';
import { type LevelView, levelsFor } from '../../src/core/levels.ts';

const at = (x: number, y: number, zoom: number, more: Partial<LevelView> = {}) =>
  levelsFor({ scale: 4, x, y, zoom, magnification: zoom / 4, coarseness: 1, ...more });

describe('levelsFor', () => {
  it('adds nothing to the result at its own size', () => {
    expect(at(10, 10, 4)).toEqual([]);
    expect(at(10, 10, 1)).toEqual([]);
    // However large the pixels of the result are, 100% is 100%.
    expect(at(10, 10, 16, { scale: 16, magnification: 1 })).toEqual([]);
  });

  it('brings up another level for every fourfold zoom, without end', () => {
    const counts = [8, 11, 14].map((n) => at(100, 50, 4 * 4 ** n).length);
    expect(counts[1] - counts[0]).toBe(3);
    expect(counts[2] - counts[1]).toBe(3);
    const deep = at(100, 50, 2 ** 32);
    expect(deep.length).toBeGreaterThan(12);
    // The finest is still large enough to see, and coarse levels stay.
    expect(1 / (deep.at(-1)?.step ?? 0)).toBeGreaterThan(36);
    expect(deep[0].fade).toBe(1);
  });

  it('puts a spot in the same place of the same region from any window', () => {
    const zoom = 4 * 4 ** 9;
    const spot = [1234.5678901, 987.6543219];
    const place = (px: number, py: number) =>
      at(spot[0] - px / zoom, spot[1] - py / zoom, zoom).map((l) => {
        const u = l.at[0] + px * l.step;
        const v = l.at[1] + py * l.step;
        return [(l.cell[0] + Math.floor(u)) | 0, (l.cell[1] + Math.floor(v)) | 0, u % 1, v % 1];
      });
    const a = place(3, 5);
    const b = place(1411, 873);
    expect(a.length).toBe(b.length);
    a.forEach((p, i) => {
      expect(b[i].slice(0, 2)).toEqual(p.slice(0, 2));
      expect(b[i][2]).toBeCloseTo(p[2], 2);
      expect(b[i][3]).toBeCloseTo(p[3], 2);
    });
  });

  it('keeps region numbers within 32 bits', () => {
    for (const l of at(4000.123, 4000.9, 2 ** 32)) {
      for (const c of l.cell) expect(c).toBe(c | 0);
      for (const f of l.at) expect(f >= 0 && f < 1).toBe(true);
    }
  });

  it('shows the same levels when a moving window is drawn coarser', () => {
    const fine = at(100, 50, 5000);
    const coarse = at(100, 50, 2500, { magnification: 1250, coarseness: 2 });
    expect(coarse.map((l) => l.fade)).toEqual(fine.map((l) => l.fade));
    expect(coarse.map((l) => l.step)).toEqual(fine.map((l) => l.step * 2));
  });
});
