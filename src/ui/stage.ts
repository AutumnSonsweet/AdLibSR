// What the viewer's canvas shows: the view and the loupe, each a window onto the result at some
// depth. While things move, a frame takes what can be had in time (the last render stretched a
// little, or a lighter one); once they rest, the window is rendered exactly, over several frames
// if it is large. At rest the picture depends on the window alone, not on how one got there.

import { PAD_INPUT_PIXELS } from '../core/tiles.ts';
import type { RenderJob, RenderOptions, Slot, Upscaler, Window } from '../engine/upscaler.ts';
import { type Box, type Rect, type RenderRegion, renderRegion } from './camera.ts';

/** Most rendered pixels for one window at rest. */
const MAX_PIXELS = 4096 * 4096;
/** Most rendered pixels, margins and all, in a frame that cannot wait. */
const QUICK_PIXELS: Record<Slot, number> = { main: 1.8e6, loupe: 0.4e6 };
/** Largest window below the result's own pixels that is put together within a frame. */
const DEEP_PIXELS = 2.2e6;
/** Finest rendering of the result itself, per input pixel; the levels take over from there. */
const MAX_DENSITY = 64;
/** Nothing moved for this long: at rest. */
const REST_MS = 140;

/** A rectangle of the canvas and the part of the picture it looks at. */
export interface Placement {
  slot: Slot;
  /** In canvas pixels. */
  rect: Rect;
  /** Input position of the rectangle's top left corner. */
  x: number;
  y: number;
  /** Canvas pixels per input pixel. */
  zoom: number;
  round: boolean;
}

export interface Shown {
  image: Box;
  /** The guess to show; null for the original. */
  result: { scale: number; renderScale: number; seed: number } | null;
  /** Canvas pixels per CSS pixel. */
  dpr: number;
}

export class Stage {
  private readonly redraw: () => void;
  private readonly background: readonly [number, number, number];
  private lastMove = Number.NEGATIVE_INFINITY;
  private timer = 0;
  private readonly jobs = new Map<Slot, { of: 'render' | 'deep'; key: string; job: RenderJob }>();
  private pumping = false;
  /** Whether this frame has rendered a window exactly already: the other one waits for the next. */
  private spent = false;
  /** Whether what this frame shows is as good as it gets. */
  private final = false;

  constructor(background: readonly [number, number, number], redraw: () => void) {
    this.background = background;
    this.redraw = redraw;
  }

  /** The view or the loupe moved: quick frames until it rests. */
  moved(): void {
    this.lastMove = performance.now();
    this.stop();
    clearTimeout(this.timer);
    this.timer = window.setTimeout(this.redraw, REST_MS + 10);
  }

  /** Give up the renders under way (another picture, the viewer closed). */
  stop(): void {
    for (const { job } of this.jobs.values()) job.cancel();
    this.jobs.clear();
  }

  clear(up: Upscaler): void {
    up.clear(this.background);
    this.spent = false;
    this.final = true;
  }

  /** Whether the last frame drawn is the picture at rest: nothing is left to be made for it. */
  get settled(): boolean {
    return this.final && !this.jobs.size;
  }

  draw(up: Upscaler, p: Placement, shown: Shown): void {
    const [rx, ry, rw, rh] = p.rect;
    const { image, result } = shown;
    const disc = p.round ? p.rect : undefined;
    if (disc) up.fillDisc(this.background, disc);
    // The part of the rectangle the picture covers, to whole pixels: nothing is drawn beyond it.
    const left = rx - p.x * p.zoom;
    const top = ry - p.y * p.zoom;
    const x0 = Math.max(rx, Math.round(left));
    const y0 = Math.max(ry, Math.round(top));
    const x1 = Math.min(rx + rw, Math.round(left + image.width * p.zoom));
    const y1 = Math.min(ry + rh, Math.round(top + image.height * p.zoom));
    if (x1 <= x0 || y1 <= y0) return;
    const dst: Rect = [x0, y0, x1 - x0, y1 - y0];
    const x = p.x + (x0 - rx) / p.zoom;
    const y = p.y + (y0 - ry) / p.zoom;
    const w = dst[2] / p.zoom;
    const h = dst[3] / p.zoom;
    if (!result) {
      up.present('original', [x, y, w, h], dst, disc);
      return;
    }
    const moving = performance.now() - this.lastMove < REST_MS;
    if (moving) this.final = false;
    const magnification = p.zoom / shown.dpr / result.scale;
    const held = this.prepare(up, p.slot, [x, y, w, h], p.zoom, shown, moving);
    if (!held) return;
    if (held === 'input') {
      up.present('input', [x, y, w, h], dst, disc);
      return;
    }
    if (magnification > 1 && up.deepReady) {
      const window = (coarseness: number): Window => ({
        x,
        y,
        zoom: p.zoom / coarseness,
        width: Math.ceil(dst[2] / coarseness),
        height: Math.ceil(dst[3] / coarseness),
        magnification,
        coarseness,
      });
      // A window too large for one frame is drawn at half the density first, then sharp in strips.
      let w = window(1);
      if (dst[2] * dst[3] > DEEP_PIXELS && !up.hasDeep(p.slot, w)) {
        // (Not before the render it builds on is done.)
        if (!moving && this.jobs.get(p.slot)?.of !== 'render') {
          const sharp = w;
          this.run(p.slot, 'deep', JSON.stringify(sharp), () => up.startDeep(p.slot, sharp));
        }
        w = window(2);
      }
      up.renderDeep(p.slot, w);
      const full: Rect = [x0, y0, w.width * w.coarseness, w.height * w.coarseness];
      up.presentDeep(p.slot, w.width, w.height, full, disc);
      return;
    }
    if (magnification > 1) this.final = false;
    const S = held.density;
    up.present(p.slot, [(x - held.view[0]) * S, (y - held.view[1]) * S, w * S, h * S], dst, disc);
  }

