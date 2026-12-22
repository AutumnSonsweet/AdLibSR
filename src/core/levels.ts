// The levels of detail below the result's own pixels. Level n is a plane of regions 4^n times
// finer than the one the result is made with; zooming in brings up level after level, without end.
// A level is a fixed function of position: what a spot looks like does not depend on how the
// viewer got there. Positions are worked out here in doubles and handed to the GPU as a whole
// region number plus a fraction, so that they stay exact where a float would fall apart.

/** Each level is this much finer than the one above. */
export const LEVEL_RATIO = 4;
/** Side of a region of level 0, in output pixels at 4x. */
const REGION = 110;
/** On-screen sides, in pixels, between which a level's regions fade in. */
const FADE: readonly [number, number] = [36, 220];

export interface Level {
  /** Counted from the first below the result's own pixels, which is 1. */
  n: number;
  /** Region holding the top left corner of the view, wrapped to 32 bits. */
  cell: readonly [number, number];
  /** Where in that region the corner is, 0..1. */
  at: readonly [number, number];
  /** Side of a region, in input pixels. */
  side: number;
  /** Regions per rendered pixel. */
  step: number;
  /** 0..1, how far the level has faded in. */
  fade: number;
}

export interface LevelView {
  /** The chosen output scale: regions follow the size of its pixels, as the templates do. */
  scale: number;
  /** Input position of the view's top left corner. */
  x: number;
  y: number;
  /** Rendered pixels per input pixel. */
  zoom: number;
  /** Magnification of the result's own pixels, 1 at 100%: nothing is added to those. */
  magnification: number;
  /** Screen pixels per rendered pixel; what shows goes by the screen. */
  coarseness: number;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The levels that show in a view, coarsest first. Empty at 100% and below. */
export function levelsFor(v: LevelView): Level[] {
  const out: Level[] = [];
  const opening = smoothstep(1, 1.6, v.magnification);
  if (opening <= 0) return out;
  let side = (REGION * Math.sqrt(v.scale / 4)) / v.scale;
  for (let n = 1; ; n++) {
    side /= LEVEL_RATIO;
    const px = side * v.zoom * v.coarseness;
    if (px <= FADE[0]) return out;
    const x = v.x / side;
    const y = v.y / side;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    out.push({
      n,
      cell: [(cx % 2 ** 32) | 0, (cy % 2 ** 32) | 0],
      at: [x - cx, y - cy],
      side,
      step: 1 / (side * v.zoom),
      fade: opening * smoothstep(FADE[0], FADE[1], px),
    });
  }
}
