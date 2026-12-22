// The saved file's name: the picture's own name, the program, the size and the guess, the way
// desktop upscalers name theirs ("photo_upscayl_4x_realesrgan-x4plus.png").

import { formatScale } from './size.ts';

export function resultName(
  inputName: string,
  size: { scale: number; width: number; height: number },
  seed: number,
): string {
  const stem =
    inputName
      .replace(/\.[a-z0-9]{1,5}$/i, '')
      // Characters no file system takes, and control characters.
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, '_')
      .trim()
      .slice(0, 80) || 'image';
  const whole = Math.abs(size.scale - Math.round(size.scale)) < 1e-9;
  const scale = `${formatScale(size.scale)}x`;
  const dims = whole ? '' : `_${size.width}x${size.height}`;
  return `${stem}_adlibsr_${scale}${dims}_seed${seed}.png`;
}
