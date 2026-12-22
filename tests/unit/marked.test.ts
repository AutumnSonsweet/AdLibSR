import { describe, expect, it } from 'vitest';
import { eachCell, mosaicIn } from '../../src/core/mosaic.ts';
import { prepareSource } from '../../src/core/source.ts';
import { facade, grass, jpeg, photo, pixelate, rock, sky, solid, text } from './synth.ts';

describe('a mosaic pointed out by hand', () => {
  // Three squares by three.
  const region = { x: 120, y: 90, w: 48, h: 48 };
  const small = pixelate(text(320, 240), 16, 8, 10, region);

  it('is found in a box drawn roughly around it', () => {
    const m = mosaicIn(small, { area: { x: 117.4, y: 87.2, w: 54, h: 55 } });
    expect(m).toMatchObject({ block: 16, ox: 8, oy: 10, cells: 9 });
  });

  it('takes the block size it is given', () => {
    const area = { x: 120, y: 90, w: 48, h: 48 };
    expect(mosaicIn(small, { area, block: 12 })?.block).toBe(12);
    const src = prepareSource(small, [{ area, block: 12 }]);
    expect(src.boxes).toEqual([12]);
    expect(src.data[(110 * 320 + 140) * 4 + 3]).toBe(255);
    expect(src.data[(60 * 320 + 140) * 4 + 3]).toBe(0);
  });

  it('copes with a box on a flat colour, across the edge, or beside the picture', () => {
    const flat = solid(120, 90, [200, 200, 200]);
    expect(mosaicIn(flat, { area: { x: 80, y: 40, w: 100, h: 100 } })).toBeNull();
    expect(mosaicIn(flat, { area: { x: 130, y: 10, w: 40, h: 40 } })).toBeNull();
    expect(prepareSource(flat, [{ area: { x: -50, y: 0, w: 20, h: 20 } }]).boxes).toEqual([0]);
  });

  it('leaves a picture as it was where the box holds no mosaic', () => {
    const pictures = [photo(320, 240, 4), grass(320, 240), rock(320, 240), sky(320, 240)];
    pictures.push(facade(320, 240), text(320, 240), jpeg(photo(320, 240, 2), 60));
    const areas = [
      { x: 40, y: 30, w: 120, h: 90 },
      { x: 150, y: 100, w: 60, h: 60 },
      { x: 10, y: 10, w: 300, h: 220 },
      { x: 200, y: 20, w: 36, h: 150 },
    ];
    for (const img of pictures) {
      const plain = prepareSource(img);
      expect(plain.mosaic).toBeNull();
      for (const area of areas) {
        expect(mosaicIn(img, { area })).toBeNull();
        // (Whatever block size the box is given: there is nothing in it to redraw.)
        const src = prepareSource(img, [{ area }, { area, block: 12 }]);
        expect(src.boxes).toEqual([0, 0]);
        expect(src.mosaic).toBeNull();
        expect(src.original).toBeNull();
        expect(src.data).toEqual(plain.data);
      }
    }
  });

  it('marks the squares in a box and not the picture around them', () => {
    // The shares of a rectangle that are marked, and of as much again that are marked outside it.
    const marked = (m: ReturnType<typeof mosaicIn>, r: typeof region) => {
      let [within, beyond] = [0, 0];
      if (m)
        eachCell(m, 320, 240, (x0, y0, x1, y1) => {
          const inside = x0 >= r.x && y0 >= r.y && x1 <= r.x + r.w && y1 <= r.y + r.h;
          if (inside) within += (x1 - x0) * (y1 - y0);
          else beyond += (x1 - x0) * (y1 - y0);
        });
      return [within / (r.w * r.h), beyond / (r.w * r.h)];
    };
    const r = { x: 96, y: 64, w: 96, h: 80 };
    for (const [base, block] of [
      [photo(320, 240, 4), 8],
      [grass(320, 240), 16],
      [rock(320, 240), 8],
    ] as const) {
      const img = pixelate(base, block, 0, 0, r);
      for (const ring of [0, 6, 24, 60]) {
        const area = { x: r.x - ring, y: r.y - ring, w: r.w + 2 * ring, h: r.h + 2 * ring };
        const m = mosaicIn(img, { area });
        expect(m?.block).toBe(block);
        const [within, beyond] = marked(m, r);
        expect(within).toBeGreaterThan(0.95);
        // (A level bit of picture right next to a square may pass for one.)
        expect(beyond).toBeLessThan(0.03);
      }
      // Half of it in the box: that half.
      const half = { x: r.x - 30, y: r.y - 30, w: 30 + r.w / 2, h: r.h + 60 };
      const [within, beyond] = marked(mosaicIn(img, { area: half }), { ...r, w: r.w / 2 });
      expect(within).toBeGreaterThan(0.95);
      expect(beyond).toBeLessThan(0.05);
    }
  });

  it('finds squares that were compressed afterwards', () => {
    const r = { x: 100, y: 72, w: 96, h: 84 };
    const img = jpeg(pixelate(photo(320, 240, 4), 12, 4, 0, r), 70);
    const m = mosaicIn(img, { area: { x: r.x - 10, y: r.y - 10, w: r.w + 20, h: r.h + 20 } });
    expect(m?.block).toBeCloseTo(12, 0);
    expect(m?.cells).toBeGreaterThanOrEqual(50);
  });

  it('keeps what was found unasked when a box elsewhere holds nothing', () => {
    const img = pixelate(photo(320, 240, 4), 10, 0, 0, { x: 60, y: 40, w: 180, h: 140 });
    const plain = prepareSource(img);
    expect(plain.mosaic?.block).toBe(10);
    const src = prepareSource(img, [{ area: { x: 250, y: 190, w: 60, h: 44 } }]);
    expect(src.boxes).toEqual([0]);
    expect(src.mosaic).toEqual(plain.mosaic);
    expect(src.data).toEqual(plain.data);
  });

  it('puts a box in the place of what was found there', () => {
    const img = pixelate(photo(320, 240, 4), 10, 0, 0, { x: 60, y: 40, w: 180, h: 140 });
    const area = { x: 55, y: 35, w: 190, h: 150 };
    const src = prepareSource(img, [{ area, block: 20 }]);
    expect(src.mosaic?.block).toBe(20);
  });
});

