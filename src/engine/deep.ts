// Zooming past the result's own pixels. What a window shows there is put together at the window's
// own resolution: the result, rendered around the window as finely as it goes and enlarged
// smoothly, with the levels of core/levels.ts on top. The cost is the window's, however deep.

import { type Level, levelsFor } from '../core/levels.ts';
import { type Depth, depthOf } from './depths.ts';
import {
  createProgram,
  createTarget,
  createTexture,
  disposeTarget,
  draw,
  finished,
  finishProgram,
  type Program,
  programDone,
  type Target,
  type Texture,
  type Uniform,
  useProgram,
} from './gl.ts';
import { buildLevelFS, DEEP_FS, LEVELS_PER_RUN, MAX_RUNS } from './glsl/deep.ts';
import type { DeepTemplate, Template } from './template.ts';

/** All but the finest run are drawn this much coarser: their edges are many pixels wide anyway. */
const COARSE = 4;

export interface DeepInput {
  /** Where the finished window goes. */
  target: Target;
  width: number;
  height: number;
  /** Input position of the window's corner, and pixels of the window per input pixel. */
  x: number;
  y: number;
  zoom: number;
  levels: readonly Level[];
  /** The rendered result around the window: its size, the input position of its corner, density. */
  result: { texture: Texture; w: number; h: number; x: number; y: number; density: number };
  /** The number of the guess. */
  seed: number;
  /** What the template passes need of the picture's analysis. */
  picture: Record<string, Uniform>;
}

export class DeepZoom {
  private readonly gl: WebGL2RenderingContext;
  private readonly plain: readonly Template[];
  private readonly own: readonly DeepTemplate[];
  private progs: { levels: Program[]; deep: Program } | null = null;
  private warm = false;
  onReady: () => void = () => {};
  /** What the levels of a guess are made of, by number. */
  private depths: Depth[] = [];
  private depthsSeed = Number.NaN;
  private runs: (Target | null)[] = Array.from({ length: MAX_RUNS }, () => null);

  /** `plain` are the templates of the result itself, `own` the ones that only grow down here. */
  constructor(
    gl: WebGL2RenderingContext,
    plain: readonly Template[],
    own: readonly DeepTemplate[],
  ) {
    this.gl = gl;
    this.plain = plain;
    this.own = own;
  }

  /**
   * Start compiling the shaders if that has not been done, and draw each once when they are there,
   * so that the driver's work on first use does not fall into somebody's zoom.
   */
  start(): void {
    if (this.progs) return;
    const { gl } = this;
    const progs = {
      levels: [...this.plain, ...this.own].map((t) =>
        createProgram(gl, buildLevelFS(t), `level:${t.name}`),
      ),
      deep: createProgram(gl, DEEP_FS, 'deep'),
    };
    this.progs = progs;
    const all = [...progs.levels, progs.deep];
    const going = () => this.progs === progs && !gl.isContextLost();
    const poll = async () => {
      if (going() && !all.every((p) => programDone(gl, p))) {
        setTimeout(poll, 30);
        return;
      }
      if (!going()) return;
      for (const p of all) finishProgram(gl, p);
      // (One at a time: the page cannot be painted while the driver is at it.)
      for (let id = 0; id <= progs.levels.length; id++) {
        this.rehearse(id);
        await finished(gl);
        if (!going()) return;
      }
      this.warm = true;
      this.onReady();
    };
    setTimeout(poll, 30);
  }

  /** Whether windows can be drawn yet. */
  get ready(): boolean {
    return this.warm;
  }

  /** Draw a window; `only` leaves out the levels of every program but one. */
  render(v: DeepInput, only?: number): void {
    const gl = this.gl;
    const levels = v.levels.slice(-LEVELS_PER_RUN * MAX_RUNS);
    const runs = Math.max(1, Math.ceil(levels.length / LEVELS_PER_RUN));
    const fades: number[] = [];
    const amps: number[] = [];
    const quietAmps: number[] = [];
    const tints: number[] = [];
    for (let r = 0; r < runs; r++) {
      // Run 0 holds the finest levels; within a run the channels go from coarse to fine.
      const end = levels.length - r * LEVELS_PER_RUN;
      const own = levels.slice(Math.max(0, end - LEVELS_PER_RUN), end);
      this.levelRun(r, own, v, only);
      for (let k = 0; k < LEVELS_PER_RUN; k++) {
        const depth = own[k] && this.depth(own[k].n, v.seed);
        fades.push(own[k]?.fade ?? 0);
        amps.push(depth?.amp[0] ?? 0);
        quietAmps.push(depth?.amp[1] ?? 0);
        tints.push(...(depth ? [...depth.tint, depth.sink] : [0, 0, 0, 0]));
      }
    }
    const all = MAX_RUNS * LEVELS_PER_RUN;
    for (const list of [fades, amps, quietAmps]) while (list.length < all) list.push(0);
    while (tints.length < all * 4) tints.push(0);

    const tx = (v.x - v.result.x) * v.result.density;
    const ty = (v.y - v.result.y) * v.result.density;
    const samplers: Record<string, Uniform> = {};
    for (let i = 0; i < MAX_RUNS; i++) {
      const { textures } = this.runs[Math.min(i, runs - 1)] as Target;
      samplers[`u_run${i}`] = textures[0].tex;
      samplers[`u_hue${i}`] = textures[1].tex;
    }
    useProgram(gl, this.program().deep, {
      ...v.picture,
      ...samplers,
      u_result: v.result.texture.tex,
      u_texel: [Math.floor(tx), Math.floor(ty)],
      u_at: [tx - Math.floor(tx), ty - Math.floor(ty), v.result.density / v.zoom, 1 / v.zoom],
      u_resultSize: [v.result.w, v.result.h],
      u_runs: runs,
      u_fade: fades,
      u_amp: amps,
      u_ampQuiet: quietAmps,
      u_tint: tints,
      u_corner: [v.x, v.y],
    });
    draw(gl, v.target, [0, 0, v.width, v.height]);
  }

