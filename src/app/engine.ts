// The one WebGL2 upscaler of the page, made when first needed, on the viewer's canvas. Also
// rebuilds it when the browser takes the GPU context away and gives it back.

import type { Source } from '../core/source.ts';
import {
  ContextLost,
  EngineError,
  type EngineFailure,
  type EngineOptions,
  Superseded,
  Upscaler,
} from '../engine/upscaler.ts';

/** How long a lost context is waited for. */
const PATIENCE_MS = 15_000;

/** Whether this browser can run the upscaler, and its texture limit, without compiling anything. */
export function probeEngine(): { failure: EngineFailure | null; maxTexture: number } {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2');
  if (!gl) return { failure: 'no-webgl2', maxTexture: 0 };
  const ok =
    gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { failure: ok ? null : 'no-float-target', maxTexture };
}

export class EngineHost {
  readonly canvas: HTMLCanvasElement;
  private readonly options: EngineOptions;
  private up: Upscaler | null = null;
  private failure: EngineFailure | null = null;
  private lost = false;
  /** Which picture the upscaler holds (it holds one at a time). */
  private current: object | null = null;
  private waiting: (() => void)[] = [];
  /** Called when the context is back and a new upscaler exists: pictures must be set again. */
  onRestored: () => void = () => {};
  onLost: () => void = () => {};

  constructor(canvas: HTMLCanvasElement, options: EngineOptions = {}) {
    this.canvas = canvas;
    this.options = options;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.up = null;
      this.current = null;
      this.onLost();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      for (const go of this.waiting.splice(0)) go();
      this.onRestored();
    });
  }

  get isLost(): boolean {
    return this.lost || Boolean(this.up?.gl.isContextLost());
  }

  /**
   * Do something with the GPU, and once more from the start if the context went away meanwhile
   * and came back. The work calls hold() for its upscaler: after a loss it is another one.
   */
  async persist<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (!(e instanceof ContextLost) && !this.isLost) throw e;
      await this.whenBack();
      return work();
    }
  }

  /** Resolves once there is a context to work with, at once if there is. */
  private async whenBack(ms = PATIENCE_MS): Promise<void> {
    if (!this.isLost) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the context did not come back')), ms);
      this.waiting.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /** The upscaler; throws EngineError when this browser cannot have one. */
  get(): Upscaler {
    if (this.failure) throw new EngineError(this.failure, this.failure);
    if (this.lost) throw new Error('context lost');
    if (!this.up) {
      try {
        this.up = new Upscaler(this.canvas, undefined, this.options);
      } catch (e) {
        if (e instanceof EngineError) this.failure = e.code;
        throw e;
      }
    }
    return this.up;
  }

  /** The upscaler holding this picture; `key` tells pictures apart. Throws like get(). */
  hold(key: object, source: Source): Upscaler {
    const up = this.get();
    if (this.current !== key) {
      up.setImage(source);
      this.current = key;
    }
    return up;
  }

  /** Make the upscaler and do its first-use work now, as far as nobody needs it meanwhile. */
  async warmUp(): Promise<void> {
    try {
      await this.get().warmUp();
    } catch (e) {
      if (!(e instanceof Superseded)) throw e;
    }
  }

  /** The upscaler if it has been made, without making it. */
  peek(): Upscaler | null {
    return this.up;
  }
}
