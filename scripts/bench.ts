// Measurements for the record: upscaling time, loupe and pan frame times, consistency, seeds, time
// and detail against bicubic interpolation, and how often frames stall next to a page that does
// nothing.
// Starts its own dev server on a random port and a Chromium on the real GPU, prints JSON.
//   node scripts/bench.ts [out.json]
// Run it when the machine is otherwise quiet; it reports how busy the CPU was.

import { writeFileSync } from 'node:fs';
import { cpus, freemem } from 'node:os';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const RUNS = 15;

function cpuBusy(ms: number): Promise<number> {
  const snap = () =>
    cpus().reduce(
      (a, c) => {
        const t = c.times;
        a.idle += t.idle;
        a.total += t.idle + t.user + t.nice + t.sys + t.irq;
        return a;
      },
      { idle: 0, total: 0 },
    );
  const a = snap();
  return new Promise((r) =>
    setTimeout(() => {
      const b = snap();
      r(1 - (b.idle - a.idle) / (b.total - a.total));
    }, ms),
  );
}

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, median: q(0.5), p95: q(0.95), min: s[0], max: s[s.length - 1] };
};

const port = 42_000 + Math.floor(Math.random() * 8_000);
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true, watch: null },
  logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch({
  args: [
    '--use-angle=d3d11',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--disable-gpu-vsync',
    '--disable-frame-rate-limit',
  ],
});
const out: Record<string, unknown> = {
  date: new Date().toISOString(),
  cpuBusyBefore: await cpuBusy(1000),
  freeMemMB: Math.round(freemem() / 2 ** 20),
};
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForSelector('.cmp.ready', { timeout: 30_000 });

  // --- engine numbers, straight from the upscaler ---
  const engineNumbers = await page.evaluate(async (runs) => {
    const { engine } = (
      window as unknown as { adlibsr: { engine: import('../src/app/engine.ts').EngineHost } }
    ).adlibsr;
    // Served by the dev server; the path is only known in the page.
    const sourceModule = '/src/core/source.ts';
    const { prepareSource } = (await import(
      sourceModule
    )) as typeof import('../src/core/source.ts');
    const up = engine.get();
    const r: Record<string, unknown> = { renderer: up.renderer, maxTexture: up.maxSize };
    const sample = await createImageBitmap(await (await fetch('samples/akihabara.png')).blob());
    const picture = (w: number, h: number) => {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
      ctx.imageSmoothingQuality = 'high';
      // The sample, enlarged to fill: a street of signs at the given size.
      const k = Math.max(w / sample.width, h / sample.height);
      ctx.drawImage(
        sample,
        (w - sample.width * k) / 2,
        (h - sample.height * k) / 2,
        sample.width * k,
        sample.height * k,
      );
      return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
    };
    const timing = async (
      name: string,
      img: { width: number; height: number; data: Uint8ClampedArray },
      scale: number,
    ) => {
      const src = prepareSource(img);
      const key = {};
      const u = engine.hold(key, src);
      u.sync();
      const first = u.measure({ scale, seed: 1 }).ms;
      const again: number[] = [];
      for (let s = 2; s < 2 + runs; s++) again.push(u.measure({ scale, seed: s }).ms);
      const checks = [];
      for (const seed of [1, 2, 3]) checks.push(await u.check({ scale, seed }));
      r[name] = { first, again, checks };
    };
    await timing('512x512 4x', picture(512, 512), 4);
    await timing('1024x1024 4x', picture(1024, 1024), 4);
    const aki = picture(320, 212);
    for (const s of [2, 4, 8]) {
      const u = engine.hold({}, prepareSource(aki));
      r[`akihabara ${s}x check`] = await u.check({ scale: s, seed: 1 });
    }
    // Seeds: the same seed twice, and other seeds.
    const src = prepareSource(aki);
    const key = {};
    const bytes = async (seed: number) => {
      const parts: Uint8Array[] = [];
      await engine.hold(key, src).readBands({ scale: 4, seed }, (_y, _h, rgba) => {
        parts.push(rgba.slice());
      });
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        all.set(p, at);
        at += p.length;
      }
      return all;
    };
    const diff = (a: Uint8Array, b: Uint8Array) => {
      let n = 0;
      let abs = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d =
          Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
        if (d) n++;
        abs += d / 3;
      }
      return { differing: n / (a.length / 4), meanAbs: abs / (a.length / 4) };
    };
    const s1 = await bytes(1);
    r.sameSeed = diff(s1, await bytes(1));
    const others = [];
    for (const s of [2, 3, 4, 5, 6]) others.push(diff(s1, await bytes(s)));
    r.otherSeeds = others;
    const m = await createImageBitmap(await (await fetch('samples/akihabara-mosaic.png')).blob());
    const mc = new OffscreenCanvas(m.width, m.height);
    const mctx = mc.getContext('2d') as OffscreenCanvasRenderingContext2D;
    mctx.drawImage(m, 0, 0);
    const mimg = {
      width: m.width,
      height: m.height,
      data: mctx.getImageData(0, 0, m.width, m.height).data,
    };
    // The sample at 4x, by bicubic interpolation in one shader pass and by us.
    r.table = await (async () => {
      const [w, h] = [aki.width, aki.height];
      const u = engine.hold(key, src);
      const gl = u.gl;
      const tex = (W: number, H: number, data: Uint8Array | null) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
          gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
        return t;
      };
      const prog = gl.createProgram() as WebGLProgram;
      const vertex = `void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }`;
      const fragment = `precision highp float;
uniform highp sampler2D t;
out vec4 o;
vec4 w(float f) { return vec4(((-0.5 * f + 1.0) * f - 0.5) * f, (1.5 * f - 2.5) * f * f + 1.0, ((-1.5 * f + 2.0) * f + 0.5) * f, (0.5 * f - 0.5) * f * f); }
void main() {
  vec2 p = gl_FragCoord.xy / 4.0 - 0.5, f = fract(p);
  vec4 wx = w(f.x), wy = w(f.y);
  vec3 s = vec3(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++)
    s += wx[i] * wy[j] * texelFetch(t, clamp(ivec2(floor(p)) + ivec2(i, j) - 1, ivec2(0), textureSize(t, 0) - 1), 0).rgb;
  o = vec4(clamp(s, 0.0, 1.0), 1.0);
}`;
      for (const [type, text] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ] as const) {
        const sh = gl.createShader(type) as WebGLShader;
        gl.shaderSource(sh, `#version 300 es\n${text}`);
        gl.compileShader(sh);
        gl.attachShader(prog, sh);
      }
      gl.linkProgram(prog);
      const from = tex(w, h, src.data);
      const to = tex(w * 4, h * 4, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
      const one = new Uint8Array(4);
      const times: number[] = [];
      for (let i = 0; i <= runs; i++) {
        const t0 = performance.now();
        gl.useProgram(prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, from);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, w * 4, h * 4);
        gl.scissor(0, 0, w * 4, h * 4);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
        if (i) times.push(performance.now() - t0);
      }
      const bicubic = new Uint8Array(w * h * 64);
      gl.readPixels(0, 0, w * 4, h * 4, gl.RGBA, gl.UNSIGNED_BYTE, bicubic);
      const ours: number[] = [];
      for (let i = 0; i < runs; i++)
        ours.push(engine.hold(key, src).measure({ scale: 4, seed: 1 }).ms);
      // Mean step between neighbouring pixels; mean difference from the input when averaged back.
      const judge = (px: Uint8Array) => {
        const W = w * 4;
        const Y = (i: number) => 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        let steps = 0;
        for (let y = 1; y < h * 4; y++)
          for (let x = 1; x < W; x++) {
            const i = (y * W + x) * 4;
            steps += Math.abs(Y(i) - Y(i - 4)) + Math.abs(Y(i) - Y(i - W * 4));
          }
        let off = 0;
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            for (let k = 0; k < 3; k++) {
              let sum = 0;
              for (let j = 0; j < 16; j++)
                sum += px[((y * 4 + (j >> 2)) * W + x * 4 + (j & 3)) * 4 + k];
              off += Math.abs(Math.round(sum / 16) - aki.data[(y * w + x) * 4 + k]);
            }
        return { steps: steps / (W * h * 8), off: off / (w * h * 3) };
      };
      return { bicubic: { times, ...judge(bicubic) }, ours: { times: ours, ...judge(s1) } };
    })();
    const msrc = prepareSource(mimg);
    r.mosaic = {
      grid: msrc.mosaic,
      check: await engine.hold({}, msrc).check({ scale: 4, seed: 1 }),
    };
    return r;
  }, RUNS);
  out.engine = engineNumbers;

  // --- through the page: the number shown, then frame times while dragging the loupe and panning ---
  await page.locator('.samples button').first().click();
  await page.waitForSelector('.viewer[data-diff]');
  out.shownFirst = await page.locator('.info').innerText();
  // Frame intervals (rAF, vsync off) and the cost of each redraw, the GPU waited for.
  await page.evaluate(() => {
    type V = { draw: () => void };
    const w = window as unknown as {
      adlibsr: { viewer: V; engine: { peek(): { sync(): void } | null } };
      __d: number[];
    };
    w.__d = [];
    const v = w.adlibsr.viewer;
    const draw = v.draw.bind(v);
    v.draw = () => {
      const t0 = performance.now();
      draw();
      w.adlibsr.engine.peek()?.sync();
      w.__d.push(performance.now() - t0);
    };
  });
  const frames = async (action: () => Promise<void>) => {
    await page.evaluate(() => {
      const w = window as unknown as { __f: number[]; __on: boolean; __d: number[] };
      w.__f = [];
      w.__d = [];
      w.__on = true;
      let last = performance.now();
      const tick = (t: number) => {
        w.__f.push(t - last);
        last = t;
        if (w.__on) requestAnimationFrame(tick);
      };
      requestAnimationFrame((t) => {
        last = t;
        requestAnimationFrame(tick);
      });
    });
    await action();
    return page.evaluate(() => {
      const w = window as unknown as { __f: number[]; __on: boolean; __d: number[] };
      w.__on = false;
      return { intervals: w.__f.slice(2), redraws: w.__d };
    });
  };
  const lens = await page.locator('.lens').boundingBox();
  if (!lens) throw new Error('no loupe');
  const loupe = await frames(async () => {
    const x = lens.x + lens.width / 2;
    const y = lens.y + lens.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 0; i < 120; i++) {
      await page.mouse.move(x - 300 * Math.sin(i / 19), y + 120 * Math.sin(i / 11));
    }
    await page.mouse.up();
  });
  out.loupeDrag = { frameMs: stats(loupe.intervals), redrawMs: stats(loupe.redraws) };
  const pan = await frames(async () => {
    // Zoom the view (not the loupe: the wheel over the loupe zooms the loupe) about a point
    // left of the loupe, then drag the view around with the loupe on.
    const at = await page.locator('.lens').boundingBox();
    if (!at) throw new Error('no loupe');
    await page.mouse.move(Math.max(40, at.x - 120), at.y + at.height / 2);
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -100);
    await page.mouse.move(400, 450);
    await page.mouse.down();
    for (let i = 0; i < 120; i++)
      await page.mouse.move(400 + 300 * Math.sin(i / 17), 450 + 150 * Math.sin(i / 13));
    await page.mouse.up();
  });
  out.zoomPan = { frameMs: stats(pan.intervals), redrawMs: stats(pan.redraws) };
  out.shownAfter = await page.locator('.info').innerText();

  // --- zooming in from 100% to 10000% at one spot, then straight back out ---
  for (const dpr of [1, 2]) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: dpr,
      locale: 'zh-CN',
    });
    const p = await ctx.newPage();
    await p.goto(`http://127.0.0.1:${port}/`);
    await p.waitForSelector('.cmp.ready', { timeout: 30_000 });
    await p.locator('.samples button').first().click();
    await p.waitForSelector('.viewer[data-diff]');
    const dive = await p.evaluate(async () => {
      interface V {
        cam: { zoom: number; cx: number; cy: number };
        fitted: boolean;
        result: { plan: { scale: number } };
        draw(): void;
        update(): void;
      }
      const { viewer: v, engine } = (
        window as unknown as { adlibsr: { viewer: V; engine: { peek(): { sync(): void } } } }
      ).adlibsr;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const steps: [number, number][] = [];
      const draw = v.draw.bind(v);
      v.draw = () => {
        const t0 = performance.now();
        draw();
        engine.peek().sync();
        steps.push([Math.round((v.cam.zoom / v.result.plan.scale) * 100), performance.now() - t0]);
      };
      const full = v.result.plan.scale;
      v.fitted = false;
      v.cam = { zoom: full, cx: 136, cy: 27.6 };
      v.update();
      await frame();
      await frame();
      steps.length = 0;
      // The wheel the way a hand turns it: one notch a frame.
      const canvas = document.querySelector('canvas.stage') as HTMLCanvasElement;
      const turn = async (deltaY: number, until: (z: number) => boolean) => {
        for (let last = 0; !until(v.cam.zoom / full) && v.cam.zoom !== last; ) {
          last = v.cam.zoom;
          canvas.dispatchEvent(
            new WheelEvent('wheel', { deltaY, clientX: 700, clientY: 400, cancelable: true }),
          );
          await frame();
          await frame();
        }
      };
      await turn(-60, (z) => z >= 100);
      const inward = steps.splice(0);
      await new Promise((r) => setTimeout(r, 600));
      const settled = steps.splice(0);
      await turn(60, (z) => z <= 1);
      return { inward, settled, outward: steps.splice(0) };
    });
    const steps = (list: [number, number][]) =>
      list.map(([z, ms]) => `${z}%:${ms.toFixed(1)}`).join(' ');
    out[`dive ${dpr}x`] = {
      in: stats(dive.inward.map((s) => s[1])),
      out: stats(dive.outward.map((s) => s[1])),
      settled: dive.settled,
      steps: steps(dive.inward),
      stepsOut: steps(dive.outward),
    };
    await ctx.close();
  }

  // --- stalls: frames longer than 45 ms, here and on a page that only clears a canvas ---
  const WATCH_MS = 30_000;
  const watch = (p: import('@playwright/test').Page, what: 'blank' | 'still' | 'busy') =>
    p.evaluate(
      async ({ ms, what }) => {
        const stage = document.querySelector('canvas.stage');
        const gl =
          what === 'blank' ? document.querySelector('canvas')?.getContext('webgl2') : undefined;
        const gaps: number[] = [];
        const start = performance.now();
        let last = start;
        let n = 0;
        while (last - start < ms) {
          const t = await new Promise<number>((r) => requestAnimationFrame(r));
          if (n++ > 2) gaps.push(t - last);
          last = t;
          gl?.clearColor((n % 60) / 60, 0, 0, 1);
          gl?.clear(gl.COLOR_BUFFER_BIT);
          if (what === 'busy')
            stage?.dispatchEvent(
              new WheelEvent('wheel', {
                deltaY: n % 400 < 200 ? -30 : 30,
                clientX: 700,
                clientY: 400,
                cancelable: true,
              }),
            );
        }
        const long = gaps.filter((g) => g > 45).map(Math.round);
        return { frames: gaps.length, stalls: long.length, longest: Math.max(0, ...long), long };
      },
      { ms: WATCH_MS, what },
    );
  const blank = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await blank.setContent('<canvas width="1440" height="900"></canvas>');
  const stalls: Record<string, unknown> = { 'blank page': await watch(blank, 'blank') };
  await blank.close();
  await page.bringToFront();
  stalls['viewer, left alone'] = await watch(page, 'still');
  stalls['viewer, zooming in and out'] = await watch(page, 'busy');
  stalls.watchedMs = WATCH_MS;
  out.stalls = stalls;
} finally {
  out.cpuBusyAfter = await cpuBusy(1000);
  await browser.close();
  await server.close();
}

// Summaries next to the raw numbers.
const e = out.engine as Record<string, { first: number; again: number[] }>;
out.summary = Object.fromEntries(
  ['512x512 4x', '1024x1024 4x'].map((k) => [k, { first: e[k].first, again: stats(e[k].again) }]),
);
const table = e.table as unknown as Record<string, { times: number[]; steps: number; off: number }>;
out.table = Object.fromEntries(
  Object.entries(table).map(([k, v]) => [
    k,
    { ms: stats(v.times).median, detail: v.steps / table.bicubic.steps, off: v.off },
  ]),
);
const text = `${JSON.stringify(out, null, 2)}\n`;
if (process.argv[2]) writeFileSync(process.argv[2], text);
console.log(text);
