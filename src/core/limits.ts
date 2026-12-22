// How large a picture and a result may be, by device. Results are made and saved a tile at a time,
// so what limits them is patience; what limits inputs is graphics memory.

export interface Limits {
  /** Larger pictures are scaled down while decoding. */
  inputSide: number;
  inputPixels: number;
  /** Longest side and size of a result. */
  outputSide: number;
  outputPixels: number;
  /** Larger pictures are analysed at half their resolution, which takes a quarter of the memory. */
  analysisPixels: number;
  /** Side of the tiles results are made in, margin included. */
  scratchSide: number;
}

export const DESKTOP: Limits = {
  inputSide: 8192,
  inputPixels: 4096 * 4096,
  outputSide: 16384,
  outputPixels: 16384 * 16384,
  analysisPixels: 2048 * 2048,
  scratchSide: 2048,
};

export const PHONE: Limits = {
  inputSide: 4096,
  inputPixels: 2048 * 2048,
  outputSide: 16384,
  outputPixels: 8192 * 8192,
  analysisPixels: 1024 * 1024,
  scratchSide: 1024,
};

export interface Device {
  /** Used with fingers: a phone or a tablet. */
  coarsePointer: boolean;
  /** In gigabytes, where the browser tells. */
  memory: number | undefined;
  /** Longest side of a texture. */
  maxTexture: number;
}

export function limitsFor(d: Device): Limits {
  const small = d.coarsePointer || (d.memory ?? 8) < 8 || d.maxTexture < 8192;
  const l = small ? PHONE : DESKTOP;
  return { ...l, inputSide: Math.min(l.inputSide, d.maxTexture) };
}
