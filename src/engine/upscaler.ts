// The pipeline on the GPU (WebGL2):
//   analysis of the input (once per picture)  ->  seed table: regions and the template each draws
//   (once per scale and seed)  ->  per output tile: upscaled base, one small pass per template in
//   use, compose (redraw of unresolved lettering + additive detail), back-projection so the result
//   box-averages back to the input.
//
// Everything after the analysis is a function of position, so any part of the result can be
// rendered on its own, at any density: the viewer renders only what is on screen, as finely as the
// screen needs, and the result is the same pixels wherever the tiles fall.

import { levelsFor } from '../core/levels.ts';
import { pause } from '../core/pause.ts';
import type { Source } from '../core/source.ts';
import { busiest } from '../core/spots.ts';
import { PAD_INPUT_PIXELS, tileLayout } from '../core/tiles.ts';
import { DeepZoom } from './deep.ts';
import {
  copyTarget,
  createProgram,
  createTarget,
  createTexture,
  disposeTarget,
  draw,
  finished,
  finishProgram,
  genMips,
  type Program,
  programDone,
  type Rect,
  reached,
  type Target,
  type Texture,
  type TextureFormat,
  type Uniform,
  useProgram,
} from './gl.ts';
import {
  BLUR5_FS,
  buildBaseFS,
  buildSeedsFS,
  buildTemplateFS,
  CHECK_FS,
  COMPOSE_FS,
  CORRECT_FS,
  DRIFT_FS,
  HALVE_FS,
  HARD_FS,
  MADE_FS,
  MID_FS,
  MUSH_FS,
  PREFILTER_FS,
  PRESENT_FS,
  RANGE_BLUR_FS,
  RANGE_FS,
  RESID_FS,
  SOLVE_FS,
  TENSOR_FS,
} from './glsl/passes.ts';
import type { DeepTemplate, Template } from './template.ts';
import { DEEP_TEMPLATES, TEMPLATES } from './templates.ts';

/**
 * Gains of the smoothing rounds of the back-projection: 2 goes after the pixel-to-pixel part of
 * the residual that a plain round only halves.
 */
const SMOOTH_GAINS = [1, 2, 2] as const;
/** Gains of the rounds that work out what the enlargement reads (PREFILTER_FS), likewise. */
const PREFILTER_GAINS = [1, 2, 2] as const;
/** Modes of the correction pass (CORRECT_FS). */
const SMOOTH = 0;
const EXACT = 1;
const NONE = 2;
const SCATTER = 3;

/**
 * The last rounds of the back-projection make every block average to the input pixel exactly, at
 * the price of squares wherever a saturated colour leaves a block no other way. That holds for the
 * result and up to this many times its density; enlarged further the squares would show, and the
 * smooth rounds alone are within a level or two.
 */
const SETTLED_UP_TO = 2;

/** Side of the part of a picture searched for its liveliest spot, in input pixels... */
const PROBE = 640;
/** ...and how many rendered pixels that may take. */
const PROBE_PIXELS = 1.7e6;
/** Results with more pixels are timed tile by tile, so that the page never waits for all of it. */
const AT_ONCE = 8e6;
/** Window pixels put together in one step of startDeep(). */
const DEEP_STEP = 1.3e6;
/** Tiles the GPU is given before the first of them has to be done. */
const QUEUED = 2;
/** Inner tile size of a render spread over frames: a few milliseconds each. */
const STEP_TILE = 1024;

export type EngineFailure = 'no-webgl2' | 'no-float-target';

export interface EngineOptions {
  /** Side of the scratch textures a tile is made in, margin included. */
  scratchSide?: number;
  /** Pictures with more pixels are analysed at half their resolution, for a quarter of the memory. */
  analysisPixels?: number;
  /** Pretend that textures can be no larger than this. */
  maxTexture?: number;
}

/** A long render given up because another picture took its place. */
export class Superseded extends Error {}

/** The browser took the GPU context away: this upscaler is done for, and what it was making with it. */
export class ContextLost extends Error {
  constructor() {
    super('the graphics context was lost');
  }
}

export class EngineError extends Error {
  readonly code: EngineFailure;
  constructor(code: EngineFailure, message: string) {
    super(message);
    this.code = code;
  }
}

/** [x, y, w, h] in input pixels. */
export type View = readonly [number, number, number, number];

export interface RenderOptions {
  /** The chosen output scale, a whole number >= 1: pattern sizes and line widths follow it. */
  scale: number;
  /** Which guess. */
  seed: number;
  /** Rendered pixels per input pixel, a whole number >= 1; the output scale by default. */
  density?: number;
  /** The part of the input to render; all of it by default. */
  view?: View;
  /**
   * For a frame in motion: leave out the last rounds of the back-projection, which settle the
   * last level or two of brightness.
   */
  draft?: boolean;
  /** 0 is a plain upscale. */
  strength?: number;
  /** 1 region overlay, 2 detail only, 3 base only, 4-6 analysis, 7 how much the patterns show, 8 made. */
  debug?: number;
  /** Force one template everywhere (its index in `templates`), for looking at it alone. */
  only?: number;
}

export interface Consistency {
  /** Input pixels compared (mosaic pixels are not: those blocks are meant to change). */
  pixels: number;
  /** Mean difference in 8-bit levels, over pixels and channels. */
  meanDiff: number;
  /** Share of pixels whose block averages back to exactly the input. */
  exact: number;
  maxDiff: number;
}

export interface RenderResult {
  ms: number;
  width: number;
  height: number;
  tiles: number;
  view: View;
  density: number;
  /** Names of the templates that came up in this guess. */
  used: string[];
}

/** A place to keep a render: what the view shows and what the loupe shows. */
export type Slot = 'main' | 'loupe';

/** A window onto the result, deeper than its own pixels. */
export interface Window {
  /** Input position of the window's top left corner. */
  x: number;
  y: number;
  /** Window pixels per input pixel. */
  zoom: number;
  width: number;
  height: number;
  /** Size of the result's own pixels on screen, 1 at 100%. */
  magnification: number;
  /** Screen pixels per window pixel: more than 1 for a quick, coarser drawing. */
  coarseness: number;
}

interface Lr {
  w: number;
  h: number;
  src: Texture;
  /** The picture as given, shown when comparing: `src` itself unless a mosaic was filled. */
  original: Texture;
  /** 1 when the analysis below is at half the resolution. */
  half: 0 | 1;
  feat: Target;
  grad: Target;
  smooth: Target;
  range: Target;
  /**
   * MADE_FS's straight edges and two-tone ink at half the analysis size, summed by their mips:
   * what is built or printed.
   */
  made: Target;
  /** The mip level of the analysis that spans a seed's spacing. */
  madeLod: number;
  mush: Target;
  /**
   * What the enlargement reads in place of the picture, so that it averages back to it; in alpha,
   * where the picture is made of hard steps and is enlarged as it is.
   */
  coef: Target;
  seeds: Target | null;
  drift: Target;
  /** Template of every seed, by grid position. */
  seedIds: Uint8Array;
  seedsKey: string;
  used: number[];
  mosaic: { block: number; ox: number; oy: number } | null;
  gray: boolean;
  flat: number;
}

