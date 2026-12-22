/** Pixels as 8-bit RGBA, rows top to bottom. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** A rectangle of it. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function createImage(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** Composite translucent pixels onto white, in place. Returns whether there were any. */
export function flattenOntoWhite(image: RgbaImage): boolean {
  const { data } = image;
  let found = false;
  for (let p = 3; p < data.length; p += 4) {
    const a = data[p];
    if (a === 255) continue;
    found = true;
    const white = 255 * (255 - a);
    data[p - 3] = Math.round((data[p - 3] * a + white) / 255);
    data[p - 2] = Math.round((data[p - 2] * a + white) / 255);
    data[p - 1] = Math.round((data[p - 1] * a + white) / 255);
    data[p] = 255;
  }
  return found;
}
