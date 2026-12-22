// What a very large picture costs: opens a 4096 x 4096 PNG, upscales it 4x and saves it, and
// reports the longest main-thread task and the peak memory of the browser's processes in each
// phase (Windows only: memory comes from its performance counters).
//   node scripts/bench-large.ts [side] [out.json] [phone]
// With `phone`, in a window the size of one, used with fingers: the limits for phones apply.

import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const side = Number(process.argv[2] ?? 4096);
const phone = process.argv[4] === 'phone';
const MB = 2 ** 20;

type Memory = Record<string, number>;

/**
 * A few times a second: megabytes of private memory of the browser's processes, by the kind of
 * process, and of shared graphics memory (what an integrated GPU uses) as `graphics`.
 */
function watchMemory(profile: string, onSample: (m: Memory) => void) {
  const script = `
$n = 0
while ($true) {
  if ($n++ % 12 -eq 0) {
    $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CommandLine
    $ids = @($all | Where-Object { $_.CommandLine -like '*${profile}*' -and $_.CommandLine -notlike '*--type=*' -and $_.ProcessId -ne $PID } | ForEach-Object { $_.ProcessId })
    do { $c = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) } while ($ids.Count -gt $c)
    $kind = @{}
    foreach ($p in $all) { if ($ids -contains $p.ProcessId) { $kind[[int]$p.ProcessId] = if ($p.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'browser' } } }
    $cat = New-Object System.Diagnostics.PerformanceCounterCategory 'GPU Process Memory'
  }
  $sum = @{}
  foreach ($p in (Get-Process -Id $ids -ErrorAction SilentlyContinue)) { $sum[$kind[$p.Id]] += $p.PrivateMemorySize64 }
  try {
    $data = $cat.ReadCategory()['Shared Usage']
    foreach ($k in $data.Keys) { if ($k -match '^pid_(\\d+)_' -and $ids -contains [int]$Matches[1]) { $sum['graphics'] += $data[$k].RawValue } }
  } catch {}
  [Console]::Out.WriteLine((($sum.GetEnumerator() | ForEach-Object { "$($_.Key)=$([math]::Round($_.Value / 1MB))" }) -join ' '))
  Start-Sleep -Milliseconds 150
}`;
  const child: ChildProcess = spawn('powershell', ['-NoProfile', '-Command', script], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let rest = '';
  child.stdout?.on('data', (d: Buffer) => {
    rest += d.toString();
    const lines = rest.split(/\r?\n/);
    rest = lines.pop() ?? '';
    for (const l of lines) {
      const pairs = l.split(' ').map((kv) => kv.split('='));
      if (pairs[0].length === 2)
        onSample(Object.fromEntries(pairs.map(([k, v]) => [k, Number(v)])));
    }
  });
  return () => child.kill();
}

const port = 42_000 + Math.floor(Math.random() * 8_000);
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true, watch: null },
  logLevel: 'error',
});
await server.listen();
// A profile on disk, as people have: private windows keep "files" in memory.
const profile = mkdtempSync(join(tmpdir(), 'large-'));
const context = await chromium.launchPersistentContext(profile, {
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  locale: 'zh-CN',
  acceptDownloads: true,
  ...(phone
    ? {
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      }
    : { viewport: { width: 1440, height: 900 } }),
});
const report: Record<string, unknown> = { side, phone, freeMemMB: Math.round(freemem() / MB) };
const peak: Memory = {};
const stop = watchMemory(basename(profile), (m) => {
  const { graphics = 0, ...own } = m;
  const all = { ...own, processes: Object.values(own).reduce((a, b) => a + b, 0), graphics };
  for (const [k, v] of Object.entries(all)) peak[k] = Math.max(peak[k] ?? 0, v);
});
try {
  const page = await context.newPage();
  // A photograph-like picture of the asked size: the sample enlarged, with grain of its own.
  await page.goto(`http://127.0.0.1:${port}/samples/akihabara.png`);
  const [made] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(async (side) => {
      const img = document.querySelector('img') as HTMLImageElement;
      const c = new OffscreenCanvas(side, side);
      const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0, 212, 212, 0, 0, side, side);
      const d = ctx.getImageData(0, 0, side, side);
      let s = 1;
      for (let i = 0; i < d.data.length; i += 4) {
        s = (Math.imul(s, 1103515245) + 12345) | 0;
        const n = ((s >>> 16) & 15) - 8;
        for (let k = 0; k < 3; k++) d.data[i + k] += n;
      }
      ctx.putImageData(d, 0, 0);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await c.convertToBlob({ type: 'image/png' }));
      a.download = 'large.png';
      a.click();
    }, side),
  ]);
  mkdirSync('out', { recursive: true });
  await made.saveAs(`out/large-${side}.png`);

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForSelector('.cmp.ready', { timeout: 60_000 });
  await page.evaluate(() => {
    const w = window as unknown as { __long: number[] };
    w.__long = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__long.push(Math.round(e.duration));
    }).observe({ entryTypes: ['longtask'] });
  });
  await page.waitForTimeout(1500);
  const phase = async (name: string, action: () => Promise<void>) => {
    for (const k of Object.keys(peak)) delete peak[k];
    await page.evaluate(() => {
      (window as unknown as { __long: number[] }).__long.length = 0;
    });
    const t0 = performance.now();
    await action();
    const ms = Math.round(performance.now() - t0);
    await page.waitForTimeout(700);
    const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
    report[name] = {
      ms,
      longestTask: Math.max(0, ...long),
      longTasks: long.length,
      peakMB: { ...peak },
    };
    console.log(name, JSON.stringify(report[name]));
  };
  await phase('idle', () => page.waitForTimeout(1500));
  await phase('open and upscale', async () => {
    await page.locator('input[type=file]').setInputFiles(`out/large-${side}.png`);
    await page.waitForSelector('.viewer[data-diff]', { timeout: 300_000 });
  });
  report.shown = await page.locator('.info').innerText();
  await phase('zoom in', async () => {
    await page.mouse.move(phone ? 190 : 400, 300);
    for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -100);
    await page.waitForTimeout(800);
  });
  await phase('save', async () => {
    const [d] = await Promise.all([
      page.waitForEvent('download', { timeout: 600_000 }),
      page.locator('.chip[data-k="save"]').click(),
    ]);
    const path = `out/large-result.png`;
    await d.saveAs(path);
    report.savedMB = Math.round(statSync(path).size / MB);
    report.savedAs = d.suggestedFilename();
  });
} finally {
  stop();
  await context.close();
  await server.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
const text = `${JSON.stringify(report, null, 2)}\n`;
if (process.argv[3]) writeFileSync(process.argv[3], text);
console.log(text);