interface Tile {
  /** Side of the targets with a texel per input pixel. */
  blocks: number;
  base: Target;
  detail: Target;
  a: Target;
  b: Target;
  resid: Target;
  /** What the smoothing rounds leave, and their sum; two of them to go back and forth. */
  solve: readonly [Target, Target];
  residExact: Target;
  out: Target;
  check: Target;
}

interface SlotState {
  target: Target;
  key: string;
  /** What the target holds. */
  options: Resolved | null;
  /** The last window put together from it. */
  deep: Target | null;
  deepKey: string;
  /** Where the next window is put together while the last one shows. */
  spare: Target | null;
}

/** A render done a tile at a time; step() returns true when the slot has been replaced by it. */
export interface RenderJob {
  step(): boolean;
  cancel(): void;
}

/** Where finished tiles go: a target, the position of each tile in it, and what to do next. */
interface Sink {
  target: Target;
  at(ox: number, oy: number): readonly [number, number];
  after?(ox: number, oy: number, tw: number, th: number, at: readonly [number, number]): void;
}

/** Spacing of the seeds in input pixels: about a dozen regions across the short side, within bounds. */
const seedSpacing = (w: number, h: number): number =>
  Math.max(7, Math.min(40, Math.min(w, h) / 11));

/** What the shaders hash with, for the n-th guess. */
const seedNumber = (seed: number): number => (Math.imul(seed | 0, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;

/** What a window put together from a slot depends on. */
const deepKey = (s: SlotState, w: Window): string => `${s.key}|${JSON.stringify(w)}`;

type Resolved = Required<Omit<RenderOptions, 'view'>> & { view: View };

export class Upscaler {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly gl: WebGL2RenderingContext;
  readonly templates: readonly Template[];
  /** Largest texture side, and so the largest tile. */
  readonly maxSize: number;
  /** Side of the scratch textures. */
  private readonly room: number;
  private readonly analysisPixels: number;
  readonly renderer: string;
  private readonly float32: boolean;
  private readonly prog: Record<string, Program>;
  private readonly tplProg: Program[];
  private readonly deep: DeepZoom;
  private readonly t0 = performance.now();
  private compileMs: number | null = null;
  private lr: Lr | null = null;
  private tile: Tile | null = null;
  private readonly slots = new Map<Slot, SlotState>();
  /** Counts the pictures taken, to tell the renders of one from those of the next. */
  private picture = 0;
  /** The context went away. It may come back, but not with anything made here. */
  private gone = false;

  constructor(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    templates: readonly Template[] = TEMPLATES,
    options: EngineOptions = {},
    deepTemplates: readonly DeepTemplate[] = DEEP_TEMPLATES,
  ) {
    this.canvas = canvas;
    this.templates = templates;
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new EngineError('no-webgl2', 'WebGL2 is not available');
    this.float32 = Boolean(gl.getExtension('EXT_color_buffer_float'));
    if (!this.float32 && !gl.getExtension('EXT_color_buffer_half_float'))
      throw new EngineError('no-float-target', 'no floating-point render targets');
    this.gl = gl;
    const lost = () => {
      this.gone = true;
    };
    canvas.addEventListener('webglcontextlost', lost, { once: true });
    gl.enable(gl.SCISSOR_TEST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.clearColor(0, 0, 0, 0);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    this.maxSize = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number,
      options.maxTexture ?? Number.POSITIVE_INFINITY,
    );
    this.room = Math.min(options.scratchSide ?? 2048, this.maxSize);
    this.analysisPixels = options.analysisPixels ?? 2048 * 2048;
    // Every program starts compiling now, in parallel where the browser can; each is waited for
    // only when first used.
    const p = (fs: string, label: string) => createProgram(gl, fs, label);
    this.prog = {
      halve: p(HALVE_FS, 'halve'),
      tensor: p(TENSOR_FS, 'tensor'),
      blur5: p(BLUR5_FS, 'blur5'),
      range: p(RANGE_FS, 'range'),
      rangeBlur: p(RANGE_BLUR_FS, 'rangeBlur'),
      mid: p(MID_FS, 'mid'),
      mush: p(MUSH_FS, 'mush'),
      hard: p(HARD_FS, 'hard'),
      made: p(MADE_FS, 'made'),
      prefilter: p(PREFILTER_FS, 'prefilter'),
      seeds: p(buildSeedsFS(templates), 'seeds'),
      base: p(buildBaseFS(templates), 'base'),
      compose: p(COMPOSE_FS, 'compose'),
      drift: p(DRIFT_FS, 'drift'),
      resid: p(RESID_FS, 'resid'),
      solve: p(SOLVE_FS, 'solve'),
      correct: p(CORRECT_FS, 'correct'),
      check: p(CHECK_FS, 'check'),
      present: p(PRESENT_FS, 'present'),
    };
    this.tplProg = templates.map((t, i) => p(buildTemplateFS(t, i), `template:${t.name}`));
    this.deep = new DeepZoom(gl, templates, deepTemplates);
  }

  /** Resolves with the compile time once every shader is there (rendering earlier just waits). */
  async ready(): Promise<number> {
    const all = [...Object.values(this.prog), ...this.tplProg];
    while (!all.every((p) => programDone(this.gl, p))) await new Promise((r) => setTimeout(r, 8));
    for (const p of all) finishProgram(this.gl, p);
    this.compileMs ??= performance.now() - this.t0;
    return this.compileMs;
  }

  /**
   * Draw every program once on a small made-up picture, so that the driver's work on first use
   * (ANGLE builds shader variants at the first draw, up to a third of a second for one) is done
   * before anybody waits for it. The page goes on between the steps. Leaves no picture set, and
   * gives way to one that is: what is left then happens on first use.
   */
  async warmUp(): Promise<void> {
    await this.ready();
    if (this.lr) return;
    const w = 64;
    const h = 48;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const x = i % w;
      const y = Math.floor(i / w);
      const v = (x * 4 + ((x >> 3) + (y >> 3)) * 37) & 255;
      data.set([v, (y * 5) & 255, 255 - v, 0], i * 4);
    }
    this.setImage({
      width: w,
      height: h,
      data,
      original: null,
      gray: false,
      flat: 0,
      mosaic: null,
      boxes: [],
    });
    const lr = this.requireLr();
    const draw = (o: RenderOptions) => () => {
      this.renderTiles(this.resolve(o), this.scratchSink());
    };
    const steps = [
      () => {},
      () => void this.guess(this.resolve({ scale: 2, seed: 1 })),
      ...this.templates.map((_, only) => draw({ scale: 2, seed: 1, only })),
      draw({ scale: 4, seed: 1 }),
      () => {
        const r = this.render('loupe', { scale: 2, seed: 1, density: 3 });
        this.clear([0, 0, 0]);
        this.present('loupe', [0, 0, r.width, r.height], [0, 0, 16, 12], [0, 0, 12, 12]);
        this.present('original', [0, 0, w, h], [0, 0, 128, 96]);
      },
    ];
    for (const step of steps) {
      step();
      await this.idle();
      await pause();
      if (this.lr !== lr) return;
    }
    await this.check({ scale: 2, seed: 1 });
    if (this.lr !== lr) return;
    this.disposeLr();
    this.lr = null;
    for (const s of this.slots.values()) s.key = '';
  }

  /** Finest density a tile can be rendered at: one input pixel with its margin must fit. */
  get maxDensity(): number {
    return Math.floor(this.room / (1 + 2 * PAD_INPUT_PIXELS));
  }

  /**
   * Take a new picture, as prepared on the CPU (mosaic filled, alpha marking it). Runs the
   * analysis that depends on neither scale nor seed.
   */
  setImage(source: Source): void {
    const gl = this.gl;
    const { width: w, height: h } = source;
    if (w > this.maxSize || h > this.maxSize)
      throw new Error(`input ${w}x${h} exceeds the texture limit ${this.maxSize}`);
    this.disposeLr();
    this.picture++;
    for (const s of this.slots.values()) s.key = '';
    const half = w * h > this.analysisPixels ? 1 : 0;
    const aw = half ? Math.ceil(w / 2) : w;
    const ah = half ? Math.ceil(h / 2) : h;
    const tex = (filter: 'nearest' | 'linear' | 'mip') =>
      createTexture(gl, aw, ah, 'rgba16f', filter);
    const target = (...t: Texture[]) => createTarget(gl, t);
    const src = createTexture(gl, w, h, 'rgba8', 'linear', source.data);
    const lr: Lr = {
      w,
      h,
      src,
      original: source.original ? createTexture(gl, w, h, 'rgba8', 'linear', source.original) : src,
      half,
      feat: target(tex('mip')),
      grad: target(tex('mip')),
      smooth: target(tex('mip')),
      range: target(tex('mip'), tex('mip')),
      made: target(
        ...[0, 1].map(() =>
          createTexture(gl, Math.ceil(aw / 2), Math.ceil(ah / 2), 'rgba16f', 'mip'),
        ),
      ),
      madeLod: Math.log2(seedSpacing(w, h)) - half,
      mush: target(tex('linear')),
      coef: target(createTexture(gl, w, h, 'rgba16f', 'linear')),
      seeds: null,
      drift: createTarget(gl, [
        createTexture(gl, Math.ceil(aw / 2), Math.ceil(ah / 2), 'rgba16f', 'linear'),
      ]),
      seedIds: new Uint8Array(0),
      seedsKey: '',
      used: [],
      mosaic: source.mosaic,
      gray: source.gray,
      flat: source.flat,
    };
    this.lr = lr;
    const run = (prog: Program, values: Record<string, Uniform>, into: Target) => {
      useProgram(gl, prog, values);
      draw(gl, into);
      return into;
    };
    const pr = this.prog;
    // Steps on the way are thrown away as soon as they have been used.
    const small = half
      ? run(pr.halve, { u_src: src.tex }, target(createTexture(gl, aw, ah, 'rgba8', 'linear')))
      : null;
    const from = small ? small.textures[0].tex : src.tex;
    const tensor = run(pr.tensor, { u_src: from }, target(tex('nearest'), tex('nearest')));
    run(pr.blur5, { u_tex: tensor.textures[0].tex }, lr.feat);
    run(pr.blur5, { u_tex: tensor.textures[1].tex }, lr.grad);
    run(pr.blur5, { u_tex: from }, lr.smooth);
    const range = run(pr.range, { u_src: from }, target(tex('nearest'), tex('nearest')));
    run(pr.rangeBlur, { u_a: range.textures[0].tex, u_b: range.textures[1].tex }, lr.range);
    disposeTarget(gl, range);
    for (const t of [
      lr.feat.textures[0],
      lr.grad.textures[0],
      lr.smooth.textures[0],
      ...lr.range.textures,
    ])
      genMips(gl, t);
    run(
      pr.made,
      { u_tensor: tensor.textures[0].tex, u_feat: lr.feat.textures[0].tex, u_src: from },
      lr.made,
    );
    for (const t of lr.made.textures) genMips(gl, t);
    disposeTarget(gl, tensor);
    // (After the mips: a mipmapped texture reads as black until it has them.)
    this.prefilter(lr);
    const mid = run(
      pr.mid,
      {
        u_pic: from,
        u_lo: lr.range.textures[0].tex,
        u_hi: lr.range.textures[1].tex,
        u_src: src.tex,
        u_coef: lr.coef.textures[0].tex,
        u_feat: lr.feat.textures[0].tex,
        u_made: lr.made.textures[0].tex,
        u_ink: lr.made.textures[1].tex,
        u_madeLod: lr.madeLod,
        u_lrSize: [w, h],
      },
      target(tex('nearest')),
    );
    const mush = run(pr.mush, { u_mid: mid.textures[0].tex }, target(tex('nearest')));
    run(pr.blur5, { u_tex: mush.textures[0].tex }, lr.mush);
    for (const t of [mid, mush, small]) disposeTarget(gl, t);
  }

  /** Work out what the enlargement reads (lr.coef), in a few rounds. */
  private prefilter(lr: Lr): void {
    const gl = this.gl;
    let spare = createTarget(gl, [createTexture(gl, lr.w, lr.h, 'rgba16f', 'linear')]);
    useProgram(gl, this.prog.hard, { u_src: lr.src.tex });
    draw(gl, lr.coef);
    for (const gain of PREFILTER_GAINS) {
      useProgram(gl, this.prog.prefilter, {
        u_src: lr.src.tex,
        u_feat: lr.feat.textures[0].tex,
        u_coef: lr.coef.textures[0].tex,
        u_made: lr.made.textures[0].tex,
        u_ink: lr.made.textures[1].tex,
        u_madeLod: lr.madeLod,
        u_lrSize: [lr.w, lr.h],
        u_gain: gain,
      });
      draw(gl, spare);
      [lr.coef, spare] = [spare, lr.coef];
    }
    disposeTarget(gl, spare);
  }

  /**
   * Whether a render at one pixel per input pixel is the input itself: averaged back, every
   * result is, except where a mosaic was filled.
   */
  get faithful(): boolean {
    return !this.requireLr().mosaic;
  }

  /**
   * Render the whole result at the output scale and time it (the GPU is waited for). The pixels
   * are not kept: the viewer renders what it shows itself, and export renders again.
   */
  measure(options: RenderOptions): RenderResult {
    const o = this.resolve(options);
    const t0 = performance.now();
    const r = this.renderTiles(o, this.scratchSink());
    this.sync();
    this.requireContext();
    return { ...r, ms: performance.now() - t0 };
  }

  /**
   * The same without holding up the page: a large result is made a tile at a time. Throws
   * Superseded if another picture is set meanwhile and ContextLost if the GPU goes away, as do
   * check() and readBands().
   */
  async measureInSteps(options: RenderOptions): Promise<RenderResult> {
    const o = this.resolve(options);
    if (o.view[2] * o.view[3] * o.density ** 2 <= AT_ONCE) return this.measure(options);
    const t0 = performance.now();
    const r = await this.renderInSteps(o, this.scratchSink(), STEP_TILE);
    return { ...r, ms: performance.now() - t0 };
  }

  /** How closely the result box-averages back to the input (renders it again to compare). */
  async check(options: RenderOptions): Promise<Consistency> {
    const o = this.resolve(options);
    const acc = { pixels: 0, sum: 0, exact: 0, max: 0 };
    const sink = this.scratchSink((ox, oy, tw, th, at) =>
      this.checkTile(o, ox, oy, tw, th, at, this.requireTile().out, acc),
    );
    await this.renderInSteps(o, sink, STEP_TILE);
    return {
      pixels: acc.pixels,
      meanDiff: acc.pixels ? acc.sum / acc.pixels : 0,
      exact: acc.pixels ? acc.exact / acc.pixels : 1,
      maxDiff: acc.max,
    };
  }

  /**
   * The input position around which, over about `size` input pixels, the patterns show most; null
   * if they hardly show anywhere. Of a large picture only the middle is looked at.
   */
  async liveliest(
    options: Pick<RenderOptions, 'scale' | 'seed'>,
    size: number,
  ): Promise<[number, number] | null> {
    const lr = this.requireLr();
    const [w, h] = [Math.min(lr.w, PROBE), Math.min(lr.h, PROBE)];
    const [x, y] = [Math.floor((lr.w - w) / 2), Math.floor((lr.h - h) / 2)];
    // (Patterns are finer than the input's pixels: at that density there would be none to see.)
    const density = Math.min(4, Math.max(2, Math.floor(Math.sqrt(PROBE_PIXELS / (w * h)))));
    const W = w * density;
    const map = new Uint8Array(W * h * density);
    await this.readBands(
      { ...options, density, view: [x, y, w, h], debug: 7 },
      (top, rows, rgba) => {
        for (let i = 0; i < rows * W; i++) map[top * W + i] = rgba[i * 4];
      },
    );
    const at = busiest(map, W, h * density, size * density);
    return at && [x + at[0] / density, y + at[1] / density];
  }

  /**
   * Render the result in bands of rows and hand each band over as RGBA bytes, top to bottom; for
   * saving results larger than any canvas. `onBand` may keep the array, and may be async; the
   * next band waits for it.
   */
  async readBands(
    options: RenderOptions,
    onBand: (y: number, height: number, rgba: Uint8Array<ArrayBuffer>) => void | Promise<void>,
    tile = 512,
  ): Promise<{ width: number; height: number }> {
    const o = this.resolve(options);
    const { lr } = this;
    const S = o.density;
    const W = o.view[2] * S;
    const H = o.view[3] * S;
    const tileIn = Math.max(1, Math.floor(tile / S)) * S;
    // One band of tiles at a time, so that only one band of rows is ever held.
    const px = new Uint8Array(tileIn * tileIn * 4);
    for (let by = 0; by < H; by += tileIn) {
      // (Another may have been set while the last band was handed over.)
      if (this.lr !== lr) throw new Superseded('another picture took its place');
      const bh = Math.min(tileIn, H - by);
      const band = new Uint8Array(W * bh * 4);
      const rows = Math.round(bh / S);
      const view: View = [o.view[0], o.view[1] + by / S, o.view[2], rows];
      const sink = this.scratchSink((ox, _oy, tw, th) => {
        const gl = this.gl;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.requireTile().out.fbo);
        // Every pixel made is opaque: where the last one stays clear, nothing was read.
        const last = tw * th * 4 - 1;
        px[last] = 0;
        gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, px);
        if (px[last] !== 255) throw new ContextLost();
        for (let y = 0; y < th; y++)
          band.set(px.subarray(y * tw * 4, (y + 1) * tw * 4), (y * W + ox) * 4);
      });
      await this.renderInSteps({ ...o, view }, sink, tile);
      await onBand(by, bh, band);
    }
    return { width: W, height: H };
  }

  /** Render (part of) the result into a slot, to be shown with present(). Cached per options. */
  render(slot: Slot, options: RenderOptions): RenderResult & { cached: boolean } {
    const o = this.resolve(options);
    const cached = this.slots.get(slot)?.key === this.keyOf(o);
    const t0 = performance.now();
    let r: Omit<RenderResult, 'ms'> = {
      width: o.view[2] * o.density,
      height: o.view[3] * o.density,
      tiles: 0,
      view: o.view,
      density: o.density,
      used: this.usedNames(),
    };
    if (!cached) {
      const s = this.slotFor(slot);
      s.key = '';
      s.target = this.targetFor(s.target, r.width, r.height);
      const target = s.target;
      r = this.renderTiles(o, { target, at: (ox, oy) => [ox, oy] });
      this.fill(s, o);
    }
    return { ...r, ms: performance.now() - t0, cached };
  }

  /**
   * The same, a tile per step(), into a texture of its own that takes the slot's place once
   * complete: the slot goes on showing what it has, and no step holds up a frame.
   */
  startRender(slot: Slot, options: RenderOptions): RenderJob {
    const o = this.resolve(options);
    const lr = this.lr;
    const target = this.targetFor(null, o.view[2] * o.density, o.view[3] * o.density);
    const work = this.tileSteps(o, { target, at: (ox, oy) => [ox, oy] }, STEP_TILE);
    let open = true;
    const cancel = () => {
      if (open) disposeTarget(this.gl, target);
      open = false;
    };
    return {
      cancel,
      step: () => {
        if (!open) return true;
        if (this.lr !== lr) {
          cancel();
          return true;
        }
        if (!work.next().done) return false;
        open = false;
        const s = this.slotFor(slot);
        disposeTarget(this.gl, s.target);
        s.target = target;
        this.fill(s, o);
        return true;
      },
    };
  }

  /** What a slot holds now, if anything. */
  held(slot: Slot): Resolved | null {
    const s = this.slots.get(slot);
    return s?.key ? s.options : null;
  }

  /**
   * Get the shaders for windows deeper than the result's pixels ready. Not needed before someone
   * zooms in, and compiling them slows down everything else: best done last.
   */
  prepareDeep(): void {
    this.deep.start();
  }

  /** Whether such windows can be drawn yet; being asked gets them ready. */
  get deepReady(): boolean {
    this.prepareDeep();
    return this.deep.ready;
  }

  /** Called once they can. */
  set onDeepReady(fn: () => void) {
    this.deep.onReady = fn;
  }

  /**
   * Put a window together from what the slot holds and the levels below it, to be shown with
   * presentDeep(). Cached per window.
   */
  renderDeep(slot: Slot, w: Window): void {
    const s = this.slots.get(slot);
    if (!s || this.hasDeep(slot, w)) return;
    s.deepKey = '';
    s.deep = this.targetFor(s.deep, w.width * w.coarseness, w.height * w.coarseness);
    this.drawDeep(s, w, s.deep);
    s.deepKey = deepKey(s, w);
  }

  /**
   * Part of the result enlarged to `zoom` pixels per input pixel, with what grows there, as RGBA
   * bytes. Only once deepReady.
   */
  readDeep(
    options: Pick<RenderOptions, 'scale' | 'seed'>,
    [x, y, w, h]: View,
    zoom: number,
  ): { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> } {
    const gl = this.gl;
    const size = { width: Math.round(w * zoom), height: Math.round(h * zoom) };
    const lr = this.requireLr();
    const left = Math.max(0, Math.floor(x) - 2);
    const top = Math.max(0, Math.floor(y) - 2);
    const right = Math.min(lr.w, Math.ceil(x + w) + 2);
    const bottom = Math.min(lr.h, Math.ceil(y + h) + 2);
    const view: View = [left, top, right - left, bottom - top];
    this.render('loupe', { ...options, view, density: Math.min(64, Math.ceil(zoom)) });
    const magnification = zoom / options.scale;
    this.renderDeep('loupe', { x, y, zoom, magnification, coarseness: 1, ...size });
    const px = new Uint8Array(size.width * size.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.slots.get('loupe')?.deep?.fbo ?? null);
    gl.readPixels(0, 0, size.width, size.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    if (px[px.length - 1] !== 255) throw new ContextLost();
    return { ...size, rgba: new Uint8ClampedArray(px.buffer) };
  }

  /** Whether this window is the one the slot last put together. */
  hasDeep(slot: Slot, w: Window): boolean {
    const s = this.slots.get(slot);
    return s?.deepKey === (s && deepKey(s, w));
  }

  /** The same a strip per step(), for windows that take longer than a frame. */
  startDeep(slot: Slot, w: Window): RenderJob {
    const gl = this.gl;
    const s = this.slotFor(slot);
    const key = deepKey(s, w);
    // (A multiple of 4: the coarse levels are drawn on a grid of 4.)
    const rows = Math.max(4, Math.floor(DEEP_STEP / w.width / 4) * 4);
    let strip: Target | null = null;
    let y = 0;
    let open = true;
    const cancel = () => {
      disposeTarget(gl, strip);
      strip = null;
      open = false;
    };
    return {
      cancel,
      step: () => {
        // Given up too when the slot has been rendered again meanwhile.
        if (!open || deepKey(s, w) !== key) {
          cancel();
          return true;
        }
        if (!strip) {
          s.spare = this.targetFor(s.spare, w.width, w.height);
          strip = createTarget(gl, [createTexture(gl, w.width, rows, 'rgba8', 'nearest')]);
          return false;
        }
        const height = Math.min(rows, w.height - y);
        this.drawDeep(s, { ...w, y: w.y + y / w.zoom, height }, strip);
        copyTarget(gl, strip, s.spare as Target, y, w.width, height);
        y += height;
        if (y < w.height) return false;
        [s.deep, s.spare] = [s.spare, s.deep];
        s.deepKey = key;
        cancel();
        return true;
      },
    };
  }

  private drawDeep(s: SlotState, w: Window, target: Target): void {
    const o = s.key ? s.options : null;
    if (!o) throw new Error('nothing rendered to go deeper into');
    const { common, texLr, texSeeds } = this.guess(o);
    this.deep.render({
      target,
      ...w,
      levels: levelsFor({ ...w, scale: o.scale }),
      result: {
        texture: s.target.textures[0],
        w: o.view[2] * o.density,
        h: o.view[3] * o.density,
        x: o.view[0],
        y: o.view[1],
        density: o.density,
      },
      seed: o.seed,
      picture: { ...common, ...texLr, ...texSeeds },
    });
  }

  /** Fill the canvas with one colour (0..1 RGB). */
  clear(rgb: readonly [number, number, number]): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.scissor(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(rgb[0], rgb[1], rgb[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.clearColor(0, 0, 0, 0);
  }

  /**
   * Draw a slot (or the original input, with its pixels as squares) onto the canvas: `src` in the
   * slot's pixels (input pixels for the original), `dst` in canvas pixels, both top-left based.
   * `disc` keeps only what falls in the disc inscribed in that rectangle of the canvas. 'input' is
   * the original too, but as a render at its own resolution: smooth when enlarged.
   */
  present(what: Slot | 'original' | 'input', src: Rect, dst: Rect, disc?: Rect): void {
    if (what === 'input') {
      this.blit(this.requireLr().src, src, dst, 0, disc);
      return;
    }
    const s = what === 'original' ? null : this.slots.get(what);
    if (s === null)
      // The original shows its pixels as squares when enlarged; anything shrinks smoothly.
      this.blit(this.requireLr().original, src, dst, dst[2] >= src[2] ? 1 : 0, disc);
    else if (s?.key) this.blit(s.target.textures[0], src, dst, 0, disc);
  }

  /** Draw the window a slot last put together with renderDeep(). */
  presentDeep(slot: Slot, width: number, height: number, dst: Rect, disc?: Rect): void {
    const s = this.slots.get(slot);
    if (s?.deep && s.deepKey) this.blit(s.deep.textures[0], [0, 0, width, height], dst, 0, disc);
  }

  /** Fill the disc inscribed in `dst` with one colour (0..1 RGB). */
  fillDisc(rgb: readonly [number, number, number], dst: Rect): void {
    this.blit(this.requireLr().original, [...rgb, 0], dst, 2, dst);
  }

  private blit(tex: Texture, src: Rect, dst: Rect, mode: 0 | 1 | 2, disc?: Rect): void {
    const gl = this.gl;
    const H = gl.drawingBufferHeight;
    const x0 = Math.max(0, Math.floor(dst[0]));
    const y0 = Math.max(0, Math.floor(dst[1]));
    const x1 = Math.min(gl.drawingBufferWidth, Math.ceil(dst[0] + dst[2]));
    const y1 = Math.min(H, Math.ceil(dst[1] + dst[3]));
    if (x1 <= x0 || y1 <= y0) return;
    useProgram(gl, this.prog.present, {
      u_tex: tex.tex,
      u_src: src,
      u_dst: dst,
      u_canvasH: H,
      u_mode: mode,
      u_disc: disc
        ? [disc[0] + disc[2] / 2, disc[1] + disc[3] / 2, Math.min(disc[2], disc[3]) / 2]
        : [0, 0, 0],
    });
    draw(gl, null, [x0, H - y1, x1 - x0, y1 - y0]);
  }

  /** Names of the templates that came up in the last seed table. */
  usedNames(): string[] {
    return this.lr ? this.lr.used.map((i) => this.templates[i].name) : [];
  }

  /**
   * Resolves when the GPU has finished what it was given; the page goes on meanwhile. Throws if
   * it ran out of memory.
   */
  async idle(): Promise<void> {
    await finished(this.gl);
    this.checkMemory();
  }

  private requireContext(): void {
    if (this.gone || this.gl.isContextLost()) throw new ContextLost();
  }

  private checkMemory(): void {
    this.requireContext();
    if (this.gl.getError() === this.gl.OUT_OF_MEMORY) throw new Error('out of graphics memory');
  }

  /** Wait for the GPU to finish what it was given. */
  sync(): void {
    const gl = this.gl;
    const t = this.requireTile();
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.out.fbo);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose(): void {
    this.disposeLr();
    this.disposeTile();
    for (const s of this.slots.values()) {
      disposeTarget(this.gl, s.target);
      disposeTarget(this.gl, s.deep);
      disposeTarget(this.gl, s.spare);
    }
    this.slots.clear();
    this.deep.dispose();
    for (const p of [...Object.values(this.prog), ...this.tplProg]) this.gl.deleteProgram(p.prog);
  }

  // --- internals ----------------------------------------------------------------

  private resolve(o: RenderOptions): Resolved {
    const lr = this.requireLr();
    const scale = Math.round(o.scale);
    const density = Math.round(o.density ?? scale);
    if (!(scale >= 1) || !(density >= 1)) throw new Error('scale and density must be >= 1');
    const view = o.view ? this.clampView(o.view) : ([0, 0, lr.w, lr.h] as const);
    if (density > this.maxDensity) throw new Error(`density ${density} exceeds this GPU`);
    return {
      scale,
      seed: Math.round(o.seed),
      density,
      view,
      draft: o.draft ?? false,
      strength: o.strength ?? 1,
      debug: o.debug ?? 0,
      only: o.only ?? -1,
    };
  }

  private clampView([x, y, w, h]: View): View {
    const lr = this.requireLr();
    const x0 = Math.max(0, Math.min(lr.w - 1, Math.floor(x)));
    const y0 = Math.max(0, Math.min(lr.h - 1, Math.floor(y)));
    return [
      x0,
      y0,
      Math.max(1, Math.min(lr.w - x0, Math.ceil(w))),
      Math.max(1, Math.min(lr.h - y0, Math.ceil(h))),
    ];
  }

  private requireLr(): Lr {
    if (!this.lr) throw new Error('no picture: call setImage first');
    return this.lr;
  }

  private requireTile(): Tile {
    if (!this.tile) throw new Error('nothing rendered yet');
    return this.tile;
  }

  /** A sink that leaves each tile in the scratch output target. */
  private scratchSink(after?: Sink['after']): Sink {
    const self = this;
    return {
      get target() {
        return self.requireTile().out;
      },
      at: () => [0, 0],
      after,
    };
  }

  private renderTiles(o: Resolved, sink: Sink, tileSize = this.room): Omit<RenderResult, 'ms'> {
    const work = this.tileSteps(o, sink, tileSize);
    for (;;) {
      const r = work.next();
      if (r.done) return r.value;
    }
  }

  /** The same with a pause for the page after every tile, and the GPU never far behind. */
  private async renderInSteps(
    o: Resolved,
    sink: Sink,
    tileSize: number,
  ): Promise<Omit<RenderResult, 'ms'>> {
    const gl = this.gl;
    const lr = this.requireLr();
    const work = this.tileSteps(o, sink, tileSize);
    const queued: (WebGLSync | null)[] = [];
    for (;;) {
      const r = work.next();
      queued.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
      gl.flush();
      while (queued.length > (r.done ? 0 : QUEUED)) await reached(gl, queued.shift() ?? null);
      if (r.done) {
        this.checkMemory();
        return r.value;
      }
      await pause();
      this.requireContext();
      if (this.lr !== lr) throw new Superseded('another picture took its place');
    }
  }

  /** The render itself, pausing after every tile. Other renders may run in the pauses. */
  private *tileSteps(
    o: Resolved,
    sink: Sink,
    tileSize: number,
  ): Generator<void, Omit<RenderResult, 'ms'>> {
    const gl = this.gl;
    const lr = this.requireLr();
    const { density: S, view } = o;
    const [vx, vy, vw, vh] = view;
    const W = vw * S;
    const H = vh * S;

    const { tileIn, pad, tiles } = tileLayout(W, H, S, tileSize, this.room);
    const bits = Number.isInteger(Math.log2(S)) ? Math.log2(S) : 0;
    const pr = this.prog;
    for (const [n, { ox, oy, tw, th }] of tiles.entries()) {
      if (n) yield;
      // Asked for again after every pause: another render may have been here.
      const { common, texLr, texSeeds, G } = this.guess(o);
      const tile = this.ensureTile(tileIn + 2 * pad, S);
      const { base, detail, a, b, resid, residExact } = tile;
      const texTile = {
        u_base: base.textures[0].tex,
        u_assign: base.textures[1].tex,
        u_detail: detail.textures[0].tex,
      };
      const org = [ox - pad + vx * S, oy - pad + vy * S]; // tile corner in the whole result
      const rect: Rect = [0, 0, tw + 2 * pad, th + 2 * pad];
      const rectLr: Rect = [0, 0, rect[2] / S, rect[3] / S];
      const tileU = { ...common, u_tileOrg: org };

      useProgram(gl, pr.base, { ...tileU, ...texLr, ...texSeeds });
      draw(gl, base, rect);

      gl.bindFramebuffer(gl.FRAMEBUFFER, detail.fbo);
      gl.scissor(...rect);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      for (const [id, part] of this.templateRects(lr, G, S, org, rect)) {
        for (const slot of [0, 1]) {
          useProgram(gl, this.tplProg[id], {
            ...tileU,
            ...texTile,
            ...texSeeds,
            u_feat: texLr.u_feat,
            u_drift: lr.drift.textures[0].tex,
            u_slot: slot,
          });
          draw(gl, detail, part);
        }
      }
      gl.disable(gl.BLEND);

      useProgram(gl, pr.compose, {
        ...tileU,
        ...texLr,
        ...texTile,
        u_seedD: texSeeds.u_seedD,
        u_drift: lr.drift.textures[0].tex,
        u_strength: o.strength,
        u_flat: lr.flat,
        u_debug: o.debug,
      });
      draw(gl, a, rect);

      const at = sink.at(ox, oy);
      const blk = [org[0] / S, org[1] / S];
      const residual = (from: Target, into: Target, exact: 0 | 1) => {
        useProgram(gl, pr.resid, {
          u_hr: from.textures[0].tex,
          u_src: lr.src.tex,
          u_tileLr: blk,
          u_S: S,
          u_exact: exact,
        });
        draw(gl, into, rectLr);
      };
      const correct = (from: Target, resid: Texture, mode: number, last = false) => {
        useProgram(gl, pr.correct, {
          u_hr: from.textures[0].tex,
          u_resid: resid.tex,
          u_S: S,
          u_bits: bits,
          u_mode: mode,
          u_tileOrg: last ? [at[0] - pad, at[1] - pad] : [0, 0],
          u_blkOrg: blk,
        });
        if (last) draw(gl, sink.target, [at[0], at[1], tw, th]);
        else draw(gl, from === a ? b : a, rect);
      };
      const settle = !o.draft && S <= SETTLED_UP_TO * o.scale;
      if (o.debug) correct(a, resid.textures[0], NONE, true);
      else {
        residual(a, resid, 0);
        correct(a, this.smoothRounds(tile, S, rectLr), SMOOTH, !settle);
        if (settle) {
          residual(b, residExact, 1);
          correct(b, residExact.textures[0], SCATTER);
          residual(a, residExact, 1);
          correct(a, residExact.textures[0], EXACT);
          // Once more for the blocks where pixels hit black or white on the way.
          residual(b, residExact, 1);
          correct(b, residExact.textures[0], EXACT, true);
        }
      }
      sink.after?.(ox, oy, tw, th, at);
    }
    return { width: W, height: H, tiles: tiles.length, view, density: S, used: this.usedNames() };
  }

  /**
   * The templates that can show in a tile, each with the part of the tile to draw it over: a
   * pixel takes its template from the seeds of its own grid cell and the eight around it.
   */
  private templateRects(lr: Lr, G: number, S: number, org: number[], rect: Rect): [number, Rect][] {
    const gw = Math.ceil(lr.w / G);
    const gh = Math.ceil(lr.h / G);
    const cell = (px: number) => Math.floor(px / S / G);
    const box = new Map<number, [number, number, number, number]>();
    const x1 = Math.min(gw - 1, cell(org[0] + rect[2]) + 1);
    const y1 = Math.min(gh - 1, cell(org[1] + rect[3]) + 1);
    for (let y = Math.max(0, cell(org[1]) - 1); y <= y1; y++) {
      for (let x = Math.max(0, cell(org[0]) - 1); x <= x1; x++) {
        const id = lr.seedIds[y * gw + x];
        const b = box.get(id);
        if (!b) box.set(id, [x, y, x, y]);
        else box.set(id, [Math.min(b[0], x), b[1], Math.max(b[2], x), y]);
      }
    }
    const out: [number, Rect][] = [];
    for (const [id, b] of [...box].sort((p, q) => p[0] - q[0])) {
      const left = Math.max(0, Math.floor((b[0] - 1) * G * S - org[0]) - 1);
      const top = Math.max(0, Math.floor((b[1] - 1) * G * S - org[1]) - 1);
      const right = Math.min(rect[2], Math.ceil((b[2] + 2) * G * S - org[0]) + 1);
      const bottom = Math.min(rect[3], Math.ceil((b[3] + 2) * G * S - org[1]) + 1);
      if (right > left && bottom > top) out.push([id, [left, top, right - left, bottom - top]]);
    }
    return out;
  }

  /** Work the smoothing rounds out from the residual of the composed tile: the sum to add. */
  private smoothRounds(tile: Tile, S: number, rectLr: Rect): Texture {
    const gl = this.gl;
    let left = tile.resid.textures[0];
    let sum = left;
    SMOOTH_GAINS.forEach((gain, i) => {
      const into = tile.solve[i % 2];
      useProgram(gl, this.prog.solve, {
        u_left: left.tex,
        u_sum: i ? sum.tex : tile.residExact.textures[0].tex,
        u_gain: gain,
        u_first: i ? 0 : 1,
        u_S: S,
      });
      draw(gl, into, rectLr);
      [left, sum] = into.textures;
    });
    return sum;
  }

  /** What every pass of a guess is given; draws the seed table first if it is another guess's. */
  private guess(o: Resolved) {
    const lr = this.requireLr();
    const D = o.scale;
    const G = seedSpacing(lr.w, lr.h);
    const seedU = seedNumber(o.seed);
    const common = {
      u_seed: seedU,
      u_G: G,
      u_S: o.density,
      u_D: D,
      u_half: lr.half,
      u_lrSize: [lr.w, lr.h],
      u_madeLod: lr.madeLod,
    };
    const texLr = {
      u_src: lr.src.tex,
      u_coef: lr.coef.textures[0].tex,
      u_feat: lr.feat.textures[0].tex,
      u_grad: lr.grad.textures[0].tex,
      u_smooth: lr.smooth.textures[0].tex,
      u_lo: lr.range.textures[0].tex,
      u_hi: lr.range.textures[1].tex,
      u_mush: lr.mush.textures[0].tex,
      u_made: lr.made.textures[0].tex,
      u_ink: lr.made.textures[1].tex,
    };
    const seeds = this.seeds(G, D, seedU, o.only, common, texLr);
    const [u_seedA, u_seedB, u_seedC, u_seedD] = seeds.textures.map((t) => t.tex);
    return { G, common, texLr, texSeeds: { u_seedA, u_seedB, u_seedC, u_seedD } };
  }

  private checkTile(
    o: Resolved,
    ox: number,
    oy: number,
    tw: number,
    th: number,
    at: readonly [number, number],
    from: Target,
    acc: { pixels: number; sum: number; exact: number; max: number },
  ): void {
    const gl = this.gl;
    const S = o.density;
    const lr = this.requireLr();
    const t = this.requireTile();
    const rw = tw / S;
    const rh = th / S;
    useProgram(gl, this.prog.check, {
      u_out: from.textures[0].tex,
      u_src: lr.src.tex,
      u_outOrg: at,
      u_srcOrg: [o.view[0] + ox / S, o.view[1] + oy / S],
      u_S: S,
    });
    draw(gl, t.check, [0, 0, rw, rh]);
    const px = new Float32Array(rw * rh * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.check.fbo);
    gl.readPixels(0, 0, rw, rh, gl.RGBA, gl.FLOAT, px);
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 0.5) continue;
      acc.pixels++;
      acc.sum += px[i];
      acc.exact += px[i + 2] > 0.5 ? 1 : 0;
      if (px[i + 1] > acc.max) acc.max = px[i + 1];
    }
  }

  /** Draw the seed table (cached per picture, scale and seed) and note which templates came up. */
  private seeds(
    G: number,
    D: number,
    seedU: number,
    only: number,
    common: Record<string, Uniform>,
    texLr: Record<string, Uniform>,
  ): Target {
    const gl = this.gl;
    const lr = this.requireLr();
    const key = `${G}|${D}|${seedU}|${only}`;
    if (lr.seeds && lr.seedsKey === key) return lr.seeds;
    const gw = Math.ceil(lr.w / G);
    const gh = Math.ceil(lr.h / G);
    if (!lr.seeds || lr.seeds.w !== gw || lr.seeds.h !== gh) {
      disposeTarget(gl, lr.seeds);
      // The class table is read smoothly by the compositor; the rest is per-seed data.
      lr.seeds = createTarget(
        gl,
        [0, 1, 2, 3].map((i) =>
          createTexture(gl, gw, gh, 'rgba16f', i === 3 ? 'linear' : 'nearest'),
        ),
      );
    }
    useProgram(gl, this.prog.seeds, {
      ...common,
      ...texLr,
      u_lodG: Math.log2(G) - lr.half,
      u_only: only,
      u_gray: lr.gray ? 1 : 0,
    });
    draw(gl, lr.seeds);
    useProgram(gl, this.prog.drift, {
      ...common,
      u_smooth: texLr.u_smooth,
      u_driftSize: [lr.drift.w, lr.drift.h],
    });
    draw(gl, lr.drift);
    const A = this.readSeedTexture(lr.seeds, 0);
    lr.seedIds = Uint8Array.from({ length: gw * gh }, (_, k) => Math.round(A[k * 4 + 3]));
    lr.used = [...new Set(lr.seedIds)].sort((x, y) => x - y);
    lr.seedsKey = key;
    return lr.seeds;
  }

  private readSeedTexture(s: Target, i: number): Float32Array {
    const gl = this.gl;
    const buf = new Float32Array(s.w * s.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
    gl.readPixels(0, 0, s.w, s.h, gl.RGBA, gl.FLOAT, buf);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return buf;
  }

  /**
   * Scratch targets for one tile, `side` pixels with its margin. The large ones have one size for
   * good: allocating them costs more than a frame. The ones with a texel per input pixel grow.
   */
  private ensureTile(side: number, S: number): Tile {
    const gl = this.gl;
    const old = this.tile;
    const need = Math.ceil(side / S);
    if (old && old.blocks >= need) return old;
    const blocks = Math.min(this.room, Math.ceil(need / 256) * 256);
    const t8 = () =>
      createTarget(gl, [createTexture(gl, this.room, this.room, 'rgba8', 'nearest')]);
    const small = (format: TextureFormat, count = 1) =>
      createTarget(
        gl,
        Array.from({ length: count }, () => createTexture(gl, blocks, blocks, format, 'nearest')),
      );
    // The exact round needs the residual to 1/S^2 of a level: full floats where available.
    const exact = this.float32 ? 'rgba32f' : 'rgba16f';
    const large = old ?? {
      base: createTarget(
        gl,
        [0, 1].map(() => createTexture(gl, this.room, this.room, 'rgba8', 'nearest')),
      ),
      detail: createTarget(gl, [createTexture(gl, this.room, this.room, 'rgba16f', 'nearest')]),
      a: t8(),
      b: t8(),
      out: t8(),
    };
    if (old) this.disposeBlocks(old);
    this.tile = {
      ...large,
      blocks,
      resid: small('rgba16f'),
      solve: [small('rgba16f', 2), small('rgba16f', 2)],
      residExact: small(exact),
      check: small(exact),
    };
    return this.tile;
  }

  private slotFor(slot: Slot): SlotState {
    let s = this.slots.get(slot);
    if (!s) {
      s = {
        target: this.targetFor(null, 1, 1),
        key: '',
        options: null,
        deep: null,
        deepKey: '',
        spare: null,
      };
      this.slots.set(slot, s);
    }
    return s;
  }

  /** What a render depends on; two pictures of one size can be asked for in the same words. */
  private keyOf(o: Resolved): string {
    return `${this.picture}|${JSON.stringify(o)}`;
  }

  private fill(s: SlotState, o: Resolved): void {
    s.key = this.keyOf(o);
    s.options = o;
  }

  /** A target at least this large: the given one if it will do. */
  private targetFor(have: Target | null, w: number, h: number): Target {
    if (have && have.w >= w && have.h >= h) return have;
    const W = this.roomFor(w, have?.w);
    const H = this.roomFor(h, have?.h);
    disposeTarget(this.gl, have);
    return createTarget(this.gl, [createTexture(this.gl, W, H, 'rgba8', 'linear')]);
  }

  private roomFor(need: number, have = 0): number {
    return need <= have ? have : Math.min(this.maxSize, Math.ceil(need / 1024) * 1024);
  }

  private disposeTile(): void {
    const t = this.tile;
    if (!t) return;
    for (const large of [t.base, t.detail, t.a, t.b, t.out]) disposeTarget(this.gl, large);
    this.disposeBlocks(t);
    this.tile = null;
  }

  private disposeBlocks(t: Tile): void {
    for (const small of [t.resid, ...t.solve, t.residExact, t.check]) disposeTarget(this.gl, small);
  }

  private disposeLr(): void {
    const lr = this.lr;
    if (!lr) return;
    const gl = this.gl;
    gl.deleteTexture(lr.src.tex);
    gl.deleteTexture(lr.original.tex);
    for (const k of [
      'feat',
      'grad',
      'smooth',
      'range',
      'made',
      'mush',
      'coef',
      'seeds',
      'drift',
    ] as const)
      disposeTarget(gl, lr[k]);
    this.lr = null;
  }
}
