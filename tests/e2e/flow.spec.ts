// The page as a visitor uses it: drop a picture, upscale, guess again, save; files that cannot be
// opened; a browser without WebGL2.

import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { censored, dropFile, pngSize, SAMPLE, test } from './helpers.ts';

test('drop, upscale, again, save', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.cmp.ready')).toBeVisible();
  await page.locator('#demo').scrollIntoViewIfNeeded();
  await dropFile(page, '.drop', SAMPLE, 'akihabara.png', 'image/png');

  const viewer = page.locator('.viewer');
  await expect(viewer).toBeVisible();
  // Which guess is shown, and how far it is from the picture scaled back: on the viewer, not on screen.
  await expect(viewer).toHaveAttribute('data-guess', '1');
  await expect(page.locator('.info .size')).toContainText('320×212 → 1280×848，画面');
  await expect(viewer).toHaveAttribute('data-diff', /^\d+\.\d\d$/);

  // The same size again is another guess, and so is "again".
  await page.locator('.dock .primary').click();
  await expect(viewer).toHaveAttribute('data-guess', '2');
  await page.locator('.dock .ghost').click();
  await expect(viewer).toHaveAttribute('data-guess', '3');
  await expect(viewer).toHaveAttribute('data-diff', /^0\.\d\d$/);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.chip[data-k="save"]').click(),
  ]);
  expect(download.suggestedFilename()).toBe('akihabara_adlibsr_4x_seed3.png');
  const bytes = readFileSync(await download.path());
  expect(pngSize(bytes)).toEqual([1280, 848]);

  // Another size: 2x, and the file says so.
  await page.locator('.dock .seg-btn[data-scale="2"]').click();
  await page.locator('.dock .primary').click();
  await expect(page.locator('.info .size')).toContainText('→ 640×424');
  await expect(viewer).toHaveAttribute('data-guess', '3');

  // Escape closes the viewer, back on the page.
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(page.locator('h1')).toBeVisible();
});

test('a mosaic can be pointed out by hand', async ({ page }) => {
  await page.goto('./');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'street.png', mimeType: 'image/png', buffer: await censored(page) });
  const viewer = page.locator('.viewer');
  await expect(viewer).toHaveAttribute('data-diff', /^0\.\d\d$/);
  const tool = page.getByRole('button', { name: '框选马赛克' });
  const size = page.locator('.block-panel .num');
  await tool.click();
  await expect(page.locator('.viewer-msg')).toHaveText('拖出一个框，圈住马赛克');
  await expect(size).toBeHidden();

  const { width, height } = page.viewportSize() as { width: number; height: number };
  await page.mouse.move(width / 2 - 60, height / 2 - 60);
  await page.mouse.down();
  await page.mouse.move(width / 2 + 60, height / 2 + 60, { steps: 4 });
  await page.mouse.up();
  await expect(size).toHaveText(/^方块 \d+(\.\d)? px$/);
  await expect(viewer).toHaveAttribute('data-diff', /^0\.\d\d$/);
  const block = Math.round(Number(/[\d.]+/.exec((await size.textContent()) ?? '')?.[0]));
  await page.getByRole('button', { name: '方块大 1 像素' }).click();
  await expect(size).toHaveText(`方块 ${block + 1} px`);
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(size).toBeHidden();
  await expect(viewer).toHaveAttribute('data-diff', /^0\.\d\d$/);
  // Escape puts the tool down; the viewer stays.
  await page.keyboard.press('Escape');
  await expect(tool).toHaveAttribute('aria-pressed', 'false');
  await expect(viewer).toBeVisible();
});

test('the slider on Figure 1 splits it where it stands', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.cmp.ready')).toBeVisible();
  const split = () =>
    page.evaluate(() => {
      const of = (s: string) => document.querySelector(s)?.getBoundingClientRect() as DOMRect;
      const line = of('.teaser .line');
      const box = of('.teaser .cmp');
      return (line.x + line.width / 2 - box.x) / box.width;
    });
  expect(await split()).toBeCloseTo(0.5, 2);
  await page.locator('.teaser .cmp input').fill('20');
  expect(await split()).toBeCloseTo(0.2, 2);
});

test('a picture whose extension lies opens with a note', async ({ page }) => {
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles({
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    buffer: SAMPLE,
  });
  await expect(page.locator('.info .note')).toHaveText('扩展名是 .jpg，内容是 PNG，按 PNG 打开。');
  await expect(page.locator('.viewer')).toHaveAttribute('data-guess', '1');
});

test('files that cannot be opened say why in one line', async ({ page }) => {
  await page.goto('./');
  const input = page.locator('input[type=file]');
  const message = page.locator('.demo-msg');
  const cases: [string, Buffer, string][] = [
    ['notes.png', Buffer.from('just some text, not a picture at all'), '这不是图片。'],
    ['empty.png', Buffer.alloc(0), '这个文件是空的。'],
    ['cut.png', SAMPLE.subarray(0, SAMPLE.length - 40), 'PNG 文件不完整，可能没下载完。'],
    ['broken.png', SAMPLE.subarray(0, 20), 'PNG 文件头坏了，打不开。'],
  ];
  for (const [name, buffer, text] of cases) {
    await input.setInputFiles({ name, mimeType: 'image/png', buffer });
    await expect(message).toHaveText(text);
    await expect(page.locator('.viewer')).toBeHidden();
  }
  // A header claiming 40000 x 40000 is refused before anything is decoded.
  const huge = Buffer.from(SAMPLE);
  huge.writeUInt32BE(40_000, 16);
  huge.writeUInt32BE(40_000, 20);
  await input.setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: huge });
  await expect(message).toHaveText(
    '图片太大（40000×40000），打不开。最大 1 亿像素，边长不超过 32768。',
  );
});

test('without WebGL2 the demo says so instead of failing', async ({ browserName, playwright }) => {
  // Chromium and Firefox are started with WebGL turned off; WebKit has no such switch, so there
  // the page is told that the context cannot be made.
  const browser = await playwright[browserName].launch(
    browserName === 'chromium'
      ? { args: ['--disable-webgl', '--disable-3d-apis'] }
      : browserName === 'firefox'
        ? { firefoxUserPrefs: { 'webgl.disabled': true } }
        : {},
  );
  const page = await browser.newPage({ locale: 'zh-CN' });
  if (browserName === 'webkit') {
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        id: string,
        ...rest: unknown[]
      ) {
        if (id === 'webgl2' || id === 'webgl') return null;
        return (get as (...a: unknown[]) => unknown).call(this, id, ...rest);
      } as typeof get;
    });
  }
  await page.goto(test.info().project.use.baseURL ?? '/');
  await expect(page.locator('.demo-msg')).toHaveText(
    '这个浏览器用不了 WebGL2，放大不了。换新版的 Chrome、Edge、Firefox 或 Safari 试试。',
  );
  await expect(page.locator('.drop')).toBeDisabled();
  // Figure 1 still shows the input.
  await expect(page.locator('.teaser-in')).toBeVisible();
  // A file dropped anywhere on the page brings the reason into view, and nothing else.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await dropFile(page, '.hero', SAMPLE, 'akihabara.png', 'image/png');
  await expect(page.locator('.demo-msg')).toBeInViewport();
  await expect(page.locator('.viewer')).toBeHidden();
  await browser.close();
});
