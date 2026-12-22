// Opening files in a real browser, where there are workers and decoders.

import { describe, expect, it } from 'vitest';
import { DESKTOP, PHONE } from '../../src/core/limits.ts';
import { openPicture } from '../../src/input/open.ts';

async function png(width: number, height: number): Promise<Blob> {
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
  ctx.fillStyle = '#c83';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#158';
  ctx.fillRect(0, 0, width / 2, height / 2);
  return c.convertToBlob({ type: 'image/png' });
}

describe('openPicture', () => {
  it('opens a large picture and a small one asked for at the same time', async () => {
    const [a, b] = await Promise.all([png(2200, 2100), png(40, 30)]);
    const [large, small] = await Promise.all([
      openPicture(a, 'a.png', DESKTOP),
      openPicture(b, 'b.png', DESKTOP),
    ]);
    if (!large.ok || !small.ok) throw new Error('refused');
    expect([large.source.width, large.source.height]).toEqual([2200, 2100]);
    expect(large.notes).toEqual([]);
    expect([small.source.width, small.source.height]).toEqual([40, 30]);
    expect([...small.source.data.subarray(0, 3)]).toEqual([0x11, 0x55, 0x88]);
    // And again, with the worker that held the large one gone.
    expect((await openPicture(b, 'b.png', DESKTOP)).ok).toBe(true);
  });

  it('brings a picture within the limits and says so', async () => {
    const r = await openPicture(await png(3000, 2000), 'a.png', PHONE);
    if (!r.ok) throw new Error('refused');
    expect(r.source.width * r.source.height).toBeLessThanOrEqual(PHONE.inputPixels);
    expect(r.source.width / r.source.height).toBeCloseTo(1.5, 2);
    expect(r.notes[0]).toMatchObject({ code: 'scaled', fromWidth: 3000, fromHeight: 2000 });
  });

  it('refuses what is not a picture', async () => {
    const r = await openPicture(new Blob(['hello there']), 'a.png', DESKTOP);
    expect(r.ok).toBe(false);
  });
});
