// The one setting: how large the result is, as a scale or as a target width or height. The GPU
// renders at a whole-number scale; a fractional one is rendered at the next whole number and
// resampled down when saved.

import type { Limits } from './limits.ts';

/** The scales offered as buttons. */
export const PRESETS = [2, 4, 8] as const;
export const MAX_SCALE = 16;

export type SizeRequest =
  | { kind: 'scale'; scale: number }
  | { kind: 'width'; width: number }
  | { kind: 'height'; height: number };

export type SizePlan =
  | {
      ok: true;
      /** Exact factor from the input to the result. */
      scale: number;
      width: number;
      height: number;
      /** The whole-number scale rendered on the GPU. */
      renderScale: number;
      /** Whether the render is resampled down to width x height. */
      resample: boolean;
    }
  | {
      ok: false;
      reason: 'invalid' | 'too-small' | 'too-large';
      /** Largest scale this input allows, at least 1 unless even 1x is too large. */
      maxScale: number;
    };

/** Largest scale whose result stays within the limits, to two decimals (rounded down). */
export function maxScaleFor(width: number, height: number, limits: Limits): number {
  const bySide = limits.outputSide / Math.max(width, height);
  const byArea = Math.sqrt(limits.outputPixels / (width * height));
  return Math.min(MAX_SCALE, Math.floor(Math.min(bySide, byArea) * 100) / 100);
}

export function planSize(
  width: number,
  height: number,
  req: SizeRequest,
  limits: Limits,
): SizePlan {
  const maxScale = maxScaleFor(width, height, limits);
  let scale: number;
  if (req.kind === 'scale') scale = req.scale;
  else if (req.kind === 'width') scale = req.width / width;
  else scale = req.height / height;
  if (!Number.isFinite(scale) || scale <= 0 || !(width >= 1) || !(height >= 1))
    return { ok: false, reason: 'invalid', maxScale };
  const w = req.kind === 'width' ? Math.round(req.width) : Math.round(width * scale);
  const h = req.kind === 'height' ? Math.round(req.height) : Math.round(height * scale);
  // An upscaler: the result is at least as large as the input.
  if (scale < 1 - 1e-9 || w < width || h < height)
    return { ok: false, reason: 'too-small', maxScale };
  if (
    scale > MAX_SCALE + 1e-9 ||
    w > limits.outputSide ||
    h > limits.outputSide ||
    w * h > limits.outputPixels
  )
    return { ok: false, reason: 'too-large', maxScale };
  const whole = Math.abs(scale - Math.round(scale)) < 1e-9;
  const renderScale = whole ? Math.round(scale) : Math.ceil(scale);
  return {
    ok: true,
    scale,
    width: w,
    height: h,
    renderScale,
    resample: w !== width * renderScale || h !== height * renderScale,
  };
}

/** The scale as people write it: 4, 2.5, 3.84 (at most two decimals). */
export const formatScale = (scale: number): string => String(Math.round(scale * 100) / 100);
