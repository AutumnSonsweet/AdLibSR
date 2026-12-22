import { describe, expect, it } from 'vitest';
import { busiest } from '../../src/core/spots.ts';

describe('busiest', () => {
  const [w, h] = [200, 120];
  const at = (cx: number, cy: number, r: number, v = 90) => {
    const map = new Uint8Array(w * h);
    for (let y = cy - r; y < cy + r; y++) for (let x = cx - r; x < cx + r; x++) map[y * w + x] = v;
    return map;
  };

  it('finds the busy spot, to within a cell', () => {
    for (const [x, y] of [
      [60, 40],
      [150, 80],
      [20, 100],
    ]) {
      const spot = busiest(at(x, y, 16), w, h, 32) as [number, number];
      expect(Math.abs(spot[0] - x)).toBeLessThanOrEqual(4);
      expect(Math.abs(spot[1] - y)).toBeLessThanOrEqual(4);
    }
  });

  it('says so when there is nothing to see', () => {
    expect(busiest(new Uint8Array(w * h), w, h, 32)).toBeNull();
    expect(busiest(at(60, 40, 16, 1), w, h, 32)).toBeNull();
  });

  it('copes with pictures smaller than the square, and with strips', () => {
    expect(busiest(new Uint8Array(1).fill(200), 1, 1, 32)).toEqual([0.5, 0.5]);
    expect(busiest(new Uint8Array(400).fill(200), 400, 1, 40)).not.toBeNull();
  });
});
