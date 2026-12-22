// The full-screen viewer: the picture on a dark stage, the size dock at the bottom, a loupe that
// can keep zooming, and the numbers of the last upscale in the corner. Everything visible is
// rendered on the spot at the density the screen needs.

import { sweepDiskLater } from '../app/disk.ts';
import type { EngineHost } from '../app/engine.ts';
import { download, encodeResult } from '../app/save.ts';
import type { MosaicBox } from '../core/mosaic.ts';
import { resultName } from '../core/naming.ts';
import type { SizePlan } from '../core/size.ts';
import type { Source } from '../core/source.ts';
import { type Consistency, EngineError, Superseded, type Upscaler } from '../engine/upscaler.ts';
import type { Note } from '../input/intake.ts';
import { markMosaics } from '../input/open.ts';
import {
  type Camera,
  fitCamera,
  type Insets,
  keepInView,
  panBy,
  toScreen,
  zoomAt,
} from './camera.ts';
import { frameScheduler, h, nextFrame, setData, setText } from './dom.ts';
import { formatPercent, noteText, t } from './i18n.ts';
import { Loupe, type Scene } from './loupe.ts';
import { Marquee } from './marquee.ts';
import { SizePicker, type SizeStore } from './size-picker.ts';
import { type Shown, Stage } from './stage.ts';

export interface Picture {
  name: string;
  source: Source;
  notes: Note[];
  /** Where the loupe opens, as fractions of the size; where there is most to see by default. */
  spot?: readonly [x: number, y: number] | undefined;
}

type Okay = Extract<SizePlan, { ok: true }>;

interface Result {
  plan: Okay;
  seed: number;
  ms: number;
  consistency: Consistency | null;
}

/** A line over the stage; `force` is what the button next to it does. */
interface Said {
  text: string;
  plain: boolean;
  force?: (() => void) | undefined;
}

const BG: [number, number, number] = [12 / 255, 12 / 255, 13 / 255];
/**
 * Deepest zoom, in device pixels per input pixel (for the view and the loupe alike). There is
 * always another level below; this is where positions run out of digits.
 */
const MAX_ZOOM = 2 ** 32;
/** How long a problem stays on the stage. */
const PROBLEM_MS = 6000;
/** About how much of the shorter side of a picture is seen in the loupe when it opens. */
const LOUPE_SEES = 0.2;
/** Height of the corner buttons with the gap under them, in CSS pixels. */
const CORNER_HEIGHT = 40;

/** The lines of the numbers box, top to bottom: what was noticed about the file, and the sizes. */
const LINES = ['note', 'size'] as const;
type Line = (typeof LINES)[number];

export class Viewer {
  readonly el: HTMLElement;
  private readonly engine: EngineHost;
  private readonly store: SizeStore;
  private readonly canvas: HTMLCanvasElement;
  private readonly info: HTMLElement;
  private readonly dock: HTMLElement;
  private readonly top: HTMLElement;
  private readonly lines: Record<Line, HTMLElement>;
  private readonly loupe: Loupe;
  private readonly message: HTMLElement;
  private readonly messageText: HTMLElement;
  private readonly messageBtn: HTMLButtonElement;
  private readonly veil: HTMLElement;
  private readonly chips: Record<
    'open' | 'original' | 'loupe' | 'save' | 'close',
    HTMLButtonElement
  >;
  private readonly fitBtn: HTMLButtonElement;
  private readonly marquee: Marquee;
  private readonly corner: HTMLElement;
  private readonly upscaleBtn: HTMLButtonElement;
  private readonly againBtn: HTMLButtonElement;
  private readonly picker: SizePicker;
  private readonly redraw: () => void;
  private readonly stage: Stage;

  private pic: Picture | null = null;
  private result: Result | null = null;
  /** The size last upscaled to, as planKey() has it. */
  private made = '';
  /** Whether the loupe has been given its place in this picture. */
  private aimed = false;
  /** Counts the pictures opened. */
  private opened = 0;
  private guess = 1;
  private busy = false;
  /** Counts upscales, so that one can tell it has been overtaken. */
  private run = 0;
  private saving: number | null = null;
  private said: Said | null = null;
  private sayTimer = 0;
  private showOriginal = false;
  private cam: Camera = { zoom: 1, cx: 0, cy: 0 };
  private fitted = true;
  private vp = { width: 1, height: 1 };
  private dpr = 1;
  /** Room the controls take, until something about them changes. */
  private insets: Insets | null = null;

