// How a render is cut into tiles. Each tile is synthesised with a margin of `pad` pixels on every
// side, so the back-projection sees its neighbours; tile and margin together must fit the GPU's
// largest texture. Tiles start on input-pixel boundaries.

export interface TileLayout {
  /** Inner tile size in rendered pixels, a multiple of the density. */
  tileIn: number;
  /** Margin on every side, in rendered pixels. */
  pad: number;
  tiles: { ox: number; oy: number; tw: number; th: number }[];
}

/** Margin in input pixels: one for each smoothing round of the back-projection. */
export const PAD_INPUT_PIXELS = 3;

/**
 * Tiles for a render `width` x `height` at `density` rendered pixels per input pixel, at most
 * `tileSize` pixels on a side, each fitting `maxSize` with its margin.
 */
export function tileLayout(
  width: number,
  height: number,
  density: number,
  tileSize: number,
  maxSize: number,
): TileLayout {
  const pad = PAD_INPUT_PIXELS * density;
  const room = Math.min(tileSize, maxSize - 2 * pad);
  if (room < density) throw new Error(`density ${density} does not fit a ${maxSize}px texture`);
  const tileIn = Math.floor(room / density) * density;
  const tiles: TileLayout['tiles'] = [];
  for (let oy = 0; oy < height; oy += tileIn) {
    for (let ox = 0; ox < width; ox += tileIn) {
      tiles.push({ ox, oy, tw: Math.min(tileIn, width - ox), th: Math.min(tileIn, height - oy) });
    }
  }
  return { tileIn, pad, tiles };
}
