// Pictures for judging a change by eye: the same inputs, the same guess, before and after.
//   node scripts/compare.ts shoot <label> [folder or file ...]   render into out/compare/<label>/
//   node scripts/compare.ts pair <labelA> <labelB>               side by side into out/compare/
// The two bundled samples, a colour ramp and a screenful of text are always included; more inputs
// are named on the command line. "zoom" pictures are the viewer itself, deeper and deeper at one
// spot. Uses the dev server and a Chromium on the real GPU.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { type Browser, chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';

const OUT = 'out/compare';
/** Depths of the zoom series, in percent of the result's own pixels. */
const DEPTHS = [100, 400, 1600, 6400, 10_000, 1_000_000];
/** Where to dive: input file name, and the spot as a fraction of the picture. */
const DIVES: [string, number, number][] = [
  ['akihabara', 0.425, 0.13],
  ['akihabara', 0.25, 0.62],
  ['akihabara-mosaic', 0.7, 0.2],
  ['portrait', 0.5, 0.42],
  ['ramp', 0.5, 0.5],
];

interface Hooks {
  adlibsr: {
    engine: import('../src/app/engine.ts').EngineHost;
    viewer: {
      cam: { zoom: number; cx: number; cy: number };
      fitted: boolean;
      loupe: { on: boolean };
      update(): void;
      result: { plan: { scale: number } } | null;
    };
  };
}

const launch = (): Promise<Browser> =>
  chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });

const listed = (path: string): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
        .map((f) => join(path, f))
    : [path];

/** Inputs made here: what must stay clean. */
async function madeInputs(page: Page): Promise<[string, Buffer][]> {
  const urls = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 212;
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 320, 212);
    g.addColorStop(0, '#274b7a');
    g.addColorStop(0.5, '#c9a27e');
    g.addColorStop(1, '#f3ead9');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 320, 212);
    const ramp = c.toDataURL('image/png');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 320, 212);
    ctx.fillStyle = '#24292f';
    ctx.font = '13px "Microsoft YaHei", sans-serif';
    const lines = [
      '文件  编辑  查看  帮助',
      '周三下午三点开会，会议室 B204。',
      'The quick brown fox jumps over 12 dogs.',
      '请在 12 月 20 日前提交报销单，',
      '发票抬头写公司全称，税号见附件。',
      'npm run build && npm test -- --run',
    ];
    for (const [i, l] of lines.entries()) ctx.fillText(l, 12, 26 + i * 25);
    ctx.fillStyle = '#0969da';
    ctx.fillRect(12, 172, 84, 26);
    ctx.fillStyle = '#fff';
    ctx.fillText('保存更改', 28, 190);
    return { ramp, text: c.toDataURL('image/png') };
  });
  return Object.entries(urls).map(([k, u]) => [k, Buffer.from(u.split(',')[1], 'base64')]);
}

async function shoot(label: string, extra: string[]): Promise<void> {
  const dir = join(OUT, label);
  mkdirSync(dir, { recursive: true });
  const port = 42_000 + Math.floor(Math.random() * 8_000);
  const server = await createServer({
    server: { host: '127.0.0.1', port, strictPort: true, watch: null },
    logLevel: 'error',
  });
  await server.listen();
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    page.on('pageerror', (e) => console.error('page error:', e.message));
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForSelector('.cmp.ready', { timeout: 60_000 });
    const files = ['public/samples', ...extra].flatMap(listed);
    const inputs: [string, Buffer][] = [
      ...files.map((f): [string, Buffer] => [basename(f, extname(f)), readFileSync(f)]),
      ...(await madeInputs(page)),
    ];
    for (const [name, buffer] of inputs) {
      await page
        .locator('input[type=file]')
        .setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer });
      await page.waitForFunction(
        (n) => {
          const v = (window as unknown as Hooks).adlibsr.viewer as unknown as {
            pic: { name: string } | null;
            result: unknown;
            busy: boolean;
          };
          return v.pic?.name === n && v.result && !v.busy;
        },
        `${name}.png`,
        { timeout: 60_000 },
      );
      const [d] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('.chip[data-k="save"]').click(),
      ]);
      await d.saveAs(join(dir, `${name}.png`));
      for (const [i, [, fx, fy]] of DIVES.entries()) {
        if (DIVES[i][0] !== name) continue;
        for (const depth of DEPTHS) {
          await page.evaluate(
            ({ depth, fx, fy }) => {
              const { viewer } = (window as unknown as Hooks).adlibsr;
              const pic = (
                viewer as unknown as { pic: { source: { width: number; height: number } } }
              ).pic;
              for (const el of document.querySelectorAll<HTMLElement>('.hud, .viewer-say'))
                el.style.visibility = 'hidden';
              viewer.loupe.on = false;
              viewer.fitted = false;
              viewer.cam = {
                zoom: ((viewer.result?.plan.scale ?? 4) * depth) / 100,
                cx: pic.source.width * fx,
                cy: pic.source.height * fy,
              };
              viewer.update();
            },
            { depth, fx, fy },
          );
          await page.waitForTimeout(600);
          await page.screenshot({ path: join(dir, `${name}-zoom${i}-${depth}.png`) });
        }
        await page.evaluate(() => {
          for (const el of document.querySelectorAll<HTMLElement>('.hud, .viewer-say'))
            el.style.visibility = '';
        });
      }
      console.log(name);
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

/** Both versions of every picture next to each other; large ones cropped to the middle. */
async function pair(a: string, b: string): Promise<void> {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    for (const f of readdirSync(join(OUT, b)).filter((f) => f.endsWith('.png'))) {
      if (!existsSync(join(OUT, a, f))) continue;
      const [ua, ub] = [a, b].map(
        (l) => `data:image/png;base64,${readFileSync(join(OUT, l, f)).toString('base64')}`,
      );
      const url = await page.evaluate(
        async ({ ua, ub, a, b }) => {
          const [ia, ib] = await Promise.all(
            [ua, ub].map(async (u) => createImageBitmap(await (await fetch(u)).blob())),
          );
          const w = Math.min(1280, ia.width);
          const h = Math.min(900, ia.height);
          const c = document.createElement('canvas');
          c.width = 2 * w + 12;
          c.height = h + 28;
          const ctx = c.getContext('2d') as CanvasRenderingContext2D;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.fillStyle = '#000';
          ctx.font = '16px sans-serif';
          [ia, ib].forEach((im, i) => {
            const x = i * (w + 12);
            const sx = Math.floor((im.width - w) / 2);
            const sy = Math.floor((im.height - h) / 2);
            ctx.drawImage(im, sx, sy, w, h, x, 28, w, h);
            ctx.fillText(i ? b : a, x + 4, 20);
          });
          return c.toDataURL('image/png');
        },
        { ua, ub, a, b },
      );
      writeFileSync(join(OUT, f), Buffer.from(url.split(',')[1], 'base64'));
    }
  } finally {
    await browser.close();
  }
}

const [mode, ...args] = process.argv.slice(2);
if (mode === 'shoot' && args.length >= 1) await shoot(args[0], args.slice(1));
else if (mode === 'pair' && args.length === 2) await pair(args[0], args[1]);
else {
  console.error('usage: compare.ts shoot <label> [inputs ...] | pair <labelA> <labelB>');
  process.exitCode = 2;
}
