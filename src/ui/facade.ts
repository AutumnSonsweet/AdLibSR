// The project page, laid out like a paper's (after the Nerfies page): title and author, Figure 1
// (upscaled live, three parts of it shown below), the abstract, the method, comparisons to drag, the
// demo box, BibTeX.

import type { EngineHost } from '../app/engine.ts';
import { fetchFile } from '../app/fetch.ts';
import { bicubic } from '../core/bicubic.ts';
import { prepareSource } from '../core/source.ts';
import { Superseded } from '../engine/upscaler.ts';
import { h, nextFrame } from './dom.ts';
import { COMPARISONS, credits, EXAMPLES, METHOD, SCALE, TEASER } from './figures.ts';
import { getLang, type Key, t } from './i18n.ts';
import { SizePicker, type SizeStore } from './size-picker.ts';
import { Slider } from './slider.ts';

export interface FacadeActions {
  pickFile: () => void;
  upscale: () => void;
  sample: (sample: Sample) => void;
  toggleLang: () => void;
}

export type Sample = (typeof EXAMPLES)[number];

const AUTHOR = {
  name: 'Zidian Qiu',
  page: { zh: 'https://qiuzidian.github.io/zh/', en: 'https://qiuzidian.github.io/' },
};

const BIBTEX = `@misc{qiu2026adlibsr,
  author = {Qiu, Zidian},
  title  = {AdLibSR: Training-Free Real-Time Generative Super-Resolution},
  year   = {2026},
}`;

/** An element whose text is the translation of `key` (refreshed on language change). */
const tx = <K extends keyof HTMLElementTagNameMap>(tag: K, key: Key, attrs = {}) =>
  h(tag, { ...attrs, 'data-t': key });

/** Place `el` over the box [x, y, w, h] of something `of` wide and high, in percent. */
function placeBox(el: HTMLElement, [x, y, w, h]: readonly number[], [W, H]: readonly number[]) {
  const pc = (v: number, of: number) => `${(v / of) * 100}%`;
  // (Set from code: the content policy refuses a style attribute.)
  Object.assign(el.style, { left: pc(x, W), top: pc(y, H), width: pc(w, W), height: pc(h, H) });
}

const REPOSITORY = 'https://github.com/AutumnSonsweet/AdLibSR';

/** What the buttons under the title show: a picture for the demo, brackets for the code. */
const ICONS = {
  demo: 'M1 2h14v12H1zm1.5 1.5v7.2l3.2-3.2 2.6 2.6 2-2 3.2 3.2V3.5zM11 5a1.2 1.2 0 110 2.4A1.2 1.2 0 0111 5z',
  code: 'M5.2 3.2 6.3 4.3 2.6 8l3.7 3.7-1.1 1.1L.4 8zm5.6 0L15.6 8l-4.8 4.8-1.1-1.1L13.4 8 9.7 4.3z',
};

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const METHOD_CAPTIONS = {
  input: 'methodInput',
  regions: 'methodRegions',
  detail: 'methodDetail',
  output: 'methodOutput',
} as const satisfies Record<(typeof METHOD.steps)[number][0], Key>;

export class Facade {
  readonly el: HTMLElement;
  readonly drop: HTMLButtonElement;
  private readonly message: HTMLElement;
  private readonly picker: SizePicker;
  private readonly upscaleBtn: HTMLButtonElement;
  private readonly sampleBtns: HTMLButtonElement[];
  private readonly author: HTMLAnchorElement;
  private readonly teaser: Slider;
  private readonly teaserImg: HTMLImageElement;
  private readonly before: HTMLCanvasElement;
  private readonly after: HTMLCanvasElement;
  private readonly labelL: HTMLElement;
  private readonly labelR: HTMLElement;
  private readonly insets: HTMLElement;
  private readonly captions: { el: HTMLElement; label: { zh: string; en: string } }[] = [];
  private readonly credits: HTMLElement;
  private ready = false;
  private disabledReason: Key | null = null;

