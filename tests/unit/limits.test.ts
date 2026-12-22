import { describe, expect, it } from 'vitest';
import { DESKTOP, limitsFor, PHONE } from '../../src/core/limits.ts';

describe('limitsFor', () => {
  const desktop = { coarsePointer: false, memory: 8, maxTexture: 16384 };

  it('takes less on phones, with little memory, and on weak graphics', () => {
    expect(limitsFor(desktop)).toEqual(DESKTOP);
    expect(limitsFor({ ...desktop, coarsePointer: true })).toEqual(PHONE);
    expect(limitsFor({ ...desktop, memory: 4 })).toEqual(PHONE);
    expect(limitsFor({ ...desktop, maxTexture: 4096 })).toEqual(PHONE);
  });

  it('does not count on the browser telling its memory', () => {
    expect(limitsFor({ ...desktop, memory: undefined })).toEqual(DESKTOP);
  });

  it('never takes a picture larger than a texture', () => {
    expect(limitsFor({ ...desktop, maxTexture: 2048 }).inputSide).toBe(2048);
  });
});
