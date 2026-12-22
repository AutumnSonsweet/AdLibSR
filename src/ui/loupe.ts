// The loupe: a round window that enlarges what is under its spot, beside the spot like a magnifier
// held over the picture. The spot is kept on the picture, the loupe inside the window.

import type { Box, Insets, Rect } from './camera.ts';
import { coarsePointer, h, setText } from './dom.ts';

/** Where things are, in CSS pixels of the viewer. */
export interface Scene {
  viewport: Box;
  /** The picture's rectangle; it may reach outside the viewport. */
  picture: Rect;
  /** Room the controls take. */
  insets: Insets;
  /** Size of the picture when fitted, which the loupe is sized by. */
  fitted: Box;
}

type Point = [x: number, y: number];

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(lo, hi), Math.max(lo, v));

export class Loupe {
  readonly lens: HTMLElement;
  readonly spot: HTMLElement;
  on = true;
  private readonly label: HTMLElement;
  private readonly changed: (how: 'moved' | 'zoomed') => void;
  private readonly barHeight = coarsePointer() ? 48 : 34;
  private scene: Scene | null = null;
  /** How many times the loupe enlarges the view under it. */
  private times = 6;
  private limit = Number.POSITIVE_INFINITY;
  /** Where the spot was put. It shows at the nearest place on the picture. */
  private wanted: Point | null = null;
  /** Where in the picture the spot is until it is moved, as fractions of its size. */
  private start: readonly [number, number] = [0.5, 0.5];
  /** Loupe centre minus spot. */
  private offset: Point = [0, 0];
  private centre: Point = [0, 0];

  constructor(changed: (how: 'moved' | 'zoomed') => void) {
    this.changed = changed;
    const button = (label: string, text: string, factor: number) => {
      const b = h('button', { type: 'button', class: 'lens-btn', 'data-label': label, text });
      b.addEventListener('click', () => this.enlarge(this.times * factor));
      return b;
    };
    this.label = h('span', { class: 'lens-zoom num' });
    this.lens = h(
      'div',
      { class: 'lens', hidden: true },
      h(
        'div',
        { class: 'lens-bar' },
        button('loupeLess', '−', 1 / 1.5),
        this.label,
        button('loupeMore', '+', 1.5),
      ),
    );
    this.spot = h('div', { class: 'spot', hidden: true });
    this.bind();
  }

  /** Forget where the spot was; it starts in the middle of the picture. */
  reset(): void {
    this.wanted = null;
    this.start = [0.5, 0.5];
    this.offset = [0, 0];
  }

  /** Start at this place in the picture instead, given as fractions of its size. */
  startAt(place: readonly [number, number]): void {
    if (this.wanted) return;
    this.start = place;
    this.offset = [0, 0];
  }

  /** The loupe enlarges at least 1.5 times, and no more than `limit` allows. */
  get factor(): number {
    return clamp(this.times, Math.min(1.5, this.limit), this.limit);
  }

  /** Enlarge no more than this many times: the view is that far from the deepest zoom. */
  setLimit(times: number): void {
    this.limit = Math.max(1, times);
  }

  get radius(): number {
    const s = this.scene;
    if (!s) return 0;
    const window = Math.min(s.viewport.width, s.viewport.height);
    const picture = Math.min(s.fitted.width, s.fitted.height);
    return Math.round(clamp(Math.min(window * 0.21, picture * 0.24), 48, 150));
  }

  /** The rectangle the loupe fills. */
  get rect(): Rect {
    const r = this.radius;
    return [this.centre[0] - r, this.centre[1] - r, 2 * r, 2 * r];
  }

  /** The point looked at: where the spot was put, or the nearest to it that the picture covers. */
  get at(): Point {
    const s = this.scene;
    if (!s) return [0, 0];
    const [x, y, w, h] = s.picture;
    const [px, py] = this.wanted ?? [x + w * this.start[0], y + h * this.start[1]];
    const { width, height } = s.viewport;
    return [
      clamp(px, Math.max(0, x), Math.min(width, x + w)),
      clamp(py, Math.max(0, y), Math.min(height, y + h)),
    ];
  }