  constructor(store: SizeStore, actions: FacadeActions) {
    const [w, hh] = TEASER.source.size;
    const big = { width: w * SCALE, height: hh * SCALE, 'aria-hidden': 'true' };
    this.teaserImg = h('img', {
      class: 'teaser-in',
      alt: '',
      src: TEASER.url,
      width: w,
      height: hh,
      draggable: 'false',
    });
    this.before = h('canvas', big);
    this.after = h('canvas', big);
    this.labelL = h('span', { class: 'tag l' });
    this.labelR = h('span', { class: 'tag r' });
    const marks = TEASER.insets.map((v) => {
      const box = h('i', { class: 'box' });
      placeBox(box, v, [w * SCALE, hh * SCALE]);
      return box;
    });
    this.teaser = new Slider(
      this.before,
      this.after,
      'dragLine',
      ...marks,
      this.labelL,
      this.labelR,
    );
    // The input shows until the result is there, and instead of it where it cannot be made.
    this.teaser.el.prepend(this.teaserImg);
    this.teaserImg.addEventListener('load', () => this.relabel());
    this.insets = h(
      'div',
      { class: 'insets', 'aria-hidden': 'true' },
      ...TEASER.insets.map(([, , zw, zh]) =>
        h(
          'div',
          { class: 'inset' },
          h('canvas', { width: zw, height: zh }),
          h('canvas', { width: zw, height: zh }),
          tx('span', 'bicubic'),
          tx('span', 'ours'),
        ),
      ),
    );

    this.drop = h(
      'button',
      { type: 'button', class: 'drop' },
      tx('span', 'dropTitle'),
      tx('span', 'dropOr', { class: 'or' }),
      tx('span', 'dropClick'),
      tx('small', 'dropHint'),
    );
    this.drop.addEventListener('click', actions.pickFile);
    this.sampleBtns = EXAMPLES.map((s) => {
      const b = h(
        'button',
        { type: 'button', 'data-title': s.key },
        h('img', {
          src: `figures/${s.name.replace(/\.png$/, '.webp')}`,
          'data-alt': s.key,
          width: 96,
          height: 64,
          loading: 'lazy',
        }),
      );
      b.addEventListener('click', () => actions.sample(s));
      return b;
    });
    this.picker = new SizePicker(store, actions.upscale, true);
    this.upscaleBtn = tx('button', 'upscale', { type: 'button', class: 'go' });
    this.upscaleBtn.addEventListener('click', actions.upscale);
    this.message = h('p', { class: 'demo-msg', role: 'alert', hidden: true });

    const langBtn = tx('button', 'otherLang', { type: 'button', class: 'lang link' });
    langBtn.addEventListener('click', actions.toggleLang);
    this.author = h('a', { text: AUTHOR.name });
    this.credits = h('p');
    const section = (id: string, cls: string, title: Key | 'BibTeX', ...body: Node[]) =>
      h(
        'section',
        { id, class: `section ${cls}` },
        h(
          'div',
          { class: 'container' },
          title === 'BibTeX' ? h('h2', { class: 'left', text: title }) : tx('h2', title),
          ...body,
        ),
      );

    this.el = h(
      'div',
      { class: 'page' },
      h('div', { class: 'topbar' }, langBtn),
      h(
        'header',
        { class: 'hero' },
        h(
          'div',
          { class: 'container' },
          tx('h1', 'title'),
          tx('p', 'subtitle', { class: 'subtitle' }),
          h('p', { class: 'authors' }, this.author),
          h(
            'nav',
            { class: 'links' },
            h('a', { class: 'button', href: '#demo' }, icon('demo'), tx('span', 'navDemo')),
            h('a', { class: 'button', href: REPOSITORY }, icon('code'), tx('span', 'navCode')),
          ),
        ),
      ),
      h(
        'section',
        { class: 'teaser' },
        h(
          'div',
          { class: 'container' },
          this.teaser.el,
          this.insets,
          h('h2', { class: 'lead' }, tx('b', 'name'), tx('span', 'lead')),
        ),
      ),
      section('abstract', 'narrow', 'abstract', tx('p', 'abstractText', { class: 'prose' })),
      section(
        'method',
        'tight',
        'method',
        h(
          'div',
          { class: 'pipeline' },
          ...METHOD.steps.flatMap(([name], i) => [
            ...(i ? [h('span', { class: 'arrow', text: '→', 'aria-hidden': 'true' })] : []),
            h(
              'figure',
              {},
              h('img', {
                src: `figures/method-${name}.webp`,
                alt: '',
                width: METHOD.crop[2],
                height: METHOD.crop[3],
                loading: 'lazy',
              }),
              tx('figcaption', METHOD_CAPTIONS[name]),
            ),
          ]),
        ),
        tx('p', 'methodText', { class: 'prose narrow' }),
      ),
      section(
        'results',
        'band',
        'compare',
        tx('p', 'compareText', { class: 'intro' }),
        h('div', { class: 'results' }, ...COMPARISONS.map((c) => this.comparison(c))),
      ),
      section(
        'demo',
        'narrow',
        'demo',
        h(
          'div',
          { class: 'demo' },
          this.drop,
          h(
            'div',
            { class: 'demo-row' },
            tx('span', 'outputSize', { class: 'row-label' }),
            this.picker.el,
            this.upscaleBtn,
          ),
          this.message,
          h('div', { class: 'samples' }, tx('span', 'samples'), h('div', {}, ...this.sampleBtns)),
        ),
      ),
      section('bibtex', 'narrow tight', 'BibTeX', h('pre', {}, h('code', { text: BIBTEX }))),
      h(
        'footer',
        { class: 'footer' },
        h(
          'p',
          {},
          tx('span', 'layoutBefore'),
          h('a', { href: 'https://nerfies.github.io/', text: 'Nerfies' }),
          tx('span', 'layoutAfter'),
        ),
        this.credits,
      ),
    );
  }

