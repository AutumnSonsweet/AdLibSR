// Two pictures of the same thing, one over the other, and a line to drag between them: what is left
// of the line shows the first, what is right of it the second. The line goes where it is pressed,
// follows the pointer or a finger moving sideways, and moves with the arrow keys.

import { h } from './dom.ts';

/** How far the arrow keys move the line, in percent; Page Up and Down move it further. */
const STEP = 5;
const PAGE = 20;

export class Slider {
  /** The figure: `before`, `after` over it right of the line, the line, then whatever else. */
  readonly el: HTMLElement;
  /** What the pointer and the keyboard act on (an invisible range input over all of it). */
  readonly range: HTMLInputElement;

  constructor(before: Element, after: Element, label: string, ...extras: Element[]) {
    after.classList.add('after');
    this.range = h('input', {
      type: 'range',
      min: 0,
      max: 100,
      step: 'any',
      value: 50,
      'data-label': label,
    });
    this.el = h(
      'div',
      { class: 'cmp' },
      before,
      after,
      h('span', { class: 'line' }),
      ...extras,
      this.range,
    );
    this.set(50);
    const follow = (e: PointerEvent) => {
      const r = this.el.getBoundingClientRect();
      this.set(((e.clientX - r.left) / r.width) * 100);
    };
    // A finger may only be scrolling past: the line waits for it to move sideways (a move up or down
    // is the browser's, which says so with pointercancel), or to be lifted where it was put.
    let was: number | null = null;
    // (A range input puts its value half a thumb away from where it is pressed: done here instead.)
    this.range.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.range.focus();
      this.range.setPointerCapture(e.pointerId);
      if (e.pointerType === 'mouse') follow(e);
      else was = this.position;
    });
    this.range.addEventListener('pointermove', (e) => {
      if (this.range.hasPointerCapture(e.pointerId)) follow(e);
    });
    this.range.addEventListener('pointerup', (e) => {
      if (was !== null) follow(e);
      was = null;
    });
    this.range.addEventListener('pointercancel', () => {
      if (was !== null) this.set(was);
      was = null;
    });
    this.range.addEventListener('keydown', (e) => {
      const by: Record<string, number> = {
        ArrowLeft: -STEP,
        ArrowDown: -STEP,
        ArrowRight: STEP,
        ArrowUp: STEP,
        PageDown: -PAGE,
        PageUp: PAGE,
        Home: -100,
        End: 100,
      };
      if (!(e.key in by)) return;
      e.preventDefault();
      this.set(this.position + by[e.key]);
    });
    this.range.addEventListener('input', () => this.set(Number(this.range.value)));
  }

  /** Where the line is, in percent from the left. */
  get position(): number {
    return Number.parseFloat(this.el.style.getPropertyValue('--pos')) || 0;
  }

  set(percent: number): void {
    const p = Math.min(100, Math.max(0, percent));
    this.range.value = String(p);
    // (Set from code: the content policy refuses a style attribute.)
    this.el.style.setProperty('--pos', `${p}%`);
  }
}
