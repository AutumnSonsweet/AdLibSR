import { describe, expect, it } from 'vitest';
import {
  type Camera,
  fitCamera,
  keepInView,
  panBy,
  renderRegion,
  toScreen,
  zoomAt,
} from '../../src/ui/camera.ts';

const vp = { width: 1440, height: 900 };
const img = { width: 768, height: 512 };
const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe('camera', () => {
  it('fits the picture into the room the controls leave, centred there', () => {
    const ins = { top: 60, right: 20, bottom: 100, left: 20 };
    const cam = fitCamera(img, vp, ins);
    expect(cam.zoom).toBeCloseTo(740 / 512, 10);
    const [x0, y0] = toScreen(cam, vp, 0, 0);
    const [x1, y1] = toScreen(cam, vp, img.width, img.height);
    expect((x0 + x1) / 2).toBeCloseTo(720, 6);
    expect((y0 + y1) / 2).toBeCloseTo(60 + 740 / 2, 6);
    expect(y0).toBeCloseTo(60, 6);
  });

  it('keeps the point under the cursor in place while zooming', () => {
    const cam = fitCamera(img, vp, none);
    const under = (c: Camera) => [
      c.cx + (300 - vp.width / 2) / c.zoom,
      c.cy + (200 - vp.height / 2) / c.zoom,
    ];
    const z = zoomAt(cam, 3, 300, 200, vp, 0.1, 100);
    expect(z.zoom).toBeCloseTo(cam.zoom * 3, 10);
    expect(under(z)[0]).toBeCloseTo(under(cam)[0], 9);
    expect(under(z)[1]).toBeCloseTo(under(cam)[1], 9);
  });

  it('stops zooming at the limits', () => {
    const cam = fitCamera(img, vp, none);
    expect(zoomAt(cam, 1e6, 0, 0, vp, 0.5, 64).zoom).toBe(64);
    expect(zoomAt(cam, 1e-6, 0, 0, vp, 0.5, 64).zoom).toBe(0.5);
  });

  it('keeps some of the picture at the centre when panned far', () => {
    const fit = fitCamera(img, vp, none);
    const far = keepInView(panBy({ ...fit, zoom: fit.zoom * 3 }, 1e6, -1e6), img, fit);
    expect(far.cx).toBeCloseTo(0, 9);
    expect(far.cy).toBeCloseTo(img.height, 9);
  });

  it('brings the picture back to its place on the way out, wherever it was left', () => {
    const fit = fitCamera(img, vp, { top: 60, right: 20, bottom: 100, left: 20 });
    // In at one corner, dragged away, out again about another.
    let cam = fit;
    for (let i = 0; i < 12; i++)
      cam = keepInView(zoomAt(cam, 1.3, 200, 100, vp, fit.zoom, 1e9), img, fit);
    cam = keepInView(panBy(cam, -900, 700), img, fit);
    let off = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 12; i++) {
      cam = keepInView(zoomAt(cam, 1 / 1.3, 1300, 850, vp, fit.zoom, 1e9), img, fit);
      // Never a jump: the picture's centre comes home over the last doubling.
      const [x, y] = toScreen(cam, vp, img.width / 2, img.height / 2);
      const [hx, hy] = toScreen(fit, vp, img.width / 2, img.height / 2);
      if (cam.zoom <= fit.zoom * 2) {
        expect(Math.hypot(x - hx, y - hy)).toBeLessThanOrEqual(off + 1e-6);
        off = Math.hypot(x - hx, y - hy);
      }
    }
    expect(cam.zoom).toBeCloseTo(fit.zoom, 9);
    expect(cam.cx).toBeCloseTo(fit.cx, 9);
    expect(cam.cy).toBeCloseTo(fit.cy, 9);
  });
});

describe('renderRegion', () => {
  it('renders the whole picture at the density the screen needs', () => {
    const r = renderRegion([-10, -10, 800, 540], img, 1.7, 512, 16e6);
    expect(r).toEqual({ view: [0, 0, 768, 512], density: 2 });
  });

  it('renders only around what is visible when zoomed in, on a coarse grid', () => {
    const a = renderRegion([301.1, 201.2, 40, 25], img, 36, 512, 16e6);
    const b = renderRegion([302, 202, 40, 25], img, 36, 512, 16e6);
    expect(a).toEqual(b);
    if (!a) return;
    const [x, y, w, h] = a.view;
    expect(x).toBeLessThanOrEqual(301.1);
    expect(y).toBeLessThanOrEqual(201.2);
    expect(x + w).toBeGreaterThanOrEqual(342);
    expect(y + h).toBeGreaterThanOrEqual(227);
    expect(a.density).toBe(36);
  });

  it('lowers the density rather than render more than allowed', () => {
    const r = renderRegion([0, 0, 768, 512], img, 12, 512, 4096 * 4096);
    expect(r?.density).toBe(6);
    const tiny = renderRegion([0, 0, 768, 512], img, 0.3, 512, 16e6);
    expect(tiny?.density).toBe(1);
  });

  it('gives nothing when the view is off the picture', () => {
    expect(renderRegion([2000, 2000, 100, 100], img, 2, 512, 16e6)).toBeNull();
  });
});
