// The one setting: 2x, 4x, 8x or a size of one's own (a scale, or a width or height). One store
// is shared by every picker on the page, so the demo box and the viewer dock agree.

import type { Limits } from '../core/limits.ts';
import {
  formatScale,
  MAX_SCALE,
  maxScaleFor,
  PRESETS,
  planSize,
  type SizePlan,
  type SizeRequest,
} from '../core/size.ts';
import type { Box } from './camera.ts';
import { h } from './dom.ts';
import { t } from './i18n.ts';

export class SizeStore {
  /** The size in use: the one chosen, or the nearest the picture can take. */
  request: SizeRequest = { kind: 'scale', scale: 4 };
  image: Box | null = null;
  /** What was last chosen; another picture may take it where this one could not. */
  private chosen = this.request;
  readonly limits: Limits;
  private readonly listeners = new Set<() => void>();

  constructor(limits: Limits) {
    this.limits = limits;
  }

  set(request: SizeRequest): void {
    this.chosen = request;
    this.request = request;
    this.emit();
  }

  setImage(image: Box | null): void {
    this.image = image;
    this.request = this.chosen;
    this.settle();
  }

  /** Put a size the picture cannot take right: the preset 4x, or the largest there can be. */
  settle(): void {
    const { image } = this;
    if (image && !this.plan()?.ok) {
      const max = maxScaleFor(image.width, image.height, this.limits);
      const fit = [...PRESETS].reverse().find((s) => s <= Math.min(4, max));
      this.request = { kind: 'scale', scale: fit ?? Math.max(1, max) };
    }
    this.emit();
  }

  /** The plan for the current picture, or null before there is one. */
  plan(): SizePlan | null {
    const { image, request, limits } = this;
    return image ? planSize(image.width, image.height, request, limits) : null;
  }