  /** One comparison: bicubic and ours, the input in a corner with the crop marked on it. */
  private comparison(c: (typeof COMPARISONS)[number]): HTMLElement {
    const [w, hh] = c.source.size;
    const [, , cw, ch] = c.crop;
    const img = (part: string, width: number, height: number) =>
      h('img', {
        src: `figures/${c.name}-${part}.webp`,
        alt: '',
        width,
        height,
        loading: 'lazy',
        draggable: 'false',
      });
    const box = h('i', { class: 'box' });
    placeBox(box, c.crop, [w * SCALE, hh * SCALE]);
    const slider = new Slider(
      img('bicubic', cw, ch),
      img('ours', cw, ch),
      'dragLine',
      h('span', { class: 'thumb' }, img('input', w, hh), box),
      tx('span', 'bicubic', { class: 'tag l' }),
      tx('span', 'ours', { class: 'tag r' }),
    );
    const label = h('span');
    this.captions.push({ el: label, label: c.label });
    return h(
      'figure',
      { 'data-name': c.name },
      slider.el,
      h('figcaption', {}, label, h('small', { 'data-t': 'inputSize', 'data-w': w, 'data-h': hh })),
    );
  }

  /**
   * Render Figure 1 with the real upscaler, next to bicubic interpolation of the same input. Gives
   * way while `taken`: the upscaler holds one picture at a time. Without a result, Figure 1 is the
   * input alone.
   */
  async renderTeaser(engine: EngineHost, taken: () => boolean): Promise<void> {
    try {
      // The page first: getting the shaders ready keeps the GPU from painting it.
      await nextFrame();
      await nextFrame();
      const [img] = await Promise.all([loadSample(TEASER.url), engine.warmUp()]);
      while (!(await this.upscaleTeaser(engine, img, taken)));
      engine.get().prepareDeep();
    } catch {
      this.insets.hidden = true;
      this.teaser.el.hidden = !this.teaserImg.naturalWidth;
    }
  }

  /** False if someone else needed the upscaler before it was done. */
  private async upscaleTeaser(
    engine: EngineHost,
    img: Pixels,
    taken: () => boolean,
  ): Promise<boolean> {
    while (taken()) await new Promise((r) => setTimeout(r, 300));
    const source = prepareSource(img);
    const W = img.width * SCALE;
    const ctx = this.after.getContext('2d');
    if (!ctx) throw new Error('no 2d canvas');
    try {
      await engine.persist(async () => {
        await engine.hold(source, source).readBands({ scale: SCALE, seed: 1 }, (y, rows, rgba) => {
          ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), W, rows), 0, y);
        });
      });
    } catch (e) {
      if (e instanceof Superseded) return false;
      throw e;
    }
    const b = bicubic(img, SCALE);
    this.before.getContext('2d')?.putImageData(new ImageData(b.data, b.width, b.height), 0, 0);
    this.ready = true;
    this.teaser.el.classList.add('ready');
    this.relabel();
    // The parts below, cut from both.
    [...this.insets.children].forEach((inset, i) => {
      const [x, y, w, h] = TEASER.insets[i];
      inset.querySelectorAll('canvas').forEach((c, j) => {
        c.getContext('2d')?.drawImage(j ? this.after : this.before, x, y, w, h, 0, 0, w, h);
      });
    });
    return true;
  }

  /** The demo cannot run here: say why in the demo box and turn its controls off. */
  disable(reason: Key): void {
    this.disabledReason = reason;
    this.insets.hidden = true;
    this.drop.disabled = true;
    this.upscaleBtn.disabled = true;
    for (const b of this.sampleBtns) b.disabled = true;
    this.say(t(reason));
  }

  say(text: string | null, plain = false): void {
    this.message.classList.toggle('plain', plain);
    this.message.hidden = !text;
    this.message.textContent = text ?? '';
  }

  /** Bring what the demo box says into view. */
  showMessage(): void {
    this.message.scrollIntoView({ block: 'center' });
  }

  setDragging(on: boolean): void {
    this.drop.classList.toggle('active', on);
  }

  relabel(): void {
    const lang = getLang();
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-t]'))
      el.textContent = t(el.dataset.t as Key, { w: el.dataset.w ?? '', h: el.dataset.h ?? '' });
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-label]'))
      el.setAttribute('aria-label', t(el.dataset.label as Key));
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-alt]'))
      el.setAttribute('alt', t(el.dataset.alt as Key));
    for (const el of this.el.querySelectorAll<HTMLElement>('[data-title]'))
      el.title = t(el.dataset.title as Key);
    for (const { el, label } of this.captions) el.textContent = label[lang];
    this.author.href = AUTHOR.page[lang];
    const [w, hh] = TEASER.source.size;
    this.labelL.textContent = this.ready
      ? t('bicubic')
      : this.teaserImg.naturalWidth
        ? t('inputSize', { w, h: hh })
        : '';
    this.labelR.textContent = t('oursScale', { s: SCALE });
    this.labelR.hidden = !this.ready;
    const people = credits();
    const licenses = new Set(people.map((p) => p.license));
    this.credits.textContent = t('credits', {
      names: people.map((p) => p.author).join(t('listSep')),
      license: [...licenses].join(t('listSep')),
    });
    if (this.disabledReason) this.say(t(this.disabledReason));
    this.picker.sync();
  }
}

interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** A bundled sample's pixels. */
async function loadSample(url: string): Promise<Pixels> {
  const bmp = await createImageBitmap(await fetchFile(url));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2d canvas');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { width: c.width, height: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data };
}