  constructor(
    engine: EngineHost,
    store: SizeStore,
    actions: { pickFile: () => void; close: () => void; drop: (file: File) => void },
  ) {
    this.engine = engine;
    this.store = store;
    this.canvas = engine.canvas;
    this.canvas.className = 'stage';
    this.canvas.setAttribute('role', 'img');
    const chip = (key: string) => h('button', { type: 'button', class: 'chip', 'data-k': key });
    this.chips = {
      open: chip('open'),
      original: chip('original'),
      loupe: chip('loupe'),
      save: chip('save'),
      close: chip('close'),
    };
    this.top = h(
      'div',
      { class: 'hud top' },
      h(
        'div',
        { class: 'brand' },
        h('b', { 'data-t': 'pageTitle' }),
        h('small', { 'data-t': 'tagline' }),
      ),
      h('div', { class: 'chips' }, ...Object.values(this.chips)),
    );
    const line = (k: Line): HTMLElement => h('div', { class: `line ${k}`, 'data-line': k });
    this.lines = Object.fromEntries(LINES.map((k) => [k, line(k)])) as typeof this.lines;
    this.info = h('div', { class: 'hud info num', hidden: true }, ...Object.values(this.lines));
    this.fitBtn = h('button', { type: 'button', class: 'chip', 'data-t': 'fit', hidden: true });
    this.corner = h('div', { class: 'corner' });
    this.marquee = new Marquee({
      stage: this.canvas,
      toPicture: (x, y) => {
        const { cam, vp } = this;
        return [cam.cx + (x - vp.width / 2) / cam.zoom, cam.cy + (y - vp.height / 2) / cam.zoom];
      },
      apply: (boxes) => this.markMosaics(boxes),
      say: (text, force) => this.say(text, true, 0, force),
      toggled: () => this.redraw(),
    });
    this.upscaleBtn = h('button', { type: 'button', class: 'primary', 'data-t': 'upscale' });
    this.againBtn = h('button', { type: 'button', class: 'ghost', 'data-t': 'again' });
    this.picker = new SizePicker(store, () => this.upscale(false), false);
    this.dock = h(
      'div',
      { class: 'hud dock' },
      h('span', { class: 'dock-label', 'data-t': 'outputSize' }),
      this.picker.el,
      this.upscaleBtn,
      this.againBtn,
    );
    this.loupe = new Loupe((how) => {
      this.stage.moved();
      if (how === 'zoomed') this.update();
      else this.redraw();
    });
    this.messageText = h('div', { class: 'viewer-msg', role: 'alert' });
    this.messageBtn = h('button', { type: 'button', class: 'chip', 'data-t': 'marqueeForce' });
    this.message = h(
      'div',
      { class: 'viewer-say', hidden: true },
      this.messageText,
      this.messageBtn,
    );
    this.veil = h(
      'div',
      { class: 'drop-veil', hidden: true },
      h('span', { 'data-t': 'dropActive' }),
    );
    this.el = h(
      'div',
      { class: 'viewer', hidden: true },
      this.canvas,
      this.marquee.layer,
      this.loupe.spot,
      this.loupe.lens,
      this.top,
      this.info,
      this.corner,
      this.dock,
      this.message,
      this.veil,
    );
    this.corner.append(this.fitBtn, this.marquee.el);
    this.redraw = frameScheduler(() => this.draw());
    this.stage = new Stage(BG, this.redraw);

    this.chips.open.addEventListener('click', actions.pickFile);
    this.chips.close.addEventListener('click', actions.close);
    this.chips.save.addEventListener('click', () => this.save());
    this.chips.loupe.addEventListener('click', () => {
      this.loupe.on = !this.loupe.on;
      this.update();
    });
    this.holdButton(this.chips.original);
    this.upscaleBtn.addEventListener('click', () => this.upscale(false));
    this.againBtn.addEventListener('click', () => this.upscale(true));
    this.fitBtn.addEventListener('click', () => this.showAll());
    this.messageBtn.addEventListener('click', () => this.said?.force?.());
    store.subscribe(() => this.update());
    this.bindStage();
    this.bindDrop(actions.drop);
    new ResizeObserver(() => this.resize()).observe(this.el);
    // Stacked on the dock, a taller box leaves the picture less room.
    new ResizeObserver(() => {
      if (this.el.classList.contains('stacked')) this.layout();
    }).observe(this.info);
    engine.onLost = () => this.update();
    engine.onRestored = () => {
      this.update();
      const r = this.result;
      if (r && !r.consistency) void this.verify(r);
    };
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** Whether the upscaler is needed here: it is open, or still saving. */
  get isWorking(): boolean {
    return this.isOpen || this.saving !== null;
  }

  /** Show a new picture and upscale it at the chosen size. */
  async open(pic: Picture): Promise<void> {
    this.stage.stop();
    // An upscale under way belongs to the picture before: it finds out and stops.
    this.run++;
    this.opened++;
    this.aimed = false;
    this.busy = false;
    this.pic = pic;
    this.result = null;
    this.guess = 1;
    this.say(null);
    this.fitted = true;
    this.loupe.reset();
    this.marquee.reset();
    this.store.setImage(pic.source);
    this.el.hidden = false;
    document.documentElement.classList.add('viewing');
    this.resize();
    await this.upscale(false);
  }

  /** Back to the page; the picture stays for the next time. */
  hide(): void {
    this.stage.stop();
    this.el.hidden = true;
    document.documentElement.classList.remove('viewing');
    this.showOriginal = false;
  }

  /** Reopen with the last picture, if any. */
  reopen(): boolean {
    if (!this.pic) return false;
    this.say(null);
    this.el.hidden = false;
    document.documentElement.classList.add('viewing');
    this.resize();
    // The size may have been changed on the page.
    const plan = this.store.plan();
    if (plan?.ok && (this.planKey(plan) !== this.made || !(this.result || this.busy))) {
      this.busy = false;
      void this.upscale(false);
    }
    return true;
  }

  get hasPicture(): boolean {
    return this.pic !== null;
  }

  /** Words changed language. */
  relabel(): void {
    const { chips } = this;
    chips.open.textContent = t('openAnother');
    chips.original.textContent = t('holdOriginal');
    chips.loupe.textContent = t('loupe');
    chips.close.textContent = t('close');
    // As wide as it will ever be, so that nothing moves when it starts counting.
    chips.save.dataset.widest = t('saving', { p: 100 });
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-t]'))
      el.textContent = t(el.dataset.t as 'upscale');
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-label]'))
      el.setAttribute('aria-label', t(el.dataset.label as 'loupeLess'));
    this.canvas.setAttribute('aria-label', t('canvasLabel'));
    this.picker.sync();
    this.marquee.sync();
    this.resize();
    this.update();
  }

  // --- upscaling and saving -----------------------------------------------------

  private planKey(p: Okay): string {
    return `${p.width}x${p.height}`;
  }

  /** Upscale at the chosen size; `again`, or the same size as shown, means another guess. */
  async upscale(again: boolean): Promise<void> {
    const pic = this.pic;
    if (!pic || this.busy) return;
    const plan = this.store.plan();
    if (!plan?.ok) {
      this.update();
      return;
    }
    const r = this.result;
    const another = r && (again || this.planKey(r.plan) === this.planKey(plan));
    const seed = another ? this.guess + 1 : this.guess;
    const run = ++this.run;
    this.made = this.planKey(plan);
    this.busy = true;
    this.say(null);
    try {
      await this.engine.persist(async () => {
        await this.engine.hold(pic, pic.source).ready();
        // Let the browser finish painting first (the first paint of the viewer takes the GPU for
        // a while), so that the time measured is the upscaling alone.
        for (let i = 0; i < 12; i++) {
          await nextFrame();
          if (this.run !== run) return;
          const t0 = performance.now();
          await this.engine.hold(pic, pic.source).idle();
          if (this.run !== run) return;
          if (performance.now() - t0 < 6) break;
        }
        const up = this.engine.hold(pic, pic.source);
        const { ms } = await up.measureInSteps({ scale: plan.renderScale, seed });
        if (this.run !== run) return;
        if (!this.aimed) {
          this.aimed = true;
          const { width, height } = pic.source;
          const o = { scale: plan.renderScale, seed };
          const at = pic.spot ? null : await up.liveliest(o, Math.min(width, height) * LOUPE_SEES);
          if (this.run !== run) return;
          if (pic.spot) this.loupe.startAt(pic.spot);
          else if (at) this.loupe.startAt([at[0] / width, at[1] / height]);
        }
        this.guess = seed;
        this.result = { plan, seed, ms, consistency: null };
      });
      if (this.run !== run || !this.result) return;
      const { result } = this;
      // The check renders the whole result once more: after the picture is on screen.
      setTimeout(() => void this.verify(result), 120);
    } catch (e) {
      if (this.run === run) this.fail(e);
    } finally {
      if (this.run === run) {
        this.busy = false;
        this.update();
      }
    }
  }

  /** Redraw the picture with mosaics pointed out by hand; the guess stays the same. */
  private async markMosaics(boxes: MosaicBox[]): Promise<number[] | null> {
    const { pic, opened } = this;
    if (!pic) return null;
    const slow = setTimeout(() => this.say(t('marking'), true), 250);
    const source = await markMosaics(pic.source, boxes);
    clearTimeout(slow);
    if (this.opened !== opened) return null;
    // A box with no mosaic in it: the picture is the one on screen.
    if (boxes.length && !source.boxes[boxes.length - 1]) return source.boxes;
    this.run++;
    this.busy = false;
    this.pic = { ...pic, source };
    this.result = null;
    await this.upscale(false);
    return source.boxes;
  }

  /** Work out how closely a result averages back to its input, and show it. */
  private async verify(result: Result): Promise<void> {
    const { pic } = this;
    if (!pic || this.result !== result || this.engine.isLost) return;
    try {
      const up = this.engine.hold(pic, pic.source);
      const { plan, seed } = result;
      result.consistency = await up.check({ scale: plan.renderScale, seed });
    } catch {
      // Overtaken by another picture, or the context went away: done again when it is back.
      return;
    }
    this.update();
  }

  private fail(e: unknown): void {
    if (e instanceof EngineError) this.say(t(e.code === 'no-webgl2' ? 'noWebgl2' : 'noFloat'));
    else this.say(t('renderFailed', { m: e instanceof Error ? e.message : String(e) }));
  }

  private async save(): Promise<void> {
    const pic = this.pic;
    const result = this.result;
    if (!pic || !result || this.saving !== null) return;
    this.saving = 0;
    this.update();
    try {
      const { plan, seed } = result;
      const take = () => {
        if (this.pic !== pic) throw new Superseded('another picture took its place');
        return this.engine.hold(pic, pic.source);
      };
      const blob = await this.engine.persist(() =>
        encodeResult(
          take,
          {
            input: pic.source,
            width: plan.width,
            height: plan.height,
            renderScale: plan.renderScale,
          },
          seed,
          (f) => {
            this.saving = f;
            this.update();
          },
        ),
      );
      download(blob, resultName(pic.name, plan, seed));
      sweepDiskLater();
    } catch (e) {
      if (e instanceof Superseded) this.say(t('saveDropped'), true, PROBLEM_MS);
      else this.say(t('saveFailed'));
    } finally {
      this.saving = null;
      this.update();
    }
  }

  // --- words and buttons --------------------------------------------------------

  /** Bring every state and line in line with the state; only what differs is written. */
  private update(): void {
    const { chips, pic, result } = this;
    chips.original.disabled = !result;
    chips.loupe.setAttribute('aria-pressed', String(this.loupe.on));
    setText(
      chips.save,
      this.saving === null ? t('download') : t('saving', { p: Math.floor(this.saving * 100) }),
    );
    chips.save.disabled = !result || this.saving !== null || this.busy;
    const plan = this.store.plan();
    this.upscaleBtn.disabled = !pic || this.busy || !plan?.ok;
    this.againBtn.disabled = !result || this.busy;
    this.fitBtn.hidden = !pic || this.fitted;

    const text: Partial<Record<Line, string>> = {};
    const shown = result?.plan ?? (plan?.ok ? plan : null);
    if (pic) text.note = pic.notes.map(noteText).join('\n');
    if (pic && shown) {
      const size = { w: pic.source.width, h: pic.source.height, W: shown.width, H: shown.height };
      const z = formatPercent(this.cam.zoom / shown.scale);
      // While working the line says so in place of the zoom, so the box keeps its lines.
      const state = this.busy ? t('working') : t('zoomLabel', { z });
      text.size = t('sizeLine', { ...size, state });
    }
    this.canvas.setAttribute('aria-busy', String(this.busy));
    // Which guess is shown and how close it scales back to the picture: for tests, not on screen.
    const c = this.busy ? null : result?.consistency;
    setData(this.el, 'guess', result && !this.busy ? String(result.seed) : null);
    setData(this.el, 'diff', c ? c.meanDiff.toFixed(2) : null);
    setData(this.el, 'mosaic', pic?.source.mosaic ? 'found' : null);
    for (const k of LINES) {
      setText(this.lines[k], text[k] ?? '');
      this.lines[k].hidden = !text[k];
    }
    this.info.hidden = !pic;

    const problem: Said | null = this.engine.isLost
      ? { text: t('contextLost'), plain: true }
      : this.said;
    this.message.hidden = !problem;
    this.message.classList.toggle('plain', problem?.plain ?? false);
    this.message.classList.toggle('asks', !!problem?.force);
    this.messageBtn.hidden = !problem?.force;
    setText(this.messageText, problem?.text ?? '');
    this.redraw();
  }

  /** A button that shows the original while it is held down (mouse, finger or keyboard). */
  private holdButton(b: HTMLButtonElement): void {
    const set = (on: boolean) => {
      if (this.showOriginal === on) return;
      this.showOriginal = on;
      this.el.classList.toggle('showing-original', on);
      this.redraw();
    };
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture(e.pointerId);
      set(true);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      b.addEventListener(ev, () => set(false));
    b.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        set(true);
      }
    });
    b.addEventListener('keyup', () => set(false));
    b.addEventListener('blur', () => set(false));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen || e.repeat || e.key !== ' ') return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'BUTTON') return;
      e.preventDefault();
      if (this.result) set(true);
    });
    document.addEventListener('keyup', (e) => {
      if (e.key === ' ') set(false);
    });
  }

  // --- geometry -----------------------------------------------------------------

  private resize(): void {
    if (this.el.hidden) return;
    const r = this.el.getBoundingClientRect();
    this.vp = { width: Math.max(1, r.width), height: Math.max(1, r.height) };
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(this.vp.width * this.dpr);
    const hgt = Math.round(this.vp.height * this.dpr);
    if (this.canvas.width !== w || this.canvas.height !== hgt) {
      this.canvas.width = w;
      this.canvas.height = hgt;
    }
    this.layout();
  }

  /** Put everything where it goes, after the window or what the controls say has changed. */
  private layout(): void {
    if (this.el.hidden) return;
    this.layoutInfo();
    this.insets = null;
    const { pic } = this;
    if (pic) {
      const fit = this.fit();
      this.cam = this.fitted ? fit : keepInView(this.cam, pic.source, fit);
      this.loupe.place(this.scene(pic), false);
    }
    this.update();
  }

  /** The numbers go beside the dock where there is room for them, else on top of it. */
  private layoutInfo(): void {
    const vr = this.el.getBoundingClientRect();
    const dock = this.dock.getBoundingClientRect();
    const room = dock.left - vr.left - 16 - 12;
    const stacked = room < 300;
    this.el.classList.toggle('stacked', stacked);
    // A phone on its side has no height to spare: there the picture goes beside the numbers.
    this.el.classList.toggle('beside', stacked && vr.height < 480 && vr.width > 1.5 * vr.height);
    this.info.style.maxWidth = stacked ? '' : `${room}px`;
    this.info.style.bottom = stacked ? `${vr.bottom - dock.top + 8}px` : '';
    const info = stacked && !this.info.hidden ? this.info.getBoundingClientRect().height + 8 : 0;
    // What floats above the dock (the button for the whole picture, the panel for a size of
    // one's own) clears the numbers stacked on it.
    this.el.style.setProperty('--over-dock', `${vr.bottom - dock.top + 8}px`);
    this.el.style.setProperty('--numbers', `${info}px`);
  }

  /** Room the controls take: the picture fits between the top bar and the dock. */
  private measureInsets(): Insets {
    const vr = this.el.getBoundingClientRect();
    const top = this.top.getBoundingClientRect();
    const dock = this.dock.getBoundingClientRect();
    const ins = {
      top: Math.max(0, top.bottom - vr.top) + 8,
      bottom: Math.max(0, vr.bottom - dock.top) + 8,
      left: 12,
      right: 12,
    };
    if (this.el.classList.contains('stacked') && !this.info.hidden) {
      const info = this.info.getBoundingClientRect();
      if (this.el.classList.contains('beside')) ins.left = info.right - vr.left + 12;
      else ins.bottom += info.height + 8;
    }
    return ins;
  }

  private fit(): Camera {
    const img = this.pic?.source ?? { width: 1, height: 1 };
    this.insets ??= this.measureInsets();
    return fitCamera(img, this.vp, this.insets);
  }

  private zoomLimits(): [number, number] {
    const fit = this.fit().zoom;
    return [fit, Math.max(fit, MAX_ZOOM / this.dpr)];
  }

  /** The whole picture again, in its place. */
  private showAll(): void {
    this.moveCamera(this.fit());
  }

  /** Where things are, for the loupe. */
  private scene(pic: Picture): Scene {
    const { cam, vp } = this;
    const { width, height } = pic.source;
    const fit = this.fit();
    const [x, y] = toScreen(cam, vp, 0, 0);
    return {
      viewport: vp,
      picture: [x, y, width * cam.zoom, height * cam.zoom],
      insets: this.loupeInsets(),
      fitted: { width: width * fit.zoom, height: height * fit.zoom },
    };
  }

  /** The loupe keeps clear of the corner buttons too, where they float over the picture. */
  private loupeInsets(): Insets {
    const ins = this.insets as Insets;
    const floating = this.el.classList.contains('stacked');
    return floating ? { ...ins, bottom: ins.bottom + CORNER_HEIGHT } : ins;
  }

  private scale(): number {
    if (this.result) return this.result.plan.renderScale;
    const plan = this.store.plan();
    return plan?.ok ? plan.renderScale : 4;
  }

  // --- drawing ------------------------------------------------------------------

  private draw(): void {
    this.drawStage();
    // For tests, like the ones in update().
    const { stage, engine } = this;
    setData(this.el, 'settled', stage.settled && !engine.isLost && !this.busy ? '' : null);
  }

  private drawStage(): void {
    const { pic, loupe, engine } = this;
    if (this.el.hidden || !pic || engine.isLost) {
      loupe.show(false);
      return;
    }
    let up: Upscaler;
    try {
      up = engine.hold(pic, pic.source);
    } catch {
      loupe.show(false);
      return;
    }
    // (Deep windows look coarse until their shaders are there.)
    up.onDeepReady = this.redraw;
    this.stage.clear(up);
    const r = this.result;
    const shown: Shown = {
      image: pic.source,
      result:
        this.showOriginal || !r
          ? null
          : { scale: r.plan.scale, renderScale: r.plan.renderScale, seed: r.seed },
      dpr: this.dpr,
    };
    const { cam, vp, dpr } = this;
    this.stage.draw(
      up,
      {
        slot: 'main',
        rect: [0, 0, this.canvas.width, this.canvas.height],
        x: cam.cx - vp.width / 2 / cam.zoom,
        y: cam.cy - vp.height / 2 / cam.zoom,
        zoom: cam.zoom * dpr,
        round: false,
      },
      shown,
    );
    if (loupe.on && !this.marquee.active) this.drawLoupe(up, pic, shown);
    else loupe.show(false);
  }

  private drawLoupe(up: Upscaler, pic: Picture, shown: Shown): void {
    const { cam, vp, dpr, loupe } = this;
    loupe.setLimit(MAX_ZOOM / (cam.zoom * dpr));
    loupe.place(this.scene(pic), true);
    const zoom = cam.zoom * loupe.factor; // CSS pixels per input pixel
    const [x, y, side] = loupe.rect;
    const span = side / zoom; // input pixels across the loupe
    const [sx, sy] = loupe.at;
    const label = formatPercent(zoom / (this.result?.plan.scale ?? this.scale()));
    loupe.show(true, label, span * cam.zoom);
    const px = Math.round(side * dpr);
    this.stage.draw(
      up,
      {
        slot: 'loupe',
        rect: [Math.round(x * dpr), Math.round(y * dpr), px, px],
        x: cam.cx + (sx - vp.width / 2) / cam.zoom - span / 2,
        y: cam.cy + (sy - vp.height / 2) / cam.zoom - span / 2,
        zoom: zoom * dpr,
        round: true,
      },
      shown,
    );
  }

  // --- pointer and keyboard -----------------------------------------------------

  private bindStage(): void {
    const c = this.canvas;
    const pts = new Map<number, [number, number]>();
    let last: { d: number; mx: number; my: number } | null = null;
    const local = (e: PointerEvent | WheelEvent | MouseEvent): [number, number] => {
      const r = this.el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const gesture = () => {
      const p = [...pts.values()];
      if (p.length === 1) return { d: 0, mx: p[0][0], my: p[0][1] };
      const [a, b] = p;
      return {
        d: Math.hypot(a[0] - b[0], a[1] - b[1]),
        mx: (a[0] + b[0]) / 2,
        my: (a[1] + b[1]) / 2,
      };
    };
    c.addEventListener('pointerdown', (e) => {
      if (!this.pic) return;
      c.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      last = gesture();
    });
    c.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId) || !this.pic) return;
      pts.set(e.pointerId, local(e));
      const g = gesture();
      if (last) {
        let cam = panBy(this.cam, g.mx - last.mx, g.my - last.my);
        if (pts.size >= 2 && last.d > 0 && g.d > 0) {
          const [min, max] = this.zoomLimits();
          cam = zoomAt(cam, g.d / last.d, g.mx, g.my, this.vp, min, max);
        }
        this.moveCamera(cam);
      }
      last = g;
    });
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      last = pts.size ? gesture() : null;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener(
      'wheel',
      (e) => {
        if (!this.pic) return;
        e.preventDefault();
        const [x, y] = local(e);
        const [min, max] = this.zoomLimits();
        const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        this.moveCamera(zoomAt(this.cam, Math.exp(-step * 0.0025), x, y, this.vp, min, max));
      },
      { passive: false },
    );
    c.addEventListener('dblclick', (e) => {
      if (!this.pic) return;
      const [x, y] = local(e);
      const target = this.fitted ? this.scale() : null; // 100%: one output pixel per CSS pixel
      if (target === null) this.showAll();
      else {
        const [min, max] = this.zoomLimits();
        this.moveCamera(zoomAt(this.cam, target / this.cam.zoom, x, y, this.vp, min, max));
      }
    });
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen || !this.pic) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT') return;
      const [min, max] = this.zoomLimits();
      const mid = [this.vp.width / 2, this.vp.height / 2] as const;
      if (e.key === '+' || e.key === '=')
        this.moveCamera(zoomAt(this.cam, 1.5, ...mid, this.vp, min, max));
      else if (e.key === '-') this.moveCamera(zoomAt(this.cam, 1 / 1.5, ...mid, this.vp, min, max));
      else if (e.key === '0') this.showAll();
    });
  }

  /** Go to a view: the whole picture in its place at least. */
  private moveCamera(cam: Camera): void {
    const { pic } = this;
    if (!pic) return;
    const fit = this.fit();
    this.fitted = cam.zoom <= fit.zoom * 1.0001;
    this.cam = this.fitted ? fit : keepInView(cam, pic.source, fit);
    this.stage.moved();
    this.update();
  }

  private bindDrop(drop: (file: File) => void): void {
    let depth = 0;
    this.el.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      depth++;
      this.veil.hidden = false;
    });
    this.el.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) this.veil.hidden = true;
    });
    this.el.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
    this.el.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      this.veil.hidden = true;
      const f = e.dataTransfer?.files[0];
      if (f) drop(f);
    });
  }

  /**
   * Show a line over the stage, or take it away. A problem goes away by itself; `plain` is for
   * what is not one, and stays until something else is said unless `ms` is given. With `force` it
   * comes with the button to redraw a box as a mosaic all the same.
   */
  say(text: string | null, plain = false, ms = plain ? 0 : PROBLEM_MS, force?: () => void): void {
    clearTimeout(this.sayTimer);
    this.said = text === null ? null : { text, plain, force };
    if (text !== null && ms) this.sayTimer = window.setTimeout(() => this.say(null), ms);
    this.update();
  }
}
