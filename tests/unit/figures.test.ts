// The page's pictures: every crop and box inside its picture, and every source credited.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COMPARISONS,
  credits,
  EXAMPLES_SOURCE,
  METHOD,
  SCALE,
  TEASER,
} from '../../src/ui/figures.ts';

const notices = readFileSync(new URL('../../THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8');
const commons = (file: string) =>
  `https://commons.wikimedia.org/wiki/File:${encodeURI(file.replaceAll(' ', '_'))}`;

const inside = (
  [x, y, w, h]: readonly [number, number, number, number],
  width: number,
  height: number,
) => x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height;

describe('figures', () => {
  it('crops lie inside the enlargements, boxes inside the inputs', () => {
    for (const { name, source, crop } of COMPARISONS) {
      const [w, h] = source.size;
      expect(inside(crop, w * SCALE, h * SCALE), name).toBe(true);
      // Shown 4:3, like the comparisons beside it.
      expect(crop[2] / crop[3], name).toBeCloseTo(4 / 3, 5);
      if (source.part) expect(inside(source.part, 1, 1), name).toBe(true);
      if (source.mosaic) expect(inside(source.mosaic.box, w, h), name).toBe(true);
    }
    const [w, h] = TEASER.source.size;
    for (const box of [METHOD.crop, ...TEASER.insets])
      expect(inside(box, w * SCALE, h * SCALE), `${box}`).toBe(true);
  });

  it('every source is credited, with its page on Commons', () => {
    const sources = [TEASER.source, ...COMPARISONS.map((c) => c.source), EXAMPLES_SOURCE];
    for (const s of sources) {
      expect(notices).toContain(commons(s.file));
      expect(notices.replace(/\s+/g, ' ')).toContain(`by ${s.author}`);
    }
    expect(credits().map((c) => c.author)).toEqual([...new Set(sources.map((s) => s.author))]);
  });
});
