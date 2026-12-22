import { describe, expect, it } from 'vitest';
import { prepareSource } from '../../src/core/source.ts';
import { jpeg, photo, pixelate, solid, text } from './synth.ts';

describe('telling drawings from photographs', () => {
  it('knows a screenshot', () => {
    expect(prepareSource(text(320, 240)).flat).toBe(1);
    expect(prepareSource(solid(64, 48, [30, 30, 30])).flat).toBe(1);
  });

  it('knows a photograph, with a mosaic over all of it too', () => {
    const img = photo(320, 240, 4);
    expect(prepareSource(img).flat).toBe(0);
    expect(prepareSource(jpeg(img, 75)).flat).toBe(0);
    expect(prepareSource(pixelate(img, 10, 0, 0)).flat).toBe(0);
  });

  it('copes with a picture of one row', () => {
    expect(prepareSource(solid(50, 1, [9, 9, 9])).flat).toBe(0);
  });
});