describe('a box redrawn as a mosaic all the same', () => {
  const area = { x: 100, y: 72, w: 100, h: 80 };

  it('takes all of the box and nothing beyond it', () => {
    const img = photo(320, 240, 4);
    expect(mosaicIn(img, { area })).toBeNull();
    const m = mosaicIn(img, { area, force: true });
    if (!m) throw new Error('nothing marked');
    let marked = 0;
    eachCell(m, 320, 240, (x0, y0, x1, y1) => {
      marked += (x1 - x0) * (y1 - y0);
      expect(x0).toBeGreaterThan(area.x - m.block);
      expect(y0).toBeGreaterThan(area.y - m.block);
      expect(x1).toBeLessThan(area.x + area.w + m.block);
      expect(y1).toBeLessThan(area.y + area.h + m.block);
    });
    expect(marked).toBeGreaterThan(0.8 * area.w * area.h);
    expect(mosaicIn(img, { area, force: true, block: 7 })?.block).toBe(7);
    // On a flat colour there is nothing to go by.
    const flat = solid(320, 240, [90, 140, 200]);
    expect(mosaicIn(flat, { area, force: true })?.block).toBe(8);
    expect(mosaicIn(img, { area: { ...area, x: 400 }, force: true })).toBeNull();
  });

  it('goes by the blocks that can be made out', () => {
    for (const [block, ox, oy, q] of [
      [6, 4, 0, 40],
      [10, 0, 2, 40],
      [15, 10, 12, 60],
    ]) {
      const r = { x: ox + 7 * block, y: oy + 5 * block, w: 10 * block, h: 8 * block };
      const img = jpeg(pixelate(photo(320, 240, 4), block, ox, oy, r), q);
      expect(mosaicIn(img, { area: r, force: true }), `${block} px`).toMatchObject({
        block,
        ox,
        oy,
        cells: 80,
      });
    }
  });

  it('is gone when the box is taken back', () => {
    const img = photo(320, 240, 4);
    const plain = prepareSource(img);
    expect(prepareSource(img, [{ area, force: true }]).data).not.toEqual(plain.data);
    expect(prepareSource(img, []).data).toEqual(plain.data);
  });
});
