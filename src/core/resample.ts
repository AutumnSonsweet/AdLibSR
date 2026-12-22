// Area-average resampling down to an exact size, fed a band of rows at a time: what turns a
// render at the next whole-number scale into a result of a fractional one.

interface Span {
  first: number;
  /** Weight of each source column from `first` on; they sum to 1. */
  weights: Float32Array;
}

/** Which source cells cover each destination cell, and how much of it, along one axis. */
function spans(src: number, dst: number): Span[] {
  const k = src / dst;
  const out: Span[] = [];
  for (let j = 0; j < dst; j++) {
    const a = j * k;
    const b = (j + 1) * k;
    const first = Math.floor(a);
    const last = Math.min(src - 1, Math.ceil(b) - 1);
    const weights = new Float32Array(last - first + 1);
    for (let i = first; i <= last; i++)
      weights[i - first] = (Math.min(b, i + 1) - Math.max(a, i)) / k;
    out.push({ first, weights });
  }
  return out;
}

export class AreaResampler {
  private readonly cols: Span[];
  private readonly k: number;
  private readonly srcW: number;
  private readonly dstW: number;
  private readonly dstH: number;
  private y = 0; // next source row
  private j = 0; // next destination row
  private acc: Float32Array[] = [];

  constructor(srcW: number, srcH: number, dstW: number, dstH: number) {
    if (dstW > srcW || dstH > srcH || dstW < 1 || dstH < 1) throw new Error('only scales down');
    this.cols = spans(srcW, dstW);
    this.k = srcH / dstH;
    this.srcW = srcW;
    this.dstW = dstW;
    this.dstH = dstH;
  }

  /** Feed `rows` source rows (RGBA); returns the destination rows they complete, as RGBA. */
  push(rgba: Uint8Array | Uint8ClampedArray, rows: number): { rows: number; rgba: Uint8Array } {
    const done: Float32Array[] = [];
    const line = new Float32Array(this.dstW * 3);
    for (let r = 0; r < rows; r++, this.y++) {
      // This source row, resampled across.
      const base = r * this.srcW * 4;
      for (let x = 0; x < this.dstW; x++) {
        const { first, weights } = this.cols[x];
        let R = 0;
        let G = 0;
        let B = 0;
        for (let i = 0; i < weights.length; i++) {
          const p = base + (first + i) * 4;
          R += rgba[p] * weights[i];
          G += rgba[p + 1] * weights[i];
          B += rgba[p + 2] * weights[i];
        }
        line[x * 3] = R;
        line[x * 3 + 1] = G;
        line[x * 3 + 2] = B;
      }
      // Add it to the one or two destination rows it falls in.
      const a = this.y;
      const b = this.y + 1;
      for (let j = this.j; j < this.dstH && j * this.k < b; j++) {
        const w = (Math.min(b, (j + 1) * this.k) - Math.max(a, j * this.k)) / this.k;
        if (w <= 0) continue;
        const slot = j - this.j;
        this.acc[slot] ??= new Float32Array(this.dstW * 3);
        const t = this.acc[slot];
        for (let i = 0; i < t.length; i++) t[i] += line[i] * w;
      }
      // Destination rows whose source rows have all arrived.
      while (this.j < this.dstH && (this.j + 1) * this.k <= b + 1e-9) {
        done.push(this.acc.shift() ?? new Float32Array(this.dstW * 3));
        this.j++;
      }
    }
    const out = new Uint8Array(done.length * this.dstW * 4);
    done.forEach((t, row) => {
      for (let x = 0; x < this.dstW; x++) {
        const o = (row * this.dstW + x) * 4;
        out[o] = Math.round(t[x * 3]);
        out[o + 1] = Math.round(t[x * 3 + 1]);
        out[o + 2] = Math.round(t[x * 3 + 2]);
        out[o + 3] = 255;
      }
    });
    return { rows: done.length, rgba: out };
  }
}