  subscribe(fn: () => void): void {
    this.listeners.add(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

export class SizePicker {
  readonly el: HTMLElement;
  private readonly store: SizeStore;
  private readonly presets: HTMLButtonElement[];
  private readonly customBtn: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly scaleIn: HTMLInputElement;
  private readonly widthIn: HTMLInputElement;
  private readonly heightIn: HTMLInputElement;
  private readonly message: HTMLElement;
  private customOpen = false;

  /** `onSubmit`: Enter in a field, to start upscaling. */
  constructor(store: SizeStore, onSubmit: () => void, panelBelow: boolean) {
    this.store = store;
    this.presets = PRESETS.map((s) => {
      const b = h('button', { type: 'button', class: 'seg-btn', 'data-scale': s, text: `${s}×` });
      b.addEventListener('click', () => {
        this.customOpen = false;
        store.set({ kind: 'scale', scale: s });
      });
      return b;
    });
    this.customBtn = h('button', { type: 'button', class: 'seg-btn', 'data-scale': 'custom' });
    this.customBtn.addEventListener('click', () => {
      if (this.customOpen && this.isCustom()) return this.close();
      this.customOpen = true;
      this.sync();
      this.scaleIn.focus();
    });
    const field = (cls: string) =>
      h('input', {
        class: `size-in ${cls}`,
        type: 'text',
        inputmode: 'decimal',
        autocomplete: 'off',
        spellcheck: 'false',
      });
    this.scaleIn = field('size-scale');
    this.widthIn = field('size-w');
    this.heightIn = field('size-h');
    // Empty until there is a picture to count from.
    for (const input of [this.widthIn, this.heightIn]) input.placeholder = '—';
    this.message = h('div', { class: 'size-msg', 'aria-live': 'polite' });
    const label = (key: 'scaleField' | 'widthField' | 'heightField', input: HTMLInputElement) =>
      h('label', { class: 'size-field' }, h('span', { 'data-t': key }), input);
    this.panel = h(
      'div',
      { class: `size-panel${panelBelow ? ' below' : ''}`, hidden: true },
      h(
        'div',
        { class: 'size-row' },
        label('scaleField', this.scaleIn),
        h('span', { class: 'size-gap' }),
        label('widthField', this.widthIn),
        h('span', { class: 'size-x', text: '×' }),
        label('heightField', this.heightIn),
      ),
      this.message,
    );
    this.scaleIn.addEventListener('input', () => this.typed('scale', this.scaleIn.value));
    this.widthIn.addEventListener('input', () => this.typed('width', this.widthIn.value));
    this.heightIn.addEventListener('input', () => this.typed('height', this.heightIn.value));
    for (const input of [this.scaleIn, this.widthIn, this.heightIn]) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && this.store.plan()?.ok !== false) {
          this.customOpen = false;
          this.sync();
          onSubmit();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          this.close();
          this.customBtn.focus();
        }
      });
      input.addEventListener('blur', () => this.sync());
    }
    this.el = h(
      'div',
      { class: 'size-picker' },
      h('div', { class: 'seg', role: 'group' }, ...this.presets, this.customBtn),
      this.panel,
    );
    document.addEventListener('pointerdown', (e) => {
      if (this.customOpen && !this.el.contains(e.target as Node)) this.close();
    });
    store.subscribe(() => this.sync());
    this.sync();
  }

  /** Put the panel away; a size that cannot be does not stay behind unseen. */
  private close(): void {
    this.customOpen = false;
    this.store.settle();
  }

  /** Slide the panel sideways so it stays inside the window. */
  private keepInside(): void {
    this.panel.style.setProperty('--dx', '0px');
    const r = this.panel.getBoundingClientRect();
    const W = document.documentElement.clientWidth;
    const dx = r.left < 8 ? 8 - r.left : r.right > W - 8 ? W - 8 - r.right : 0;
    this.panel.style.setProperty('--dx', `${dx}px`);
  }

  private isCustom(): boolean {
    const r = this.store.request;
    return !(r.kind === 'scale' && (PRESETS as readonly number[]).includes(r.scale));
  }

  private typed(kind: 'scale' | 'width' | 'height', raw: string): void {
    const v = Number.parseFloat(raw.replace(',', '.').replace(/[x×]$/i, ''));
    if (kind === 'scale') this.store.set({ kind, scale: v });
    else if (kind === 'width') this.store.set({ kind, width: v });
    else this.store.set({ kind, height: v });
  }

  /** Bring buttons, fields and the message in line with the store and the language. */
  sync(): void {
    const { request: req, image } = this.store;
    const plan = this.store.plan();
    const max = image ? maxScaleFor(image.width, image.height, this.store.limits) : MAX_SCALE;
    for (const b of this.presets) {
      const s = Number(b.dataset.scale);
      b.setAttribute('aria-pressed', String(req.kind === 'scale' && req.scale === s));
      b.disabled = s > max;
    }
    const custom = this.isCustom();
    this.customBtn.textContent = t('custom');
    this.customBtn.setAttribute('aria-pressed', String(custom));
    this.customBtn.setAttribute('aria-expanded', String(this.customOpen));
    this.panel.hidden = !this.customOpen;
    if (this.customOpen) this.keepInside();
    for (const el of this.panel.querySelectorAll<HTMLElement>('[data-t]'))
      el.textContent = t(el.dataset.t as 'scaleField');
    const set = (input: HTMLInputElement, value: string) => {
      if (document.activeElement !== input) input.value = value;
    };
    this.widthIn.disabled = !image;
    this.heightIn.disabled = !image;
    if (plan?.ok) {
      set(this.scaleIn, formatScale(plan.scale));
      set(this.widthIn, String(plan.width));
      set(this.heightIn, String(plan.height));
    } else if (!image && req.kind === 'scale' && Number.isFinite(req.scale)) {
      set(this.scaleIn, formatScale(req.scale));
      set(this.widthIn, '');
      set(this.heightIn, '');
    }
    let msg = '';
    let bad = false;
    if (plan && !plan.ok) {
      bad = true;
      msg =
        plan.reason === 'too-small'
          ? t('tooSmall')
          : plan.reason === 'invalid'
            ? t('invalidSize')
            : t('maxScale', { s: formatScale(plan.maxScale) });
    } else if (!image && req.kind === 'scale' && !(req.scale >= 1 && req.scale <= MAX_SCALE)) {
      bad = true;
      msg = t('invalidSize');
    } else if (image && max < MAX_SCALE) msg = t('maxScale', { s: formatScale(max) });
    this.message.textContent = msg;
    this.message.classList.toggle('bad', bad);
  }
}
