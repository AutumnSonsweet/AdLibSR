// Pointing out a mosaic by hand, for when it was not found: drag a box around it, then adjust the
// size of its blocks if the guess is off. Out of the way until its button is pressed.

import type { Area } from '../core/image.ts';
import type { MosaicBox } from '../core/mosaic.ts';
import { h, setText } from './dom.ts';
import { t } from './i18n.ts';

type Point = [x: number, y: number];

interface Host {
  /** The picture position under a point of the viewer. */
  toPicture(x: number, y: number): Point;
  /**
   * Redraw the picture with these boxes; resolves to the block size used for each, 0 for a box
   * with no mosaic in it.
   */
  apply(boxes: MosaicBox[]): Promise<number[] | null>;
  /** Show a line over the stage, or take it away; with `force`, a button that does that. */
  say(text: string | null, force?: () => void): void;
  /** The tool was taken up or put down. */
  toggled(): void;
  /** The element under the layer, which wheel events are meant for. */
  stage: HTMLElement;
}

/** Smallest box taken for one, in CSS pixels: less is a click. */
const MIN_DRAG = 8;
const MIN_BLOCK = 3;
const MAX_BLOCK = 200;

export class Marquee {
  /** Covers the stage while a box is to be drawn. */
  readonly layer: HTMLElement;
  /** The button, and the block size next to it. */
  readonly el: HTMLElement;
  private readonly host: Host;
  private readonly frame: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly size: HTMLElement;
  private boxes: MosaicBox[] = [];
  private blocks: number[] = [];
  private from: Point | null = null;
  /** Counts what was asked for, so that only the last answer is shown. */
  private asked = 0;

  constructor(host: Host) {
    this.host = host;
    this.frame = h('div', { class: 'marquee', hidden: true });
    this.layer = h('div', { class: 'marquee-layer', hidden: true }, this.frame);
    const step = (label: string, text: string, by: number) => {
      const b = h('button', { type: 'button', class: 'lens-btn', 'data-label': label, text });
      b.addEventListener('click', () => this.resize(by));
      return b;
    };
    this.size = h('span', { class: 'num' });
    const undo = h('button', { type: 'button', class: 'chip-btn', 'data-t': 'undo' });
    undo.addEventListener('click', () => this.undo());
    this.panel = h(
      'div',
      { class: 'block-panel', hidden: true },
      step('blockLess', '−', -1),
      this.size,
      step('blockMore', '+', 1),
      undo,
    );
    this.button = h('button', { type: 'button', class: 'chip', 'data-t': 'marquee' });
    this.button.addEventListener('click', () => this.toggle());
    this.el = h('div', { class: 'marquee-tool' }, this.panel, this.button);
    this.bind();
    this.sync();
  }

  /** Whether a box is to be drawn. */
  get active(): boolean {
    return !this.layer.hidden;
  }

  /** Another picture: nothing is marked in it yet. */
  reset(): void {
    this.boxes = [];
    this.blocks = [];
    this.asked++;
    this.toggle(false);
  }

  sync(): void {
    const n = this.blocks.length;
    this.button.setAttribute('aria-pressed', String(!this.layer.hidden));
    this.panel.hidden = this.layer.hidden || !n;
    if (n)
      setText(this.size, t('blockSize', { n: String(Math.round(this.blocks[n - 1] * 10) / 10) }));
  }

  private toggle(on = this.layer.hidden): void {
    this.layer.hidden = !on;
    this.frame.hidden = true;
    this.from = null;
    this.host.say(on && !this.boxes.length ? t('marqueeHint') : null);
    this.sync();
    this.host.toggled();
  }

  private async apply(boxes: MosaicBox[]): Promise<void> {
    this.boxes = boxes;
    const asked = ++this.asked;
    const blocks = await this.host.apply(boxes);
    if (asked !== this.asked || !blocks) return;
    // A box with no mosaic in it has changed nothing, and is not kept: the line says so until
    // the next box is drawn, and offers to take it for one all the same.
    const missed = boxes.find((_, i) => !blocks[i]);
    this.host.say(missed ? t('marqueeNone') : null, missed && (() => this.force(missed)));
    this.boxes = boxes.filter((_, i) => blocks[i]);
    this.blocks = blocks.filter((b) => b);
    this.sync();
  }

  /** Redraw all of a box in which no mosaic was found. */
  private force(box: MosaicBox): void {
    this.host.say(null);
    this.button.focus({ preventScroll: true });
    void this.apply([...this.boxes, { ...box, force: true }]);
  }

  private resize(by: number): void {
    const last = this.boxes[this.boxes.length - 1];
    if (!last) return;
    const now = last.block ?? this.blocks[this.blocks.length - 1];
    const block = Math.min(MAX_BLOCK, Math.max(MIN_BLOCK, Math.round(now) + by));
    this.blocks[this.blocks.length - 1] = block;
    this.sync();
    void this.apply([...this.boxes.slice(0, -1), { ...last, block }]);
  }

  private undo(): void {
    this.blocks.pop();
    this.sync();
    void this.apply(this.boxes.slice(0, -1));
  }

  private bind(): void {
    const { layer, frame } = this;
    const at = (e: PointerEvent): Point => {
      const r = layer.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const corners = (a: Point, b: Point) => ({
      x: Math.min(a[0], b[0]),
      y: Math.min(a[1], b[1]),
      w: Math.abs(a[0] - b[0]),
      h: Math.abs(a[1] - b[1]),
    });
    layer.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button > 0) return;
      layer.setPointerCapture(e.pointerId);
      this.from = at(e);
    });
    layer.addEventListener('pointermove', (e) => {
      if (!this.from || !e.isPrimary) return;
      const b = corners(this.from, at(e));
      frame.hidden = false;
      frame.style.transform = `translate(${b.x}px, ${b.y}px)`;
      frame.style.width = `${b.w}px`;
      frame.style.height = `${b.h}px`;
    });
    layer.addEventListener('pointerup', (e) => {
      const { from } = this;
      this.from = null;
      frame.hidden = true;
      if (!from || !e.isPrimary) return;
      const b = corners(from, at(e));
      if (b.w < MIN_DRAG || b.h < MIN_DRAG) return;
      const [x0, y0] = this.host.toPicture(b.x, b.y);
      const [x1, y1] = this.host.toPicture(b.x + b.w, b.y + b.h);
      const area: Area = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      this.host.say(null);
      void this.apply([...this.boxes, { area }]);
    });
    layer.addEventListener('pointercancel', () => {
      this.from = null;
      frame.hidden = true;
    });
    layer.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.host.stage.dispatchEvent(new WheelEvent('wheel', e));
      },
      { passive: false },
    );
    // (Before Escape closes the viewer.)
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || layer.hidden) return;
        e.stopPropagation();
        this.toggle(false);
      },
      { capture: true },
    );
  }
}
