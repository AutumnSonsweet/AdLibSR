import { describe, expect, it } from 'vitest';
import { DESKTOP } from '../../src/core/limits.ts';
import { SizeStore } from '../../src/ui/size-picker.ts';

const small = { width: 320, height: 212 };
const large = { width: 4000, height: 3000 };

describe('the size chosen and the pictures it is asked of', () => {
  it('goes back to a preset where a width of one picture is too small for the next', () => {
    const store = new SizeStore(DESKTOP);
    store.setImage(small);
    store.set({ kind: 'width', width: 1000 });
    store.setImage(large);
    expect(store.request).toEqual({ kind: 'scale', scale: 4 });
    expect(store.plan()?.ok).toBe(true);
    store.setImage(small);
    expect(store.request).toEqual({ kind: 'width', width: 1000 });
  });

  it('takes the largest preset a picture allows, and the chosen one again for the next', () => {
    const store = new SizeStore(DESKTOP);
    store.set({ kind: 'scale', scale: 8 });
    store.setImage(large);
    expect(store.request).toEqual({ kind: 'scale', scale: 4 });
    store.setImage({ width: 8000, height: 1000 });
    expect(store.request).toEqual({ kind: 'scale', scale: 2 });
    store.setImage(small);
    expect(store.request).toEqual({ kind: 'scale', scale: 8 });
  });

  it('puts what cannot be right once it is done with', () => {
    const store = new SizeStore(DESKTOP);
    store.setImage(small);
    store.set({ kind: 'width', width: 9_999_999 });
    expect(store.plan()?.ok).toBe(false);
    store.settle();
    expect(store.request).toEqual({ kind: 'scale', scale: 4 });
    store.set({ kind: 'scale', scale: 3 });
    store.settle();
    expect(store.request).toEqual({ kind: 'scale', scale: 3 });
  });
});
