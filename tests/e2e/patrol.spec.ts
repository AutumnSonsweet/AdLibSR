// Layout patrol: the page and the viewer at several window sizes, Chinese and English, light and
// dark system settings (the page is light either way, the viewer dark). Measures what screenshots
// only suggest: overflow, centring, columns, overlaps, and whether anything moves when a button is
// pressed or a line dragged. Slow, so it runs only when asked: ADLIBSR_PATROL=1.

import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

test.skip(!process.env.ADLIBSR_PATROL, 'set ADLIBSR_PATROL=1 to run the layout patrol');

/** Each in Chinese and in English. */
const SIZES: [number, number][] = [
  [1440, 900],
  [1280, 600],
  [768, 1024],
  [390, 844],
  [360, 640],
];
/** Windows at 125% and 150% system scaling on a 1920 x 1080 screen. */
const SCALED: [number, number, number][] = [
  [1536, 730, 1.25],
  [1280, 585, 1.5],
];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const rect = (page: Page, sel: string): Promise<Box | null> =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el || (el as HTMLElement).hidden) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }, sel);

const rects = (page: Page, sel: string): Promise<Box[]> =>
  page.evaluate(
    (s) =>
      [...document.querySelectorAll(s)]
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        }),
    sel,
  );

/** Like rects(), in page coordinates, so scrolling does not count as moving. */
const pageRects = (page: Page, sel: string): Promise<Box[]> =>
  page.evaluate(
    (s) =>
      [...document.querySelectorAll(s)]
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height };
        }),
    sel,
  );

const overlap = (a: Box | null, b: Box | null): number =>
  a && b
    ? Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
      Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
    : 0;

const moved = (a: Box[], b: Box[]): number =>
  a.length !== b.length
    ? Number.POSITIVE_INFINITY
    : Math.max(
        0,
        ...a.map((r, i) =>
          Math.max(
            Math.abs(r.x - b[i].x),
            Math.abs(r.y - b[i].y),
            Math.abs(r.w - b[i].w),
            Math.abs(r.h - b[i].h),
          ),
        ),
      );

/** Elements sticking out of the window sideways (outside scrolling boxes). */
const outside = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const W = document.documentElement.clientWidth;
    /** Inside a box that scrolls sideways (BibTeX on a phone), as on the Nerfies page. */
    const scrolled = (el: HTMLElement) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement)
        if (['auto', 'scroll'].includes(getComputedStyle(p).overflowX)) return true;
      return false;
    };
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.offsetParent === null || el.closest('.viewer[hidden]') || scrolled(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > W + 0.5 || r.left < -0.5))
        out.push(
          `${el.tagName.toLowerCase()}.${el.className} ${r.left.toFixed(1)}..${r.right.toFixed(1)}`,
        );
    }
    return out;
  });

/** Bounding box of the picture on the viewer's stage, from a screenshot, HUD masked out. */
async function pictureBox(page: Page): Promise<Box | null> {
  const png = await page.screenshot();
  const masks = await rects(page, '.viewer .top, .viewer .dock, .viewer .info, .viewer .corner');
  return page.evaluate(
    async ({ b64, masks }) => {
      // (The page's content policy allows no fetch of data: URLs.)
      const blob = new Blob([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))]);
      const bmp = await createImageBitmap(blob);
      // (Not OffscreenCanvas: Playwright's WebKit on Windows has none.)
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(bmp, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
      const k = width / window.innerWidth;
      const masked = (x: number, y: number) =>
        masks.some(
          (m) =>
            x >= m.x * k - 2 &&
            x <= (m.x + m.w) * k + 2 &&
            y >= m.y * k - 2 &&
            y <= (m.y + m.h) * k + 2,
        );
      let x0 = width;
      let y0 = height;
      let x1 = -1;
      let y1 = -1;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const p = (y * width + x) * 4;
          if (Math.abs(data[p] - 12) + Math.abs(data[p + 1] - 12) + Math.abs(data[p + 2] - 13) < 10)
            continue;
          if (masked(x, y)) continue;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      return x1 < 0 ? null : { x: x0 / k, y: y0 / k, w: (x1 + 1 - x0) / k, h: (y1 + 1 - y0) / k };
    },
    { b64: png.toString('base64'), masks },
  );
}