  /**
   * Lay the loupe out for a scene. `keep`: leave it on the side of the spot it is on, as while the
   * view moves under it or it is dragged itself.
   */
  place(scene: Scene, keep: boolean): void {
    this.scene = scene;
    const r = this.radius;
    const { viewport: vp, insets: ins, picture } = scene;
    const [sx, sy] = this.at;
    if (!keep || (!this.offset[0] && !this.offset[1])) {
      const gap = r + 26;
      const around: Point[] = [
        [gap, -0.4 * r],
        [-gap, -0.4 * r],
        [0, -gap - 10],
        [0, gap],
        [gap, 0.4 * r],
        [-gap, 0.4 * r],
      ];
      const fits = ([dx, dy]: Point) =>
        sx + dx - r >= 6 &&
        sx + dx + r <= vp.width - 6 &&
        sy + dy - r >= ins.top &&
        sy + dy + r + this.barHeight <= vp.height - ins.bottom + 8;
      const good = around.filter(fits);
      // Over a narrow picture the loupe would hide most of it: there it goes beside it if it can.
      if (Math.min(picture[2], picture[3]) < 4 * r)
        good.sort(
          (a, b) =>
            covered(sx + a[0], sy + a[1], r, picture) - covered(sx + b[0], sy + b[1], r, picture),
        );
      this.offset = good[0] ?? around[0];
    }
    this.centre = [
      clamp(sx + this.offset[0], r + 6, vp.width - r - 6),
      clamp(sy + this.offset[1], r + 6, vp.height - r - this.barHeight - 6),
    ];
    const [x, y, side] = this.rect;
    this.lens.style.cssText = `left:${x}px;top:${y}px;width:${side}px;height:${side}px`;
  }

  /** Show or hide it, with the magnification it has and the spot as large as what it looks at. */
  show(visible: boolean, label = '', ring = 0): void {
    this.lens.hidden = !visible;
    this.spot.hidden = !visible;
    if (!visible) return;
    const d = Math.max(14, ring);
    const [x, y] = this.at;
    this.spot.style.cssText = `left:${x - d / 2}px;top:${y - d / 2}px;width:${d}px;height:${d}px`;
    setText(this.label, label);
  }

  private enlarge(times: number): void {
    this.times = times;
    this.times = this.factor;
    this.changed('zoomed');
  }

  private bind(): void {
    let drag: { id: number; x: number; y: number; lens: boolean } | null = null;
    const move = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId || !this.scene) return;
      const [x, y] = this.at;
      this.wanted = [x + e.clientX - drag.x, y + e.clientY - drag.y];
      this.wanted = this.at;
      drag.x = e.clientX;
      drag.y = e.clientY;
      this.place(this.scene, drag.lens);
      this.changed('moved');
    };
    const end = () => {
      if (drag?.lens && this.scene) this.place(this.scene, false);
      drag = null;
      this.changed('moved');
    };
    for (const [el, lens] of [
      [this.lens, true],
      [this.spot, false],
    ] as const) {
      el.addEventListener('pointerdown', (e) => {
        if ((e.target as HTMLElement).closest('.lens-bar')) return;
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lens };
      });
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    }
    this.lens.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        this.enlarge(this.times * Math.exp(-step * 0.0025));
      },
      { passive: false },
    );
  }
}

/** How much of a rectangle the box around a disc hides. */
function covered(cx: number, cy: number, r: number, [x, y, w, h]: Rect): number {
  return (
    Math.max(0, Math.min(cx + r, x + w) - Math.max(cx - r, x)) *
    Math.max(0, Math.min(cy + r, y + h) - Math.max(cy - r, y))
  );
}
