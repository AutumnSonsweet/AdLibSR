// Finding the spot worth looking at first.

/** Less than this on average, out of 255, is nothing to look at. */
const FAINT = 4;

/**
 * The centre of the square of about `size` pixels with the largest sum in a map of `w` by `h`
 * values; null if there is next to nothing anywhere.
 */
export function busiest(
  map: Uint8Array,
  w: number,
  h: number,
  size: number,
): [x: number, y: number] | null {
  // Added up in cells first: eight to a side are fine enough.
  const cell = Math.max(1, Math.floor(Math.min(size, w, h) / 8));
  const cols = Math.floor(w / cell);
  const rows = Math.floor(h / cell);
  const side = Math.min(8, cols, rows);
  if (!side) return null;
  // sums[y][x] is the sum of all cells above and to the left.
  const stride = cols + 1;
  const sums = new Float64Array(stride * (rows + 1));
  for (let y = 0; y < rows; y++) {
    let row = 0;
    for (let x = 0; x < cols; x++) {
      for (let j = 0; j < cell; j++)
        for (let i = 0; i < cell; i++) row += map[(y * cell + j) * w + x * cell + i];
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  let best = FAINT * (side * cell) ** 2;
  let at: [number, number] | null = null;
  for (let y = 0; y + side <= rows; y++)
    for (let x = 0; x + side <= cols; x++) {
      const [a, b] = [y * stride + x, (y + side) * stride + x];
      const sum = sums[b + side] - sums[b] - sums[a + side] + sums[a];
      if (sum <= best) continue;
      best = sum;
      at = [(x + side / 2) * cell, (y + side / 2) * cell];
    }
  return at;
}