interface Case {
  w: number;
  h: number;
  scheme: 'light' | 'dark';
  lang: 'zh' | 'en';
  dpr: number;
}

const cases: Case[] = [
  ...SIZES.flatMap(([w, h]) =>
    (['zh', 'en'] as const).map((lang): Case => ({ w, h, scheme: 'light', lang, dpr: 1 })),
  ),
  { w: 1280, h: 720, scheme: 'dark', lang: 'zh', dpr: 1 },
  { w: 390, h: 844, scheme: 'dark', lang: 'zh', dpr: 1 },
  { w: 844, h: 390, scheme: 'light', lang: 'zh', dpr: 1 },
  { w: 844, h: 390, scheme: 'light', lang: 'en', dpr: 1 },
  ...SCALED.map(([w, h, dpr]): Case => ({ w, h, scheme: 'light', lang: 'zh', dpr })),
];

/** The page's measures, after the Nerfies page the layout was chosen from. */
const metrics = (vw: number) =>
  vw > 768
    ? { h1: 48, h2: 32, pad: 24, sectionTop: 48, text: Math.min(768, vw - 48) }
    : { h1: 36, h2: 28, pad: 16, sectionTop: 32, text: vw - 32 };

for (const c of cases) {
  const scaled = c.dpr === 1 ? '' : ` at ${c.dpr * 100}%`;
  test(`${c.w}x${c.h} ${c.scheme} ${c.lang}${scaled}`, async ({ browser }, info) => {
    const dir = `test-results/patrol/${info.project.name}`;
    mkdirSync(dir, { recursive: true });
    const tag = `${c.w}x${c.h}-${c.scheme}-${c.lang}${c.dpr === 1 ? '' : `-${c.dpr}x`}`;
    const ctx = await browser.newContext({
      viewport: { width: c.w, height: c.h },
      deviceScaleFactor: c.dpr,
      // Phones and tablets are used with fingers.
      hasTouch: Math.min(c.w, c.h) <= 480 || c.w === 820,
      colorScheme: c.scheme,
      locale: c.lang === 'zh' ? 'zh-CN' : 'en-US',
      acceptDownloads: true,
    });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      // In WebKit every screenshot adds a style sheet of Playwright's own, which the content
      // policy refuses. (flow.spec.ts takes none and lets no message pass.)
      const own = info.project.name === 'webkit' && m.text().includes('apply a stylesheet');
      if (m.type() === 'error' && !own) errors.push(m.text());
    });
    await page.goto(`./?lang=${c.lang}`);
    await expect(page.locator('.cmp.ready')).toBeVisible();
    const issues: string[] = [];
    const numbers: Record<string, number | string> = {};
    const vw = c.w;

    // --- the page ---
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    numbers.pageOverflowX = overflow;
    if (overflow > 0) issues.push(`page scrolls sideways by ${overflow}px`);
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    if (background !== 'rgb(255, 255, 255)') issues.push(`page background is ${background}`);
    const centred = [
      'h1',
      '.hero .subtitle',
      '.authors',
      '.links',
      '.teaser .cmp',
      '.insets',
      '.teaser .lead',
      '#abstract h2',
      '#abstract .prose',
      '#method h2',
      '.pipeline',
      '#method .prose',
      '#results h2',
      '#results .intro',
      '.results',
      '#demo h2',
      '.demo',
      '#bibtex pre',
      '.footer',
    ];
    for (const sel of centred) {
      const r = await rect(page, sel);
      if (!r) {
        issues.push(`${sel} is missing`);
        continue;
      }
      const off = r.x + r.w / 2 - vw / 2;
      numbers[`centre ${sel}`] = +off.toFixed(2);
      if (Math.abs(off) > 1) issues.push(`${sel} is ${off.toFixed(1)}px off centre`);
    }
    // Sizes and widths as on the chosen layout.
    const m = metrics(vw);
    const sizes = await page.evaluate(() => ({
      h1: Number.parseFloat(getComputedStyle(document.querySelector('h1') as Element).fontSize),
      h2: Number.parseFloat(
        getComputedStyle(document.querySelector('#abstract h2') as Element).fontSize,
      ),
      text: (document.querySelector('#abstract .prose') as Element).getBoundingClientRect().width,
      sectionTop: ['abstract', 'results', 'demo'].map(
        (id) =>
          (document.querySelector(`#${id} h2`) as Element).getBoundingClientRect().y -
          (document.querySelector(`#${id}`) as Element).getBoundingClientRect().y,
      ),
    }));
    numbers.h1 = sizes.h1;
    numbers.h2 = sizes.h2;
    numbers.textWidth = sizes.text;
    numbers.sectionTop = sizes.sectionTop.join(',');
    if (sizes.h1 !== m.h1) issues.push(`title is ${sizes.h1}px, not ${m.h1}`);
    if (sizes.h2 !== m.h2) issues.push(`headings are ${sizes.h2}px, not ${m.h2}`);
    if (Math.abs(sizes.text - m.text) > 0.5)
      issues.push(`abstract is ${sizes.text}px wide, not ${m.text}`);
    for (const top of sizes.sectionTop)
      if (Math.abs(top - m.sectionTop) > 0.5)
        issues.push(`a section starts ${top}px above its title`);
    for (const o of await outside(page)) issues.push(`sticks out: ${o}`);
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, a, .tag')]
        // (An inline link has no box of its own to be cut off by; Firefox gives it a scroll width.)
        .filter((el) => getComputedStyle(el).display !== 'inline')
        .filter((el) => el.offsetParent !== null && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent ?? ''),
    );
    for (const t of clipped) issues.push(`text cut off: ${t}`);

    // The comparisons: two columns side by side (one on narrow windows), every one the same size.
    const figs = await rects(page, '.results .cmp');
    const cols = [...new Set(figs.map((r) => Math.round(r.x)))];
    numbers.resultColumns = cols.length;
    if (cols.length !== (vw > 768 ? 2 : 1)) issues.push(`comparisons in ${cols.length} columns`);
    const pairs = new Set(figs.map((r) => Math.round(r.y)));
    if (pairs.size !== figs.length / cols.length) issues.push('comparisons out of line');
    const sizesOf = new Set(figs.map((r) => `${r.w.toFixed(1)}x${r.h.toFixed(1)}`));
    if (sizesOf.size !== 1) issues.push(`comparisons of sizes ${[...sizesOf].join(' ')}`);
    for (const inset of await page.locator('.inset').all()) {
      const two = await inset.evaluate((el) =>
        [...el.querySelectorAll('canvas')].map((c) => {
          const r = c.getBoundingClientRect();
          return [r.y, r.width, r.height].map((v) => v.toFixed(1)).join();
        }),
      );
      if (two[0] !== two[1]) issues.push('an inset pair out of line');
    }

    // Every picture there, the lazy ones too.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) {
        window.scrollTo({ top: y, behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLImageElement>('.page img')]
            .filter((img) => !img.complete || img.naturalWidth === 0)
            .map((img) => img.src),
        ),
      )
      .toEqual([]);
    numbers.pictures = await page.locator('.page img').count();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(100);
    await page.screenshot({ path: `${dir}/${tag}-page-full.png`, fullPage: true });

    // Dragging a line moves nothing but the line.
    const still = '.page *:not(.line)';
    for (const [name, sel] of [
      ['teaser', '.teaser .cmp'],
      ['comparison', '.results .cmp'],
    ]) {
      const cmp = page.locator(sel).first();
      await cmp.scrollIntoViewIfNeeded();
      const r0 = await pageRects(page, still);
      const box = await cmp.boundingBox();
      if (!box) throw new Error(`no ${name}`);
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 4 });
      await page.mouse.up();
      numbers[`dragShift ${name}`] = moved(r0, await pageRects(page, still));
      // Back to the middle, for the screenshots.
      await cmp.locator('input').fill('50');
      if ((numbers[`dragShift ${name}`] as number) > 0.5)
        issues.push(`dragging the ${name} moved the page ${numbers[`dragShift ${name}`]}px`);
    }

    // The demo row: items on one centre line where there is room.
    const row = await rects(page, '.demo-row > *');
    const rowTops = new Set(row.map((r) => Math.round(r.y + r.h / 2)));
    numbers.demoRowLines = rowTops.size;
    // Pressing a size or opening the custom panel moves nothing.
    await page.locator('#demo').scrollIntoViewIfNeeded();
    const before = await pageRects(page, '.demo-row > *, .drop, .samples');
    await page.locator('.demo .seg-btn[data-scale="2"]').click();
    await page.locator('.demo .seg-btn[data-scale="custom"]').click();
    await page.screenshot({ path: `${dir}/${tag}-page-custom.png` });
    const after = await pageRects(page, '.demo-row > *, .drop, .samples');
    numbers.demoShift = moved(before, after);
    if (numbers.demoShift > 0.5)
      issues.push(`demo box moved ${numbers.demoShift}px when sizes were pressed`);
    const panel = await rect(page, '.demo .size-panel');
    if (panel && (panel.x < 0 || panel.x + panel.w > vw))
      issues.push('custom size panel sticks out');
    await page.keyboard.press('Escape');
    await page.locator('.demo .seg-btn[data-scale="4"]').click();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.screenshot({ path: `${dir}/${tag}-page.png` });

    // --- the viewer ---
    await page.locator('.samples button').first().click();
    await expect(page.locator('.viewer')).toHaveAttribute('data-diff', /\d/);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/${tag}-viewer.png` });
    const dock = await rect(page, '.dock');
    const top = await rect(page, '.viewer .top');
    const infoBox = await rect(page, '.info');
    const lens = await rect(page, '.lens');
    const chips = await rects(page, '.viewer .top .chip');
    const corner = await rects(page, '.corner .chip');
    if (!dock || !top || !infoBox) throw new Error('viewer controls missing');
    numbers.dockCentre = +(dock.x + dock.w / 2 - vw / 2).toFixed(2);
    if (Math.abs(numbers.dockCentre) > 1) issues.push(`dock ${numbers.dockCentre}px off centre`);
    if (dock.x < 0 || dock.x + dock.w > vw || dock.y + dock.h > c.h)
      issues.push('dock leaves the window');
    numbers.chipRows = new Set(chips.map((r) => Math.round(r.y))).size;
    if (numbers.chipRows > 1) issues.push(`buttons wrap into ${numbers.chipRows} rows`);
    for (const r of chips)
      if (r.x < 0 || r.x + r.w > vw) issues.push('a top button leaves the window');
    numbers.dockRows = new Set(
      (await rects(page, '.dock > *, .dock .seg-btn')).map((r) => Math.round(r.y + r.h / 2)),
    ).size;
    numbers.infoOverDock = overlap(infoBox, dock);
    numbers.infoOverTop = overlap(infoBox, top);
    if (numbers.infoOverDock) issues.push('numbers box overlaps the dock');
    if (numbers.infoOverTop) issues.push('numbers box overlaps the top bar');
    for (const r of corner) {
      if (overlap(infoBox, r) || overlap(dock, r)) issues.push('a corner button overlaps controls');
      if (lens && overlap(lens, r)) issues.push('loupe covers a corner button');
      if (r.x < 0 || r.x + r.w > vw) issues.push('a corner button leaves the window');
    }
    const brand = await rect(page, '.brand');
    for (const r of chips) if (overlap(brand, r)) issues.push('title overlaps a button');
    if (lens) {
      numbers.lensOverDock = overlap(lens, dock);
      numbers.lensOverTop = chips.reduce((s, r) => s + overlap(lens, r), 0);
      if (lens.x < 0 || lens.y < 0 || lens.x + lens.w > vw || lens.y + lens.h > c.h)
        issues.push('loupe leaves the window');
      if (numbers.lensOverDock || numbers.lensOverTop) issues.push('loupe covers controls');
    }

    // The picture sits in the room between the top bar and the dock (or the numbers above it).
    await page.locator('.chip[data-k="loupe"]').click();
    await page.waitForTimeout(200);
    const pic = await pictureBox(page);
    if (!pic) issues.push('no picture on the stage');
    else {
      const roomTop = top.y + top.h;
      const [stacked, beside] = await page.evaluate(() =>
        ['stacked', 'beside'].map((k) => document.querySelector('.viewer')?.classList.contains(k)),
      );
      numbers.numbersBox = beside ? 'beside' : stacked ? 'stacked' : 'corner';
      const roomBottom = stacked && !beside ? infoBox.y : dock.y;
      const roomLeft = beside ? infoBox.x + infoBox.w : 0;
      numbers.pictureCentreX = +(pic.x + pic.w / 2 - (roomLeft + vw) / 2).toFixed(2);
      numbers.pictureCentreY = +(pic.y + pic.h / 2 - (roomTop + roomBottom) / 2).toFixed(2);
      numbers.pictureBox = `${pic.x.toFixed(1)},${pic.y.toFixed(1)} ${pic.w.toFixed(1)}x${pic.h.toFixed(1)}`;
      if (Math.abs(numbers.pictureCentreX) > 1.5)
        issues.push(`picture ${numbers.pictureCentreX}px off centre sideways`);
      if (Math.abs(numbers.pictureCentreY) > 1.5)
        issues.push(`picture ${numbers.pictureCentreY}px off centre in its room`);
      if (pic.y < roomTop - 0.5 || pic.y + pic.h > roomBottom + 0.5)
        issues.push('picture runs under the controls');
    }
    await page.locator('.chip[data-k="loupe"]').click();

    // Nothing moves when "again", a size, or the loupe is pressed.
    const controls = '.dock > *, .dock .seg-btn, .chip, .brand';
    const c0 = await rects(page, controls);
    const i0 = await rect(page, '.info');
    await page.locator('.dock .ghost').click();
    await expect(page.locator('.viewer')).toHaveAttribute('data-guess', '2');
    await expect(page.locator('.viewer')).toHaveAttribute('data-diff', /\d/);
    numbers.shiftAgain = moved(c0, await rects(page, controls));
    const i1 = await rect(page, '.info');
    numbers.infoShiftAgain = i0 && i1 ? moved([i0], [i1]) : -1;
    await page.locator('.dock .seg-btn[data-scale="2"]').click();
    numbers.shiftSize = moved(c0, await rects(page, controls));
    await page.locator('.dock .primary').click();
    await expect(page.locator('.viewer')).toHaveAttribute('data-diff', /\d/);
    numbers.shiftUpscale = moved(c0, await rects(page, controls));
    await page.locator('.chip[data-k="loupe"]').click();
    numbers.shiftLoupe = moved(c0, await rects(page, controls));
    await page.locator('.chip[data-k="loupe"]').click();
    for (const k of ['shiftAgain', 'shiftSize', 'shiftUpscale', 'shiftLoupe'])
      if ((numbers[k] as number) > 0.5) issues.push(`${k}: controls moved ${numbers[k]}px`);
    if ((numbers.infoShiftAgain as number) > 0.5)
      issues.push(`numbers box moved ${numbers.infoShiftAgain}px on "again"`);
    await page.locator('.dock .seg-btn[data-scale="custom"]').click();
    const vpanel = await rect(page, '.dock .size-panel');
    if (vpanel && (vpanel.x < 0 || vpanel.x + vpanel.w > vw || vpanel.y < 0))
      issues.push('viewer size panel leaves the window');
    await page.screenshot({ path: `${dir}/${tag}-viewer-custom.png` });

    for (const e of errors) issues.push(`page error: ${e}`);
    writeFileSync(`${dir}/${tag}.json`, `${JSON.stringify({ issues, numbers }, null, 2)}\n`);
    await ctx.close();
    expect(issues).toEqual([]);
  });
}
