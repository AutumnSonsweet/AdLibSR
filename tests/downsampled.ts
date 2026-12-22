// "Downsampled, the result is the input": the output averaged over each input pixel's block and
// rounded to 8 bits, against the input pixel.

import type { Consistency } from '../src/engine/upscaler.ts';

/**
 * Compare an output `scale` times larger than `input` (RGBA; alpha 255 marks pixels not to
 * compare) with the input. The rounding is done in integers, half up, as the GPU check does.
 */
export function compareDownsampled(
  output: Uint8Array | Uint8ClampedArray,
  input: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  scale: number,
): Consistency {
  const W = width * scale;
  const n = scale * scale;
  let pixels = 0;
  let sum = 0;
  let exact = 0;
  let max = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (input[i + 3] > 127) continue;
      let d = 0;
      let worst = 0;
      for (let k = 0; k < 3; k++) {
        let acc = 0;
        for (let j = 0; j < scale; j++) {
          const row = ((y * scale + j) * W + x * scale) * 4 + k;
          for (let s = 0; s < scale; s++) acc += output[row + s * 4];
        }
        const mean = Math.floor((2 * acc + n) / (2 * n));
        const diff = Math.abs(mean - input[i + k]);
        d += diff;
        if (diff > worst) worst = diff;
      }
      pixels++;
      sum += d / 3;
      if (worst === 0) exact++;
      if (worst > max) max = worst;
    }
  }
  return {
    pixels,
    meanDiff: pixels ? sum / pixels : 0,
    exact: pixels ? exact / pixels : 1,
    maxDiff: max,
  };
}