  /**
   * See that the slot holds a render good for this window; returns what it holds, or 'input' where
   * the picture as it came will do: a render of one pixel per input pixel would be the same.
   */
  private prepare(
    up: Upscaler,
    slot: Slot,
    rect: Rect,
    zoom: number,
    shown: Shown,
    moving: boolean,
  ): RenderRegion | 'input' | null {
    const { image, result } = shown;
    if (!result) return null;
    const density = Math.min(MAX_DENSITY, up.maxDensity);
    const exact = renderRegion(rect, image, zoom, density, MAX_PIXELS, up.maxSize);
    if (!exact) return null;
    const quick = withinBudget(exact, QUICK_PIXELS[slot]);
    const options = (r: RenderRegion, draft = false): RenderOptions => ({
      draft,
      scale: result.renderScale,
      seed: result.seed,
      density: r.density,
      view: r.view,
    });
    if (up.faithful && (moving ? quick : exact).density === 1) {
      this.drop(slot);
      return 'input';
    }
    const held = up.held(slot);
    const ours = held?.scale === result.renderScale && held.seed === result.seed;
    if (ours && !held.draft && same(held, exact)) {
      if (this.jobs.get(slot)?.of === 'render') this.drop(slot);
      return held;
    }
    const usable =
      ours &&
      covers(held.view, rect) &&
      held.density * 2.01 >= Math.min(exact.density, quick.density) &&
      held.density <= exact.density * 2.01;
    if (moving) {
      if (usable) return held;
      up.render(slot, options(quick, true));
      return quick;
    }
    if (quick === exact) {
      if (this.spent && usable) {
        this.final = false;
        this.redraw();
        return held;
      }
      this.spent = true;
      up.render(slot, options(exact));
      return exact;
    }
    if (!usable) up.render(slot, options(quick, true));
    this.refine(up, slot, options(exact));
    return up.held(slot);
  }

  private drop(slot: Slot): void {
    this.jobs.get(slot)?.job.cancel();
    this.jobs.delete(slot);
  }

  /** Render a slot exactly, a tile a frame, and show it when it is done. */
  private refine(up: Upscaler, slot: Slot, options: RenderOptions): void {
    this.run(slot, 'render', JSON.stringify(options), () => up.startRender(slot, options));
  }

  /** Do a job a step a frame, in place of the slot's last one, and draw again when it is done. */
  private run(slot: Slot, of: 'render' | 'deep', key: string, start: () => RenderJob): void {
    if (this.jobs.get(slot)?.key === key) return;
    this.drop(slot);
    this.jobs.set(slot, { of, key, job: start() });
    if (this.pumping) return;
    this.pumping = true;
    const pump = () => {
      const next = this.jobs.entries().next().value;
      if (!next) {
        this.pumping = false;
        return;
      }
      const [at, { job }] = next;
      let done = true;
      try {
        done = job.step();
      } catch {
        // The context went away: the viewer draws again when it is back.
      }
      if (done) {
        this.jobs.delete(at);
        this.redraw();
      }
      requestAnimationFrame(pump);
    };
    requestAnimationFrame(pump);
  }
}

/** The region itself if rendering it takes no more than `pixels`, else a coarser one. */
function withinBudget(r: RenderRegion, pixels: number): RenderRegion {
  const area = (r.view[2] + 2 * PAD_INPUT_PIXELS) * (r.view[3] + 2 * PAD_INPUT_PIXELS);
  const density = Math.max(1, Math.floor(Math.sqrt(pixels / area)));
  return density >= r.density ? r : { view: r.view, density };
}

const same = (a: RenderRegion, b: RenderRegion): boolean =>
  a.density === b.density && a.view.every((v, i) => v === b.view[i]);

const covers = (view: readonly number[], [x, y, w, h]: Rect): boolean =>
  view[0] <= x + 1e-9 &&
  view[1] <= y + 1e-9 &&
  view[0] + view[2] >= x + w - 1e-9 &&
  view[1] + view[3] >= y + h - 1e-9;
