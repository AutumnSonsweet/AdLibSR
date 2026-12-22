// The pictures of the project page, made again from their sources:
//   node scripts/figures.ts
// 1. Downloads each source picture from Wikimedia Commons into out/figures/originals/ (once; the
//    licence is checked against src/ui/figures.ts).
// 2. In a Chromium on the real GPU, through the dev server: makes each low-resolution input, upscales
//    it 4x with seed 1 and by bicubic interpolation, and cuts out the crops (scripts/figures-page.ts).
// 3. Writes public/figures/*.webp, among them street.webp (Figure 1's input, upscaled live by the
//    page); the inputs and the crops as PNG go to out/figures/ for a look.
// Crops and boxes are only in src/ui/figures.ts.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { COMPARISONS, type Source, TEASER } from '../src/ui/figures.ts';

const ORIGINALS = 'out/figures/originals';
/** Width of the copy downloaded: one of the sizes Commons keeps ready. */
const WIDTH = 1920;
const AGENT = { 'User-Agent': 'figure-script/1.0' };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch(), tried again after a pause when the server is busy or the network fails. */
async function fetchRetrying(url: string, tries = 5): Promise<Response> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: AGENT });
      if (r.ok) return r;
      if (i >= tries || (r.status !== 429 && r.status < 500))
        throw new Error(`${r.status} ${r.statusText}: ${url}`);
    } catch (e) {
      if (i >= tries) throw e;
    }
    await sleep(5000 * i);
  }
}

/** File name of a downloaded source: its title, made safe. */
const localName = (s: Pick<Source, 'file'>): string =>
  s.file.replace(/[^A-Za-z0-9.]+/g, '_').replace(/^_+/, '');

/** Download a source unless it is there already; refuse it if Commons says another licence. */
async function download(s: Source): Promise<void> {
  const path = `${ORIGINALS}/${localName(s)}`;
  if (existsSync(path)) return;
  const api = new URL('https://commons.wikimedia.org/w/api.php');
  for (const [k, v] of Object.entries({
    action: 'query',
    format: 'json',
    titles: `File:${s.file}`,
    prop: 'imageinfo',
    iiprop: 'url|size|extmetadata',
    iiurlwidth: String(WIDTH),
    iiextmetadatafilter: 'LicenseShortName|Artist',
  }))
    api.searchParams.set(k, v);
  const query = await (await fetchRetrying(api.href)).json();
  const page = Object.values(query.query.pages)[0] as {
    imageinfo?: {
      thumburl?: string;
      url: string;
      extmetadata: Record<string, { value: string }>;
    }[];
  };
  const info = page.imageinfo?.[0];
  if (!info) throw new Error(`not on Commons: ${s.file}`);
  const license = info.extmetadata.LicenseShortName?.value ?? '';
  const artist = (info.extmetadata.Artist?.value ?? '').replace(/<[^>]+>/g, '').trim();
  if (license !== s.license) throw new Error(`${s.file}: licence is "${license}"`);
  if (!artist.includes(s.author)) throw new Error(`${s.file}: author is "${artist}"`);
  const bytes = await (await fetchRetrying(info.thumburl ?? info.url)).arrayBuffer();
  writeFileSync(path, new Uint8Array(bytes));
  console.log(`downloaded ${s.file} (${bytes.byteLength} bytes)`);
  await sleep(2000);
}

mkdirSync(ORIGINALS, { recursive: true });
const sources = [TEASER.source, ...COMPARISONS.map((c) => c.source)];
for (const s of new Map(sources.map((s) => [s.file, s])).values()) await download(s);
if (process.argv.includes('--download')) process.exit(0);

const port = 42_000 + Math.floor(Math.random() * 8_000);
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true, watch: null },
  logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(0);
  page.on('pageerror', (e) => console.error('page:', e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.error('page:', m.text());
  });
  // A page of the server's own, without the app (it would upscale Figure 1 meanwhile).
  await page.goto(`http://127.0.0.1:${port}/favicon.svg`);
  const originals = Object.fromEntries(
    sources.map((s) => [s.file, `/${ORIGINALS}/${localName(s)}`]),
  );
  const files: Record<string, string> = await page.evaluate(async (originals) => {
    // (Served by the dev server; the path is only known in the page.)
    const module = '/scripts/figures-page.ts';
    const make = (await import(module)) as typeof import('./figures-page.ts');
    return make.allFigures(originals);
  }, originals);
  for (const [path, b64] of Object.entries(files)) {
    const bytes = Buffer.from(b64, 'base64');
    mkdirSync(dirname(path), { recursive: true });
    const changed = !existsSync(path) || !readFileSync(path).equals(bytes);
    writeFileSync(path, bytes);
    console.log(`${changed ? 'wrote' : 'same '} ${path} (${bytes.length} bytes)`);
  }
} finally {
  await browser.close();
  await server.close();
}