  dispose(): void {
    for (const t of this.runs) disposeTarget(this.gl, t);
    this.runs = this.runs.map(() => null);
    if (this.progs)
      for (const p of [...this.progs.levels, this.progs.deep]) this.gl.deleteProgram(p.prog);
    this.progs = null;
    this.warm = false;
  }

  private depth(n: number, seed: number): Depth {
    if (this.depthsSeed !== seed) {
      this.depths = [];
      this.depthsSeed = seed;
    }
    this.depths[n] ??= depthOf(n, seed, this.plain, this.own);
    return this.depths[n];
  }

  private program() {
    if (!this.progs) throw new Error('deep zoom shaders not started');
    return this.progs;
  }

  /** One small window of nothing in particular, with the levels of one program. */
  private rehearse(only: number): void {
    const gl = this.gl;
    const grey = createTexture(gl, 4, 4, 'rgba8', 'linear', new Uint8Array(64).fill(128));
    const target = createTarget(gl, [createTexture(gl, 64, 64, 'rgba8', 'linear')]);
    const window = { x: 1, y: 1, zoom: 4000, width: 64, height: 64 };
    this.render(
      {
        ...window,
        target,
        seed: 1,
        levels: levelsFor({ ...window, scale: 4, magnification: 1000, coarseness: 1 }),
        result: { texture: grey, w: 4, h: 4, x: 0, y: 0, density: 1 },
        picture: {
          u_seed: 1,
          u_G: 1,
          u_lrSize: [4, 4],
          u_smooth: grey.tex,
          u_feat: grey.tex,
          u_grad: grey.tex,
          u_seedD: grey.tex,
        },
      },
      only,
    );
    disposeTarget(gl, target);
    gl.deleteTexture(grey.tex);
  }

  /** Draw up to four levels into run `r`'s target, one to a channel. */
  private levelRun(r: number, levels: readonly Level[], v: DeepInput, only?: number): void {
    const gl = this.gl;
    const coarse = r ? COARSE : 1;
    // One more than fits, so the smooth reading of a coarse run has a neighbour at the edge.
    const w = Math.ceil(v.width / coarse) + (r ? 1 : 0);
    const h = Math.ceil(v.height / coarse) + (r ? 1 : 0);
    let t = this.runs[r];
    if (!t || t.w < w || t.h < h) {
      const W = Math.max(Math.ceil(w / 64) * 64, t?.w ?? 0);
      const H = Math.max(Math.ceil(h / 64) * 64, t?.h ?? 0);
      disposeTarget(gl, t);
      t = createTarget(gl, [
        createTexture(gl, W, H, 'rgba16f', 'linear'),
        createTexture(gl, W, H, 'rgba8', 'linear'),
      ]);
      this.runs[r] = t;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.scissor(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!levels.length) return;
    const cell: number[] = [];
    const level: number[] = [];
    const depth: number[] = [];
    const grain: number[] = [];
    for (let k = 0; k < LEVELS_PER_RUN; k++) {
      const l = levels[k];
      cell.push(...(l?.cell ?? [0, 0]));
      level.push(...(l ? [...l.at, l.step * coarse, l.side] : [0, 0, 0, 0]));
      grain.push(l ? this.depth(l.n, v.seed).grain : 0);
      depth.push(l ? (l.n + 64) * 0x9e3779b1 : 0);
    }
    // Every region belongs to one template, so the programs fill in each other's gaps: adding.
    gl.enable(gl.BLEND);
    this.program().levels.forEach((prog, id) => {
      if (only !== undefined && id !== only) return;
      const all = Array.from(
        { length: LEVELS_PER_RUN },
        (_, k) => levels[k] && this.depth(levels[k].n, v.seed).shares[id],
      );
      const shares = all.flatMap((s) => (s ? [...s.any, ...s.quiet] : [0, 0, 0, 0]));
      const natural = all.flatMap((s) => (s ? s.natural : [0, 0]));
      if (![...shares, ...natural].some((s) => s > 0)) return;
      useProgram(gl, prog, {
        ...v.picture,
        u_cell: cell,
        u_level: level,
        u_depth: depth.map((d) => d >>> 0),
        u_share: shares,
        u_shareNatural: natural,
        u_grain: grain,
        u_bare: id < this.plain.length ? 0.25 : 0.7,
        u_corner: [v.x, v.y],
      });
      draw(gl, t as Target, [0, 0, w, h]);
    });
    gl.disable(gl.BLEND);
  }
}
