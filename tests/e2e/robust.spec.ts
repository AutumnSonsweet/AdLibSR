// What the page does when something goes wrong or is used in an unexpected order: the graphics
// context going away, a view that was lost, files that cannot be opened, pictures of odd shapes.

import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { pngSize, SAMPLE, still, test } from './helpers.ts';

type Context = WebGL2RenderingContext | null;

/** Take the viewer's graphics context away, and give it back `ms` later or by giveBack(). */
const loseContext = (page: Page, ms?: number): Promise<void> =>
  page.evaluate((ms) => {
    const canvas = document.querySelector('canvas.stage') as HTMLCanvasElement;
    const ext = (canvas.getContext('webgl2') as Context)?.getExtension('WEBGL_lose_context');
    ext?.loseContext();
    const giveBack = () => ext?.restoreContext();
    Object.assign(window, { giveBack });
    if (ms !== undefined) setTimeout(giveBack, ms);
  }, ms);

const giveBack = (page: Page): Promise<void> =>
  page.evaluate(() => (window as unknown as { giveBack: () => void }).giveBack());

/** Open the sample (or another file) in the viewer and wait for the result. */
async function open(page: Page, name = 'akihabara.png', buffer: Buffer = SAMPLE): Promise<void> {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer });
  // (This picture's result, not that of the one before.)
  await expect(page.locator('.info .size')).toContainText(`${pngSize(buffer).join('×')} →`);
  await expect(page.locator('.viewer')).toHaveAttribute('data-diff', /\d/);
}

/** A PNG made in the page: a ramp of colour. */
async function ramp(page: Page, width: number, height: number): Promise<Buffer> {
  const url = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#d0603a');
      g.addColorStop(1, '#4aa0e0');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      return c.toDataURL('image/png');
    },
    [width, height],
  );
  return Buffer.from(url.split(',')[1], 'base64');
}

interface Seen {
  /** Share of the area that is not the stage's own near-black. */
  lit: number;
  /** Where the lit part is, in CSS pixels of the window. */
  box: [x0: number, y0: number, x1: number, y1: number];
}

/** What a part of the window shows. */
async function look(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
): Promise<Seen> {
  await expect(page.locator('.viewer')).toHaveAttribute('data-settled', '');
  const png = await page.screenshot({ clip });
  return page.evaluate(
    async ({ b64, clip }) => {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes]));
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(bmp, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, bmp.width, bmp.height);
      const box: [number, number, number, number] = [width, height, -1, -1];
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - 12) + Math.abs(data[i + 1] - 12) + Math.abs(data[i + 2] - 13) < 12)
          continue;
        n++;
        const x = (i / 4) % width;
        const y = Math.floor(i / 4 / width);
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x + 1);
        box[3] = Math.max(box[3], y + 1);
      }
      return {
        lit: n / (width * height),
        box: [box[0] + clip.x, box[1] + clip.y, box[2] + clip.x, box[3] + clip.y] as typeof box,
      };
    },
    { b64: png.toString('base64'), clip },
  );
}

/** The middle of the stage, clear of the controls. */
const middle = (page: Page) => {
  const { width = 0, height = 0 } = page.viewportSize() ?? {};
  return { x: width / 2 - 200, y: height / 2 - 150, width: 400, height: 260 };
};

test('a lost graphics context comes back with the picture on it', async ({ page }) => {
  await page.goto('./');
  await open(page);
  await page.locator('.chip[data-k="loupe"]').click();
  const before = await still(page, middle(page));
  await loseContext(page);
  await expect(page.locator('.viewer-msg')).toHaveText('显卡重置了，正在恢复。');
  await giveBack(page);
  await expect(page.locator('.viewer-msg')).toBeHidden();
  // The same guess, to the pixel, without anything pressed.
  await expect
    .poll(async () => (await page.screenshot({ clip: middle(page) })).equals(before))
    .toBe(true);
});

test('an upscale interrupted by a lost context is done again', async ({ page }) => {
  await page.goto('./');
  await open(page);
  await page.evaluate(() => {
    (document.querySelector('.dock .ghost') as HTMLButtonElement).click();
  });
  await loseContext(page, 300);
  await expect(page.locator('.viewer')).toHaveAttribute('data-guess', '2');
  await expect(page.locator('.viewer-msg')).toBeHidden();
  expect((await look(page, middle(page))).lit).toBeGreaterThan(0.9);
});

test('a box redrawn as the context is lost is there when it comes back', async ({ page }) => {
  await page.goto('./');
  await open(page);
  await page.getByRole('button', { name: '框选马赛克' }).click();
  const { width = 0, height = 0 } = page.viewportSize() ?? {};
  await page.mouse.move(width / 2 - 60, height / 2 - 60);
  await page.mouse.down();
  await page.mouse.move(width / 2 + 60, height / 2 + 60, { steps: 4 });
  await page.mouse.up();
  const anyway = page.getByRole('button', { name: '仍按马赛克处理' });
  await expect(anyway).toBeVisible();
  await anyway.click();
  await loseContext(page, 300);
  await expect(page.locator('.block-panel .num')).toHaveText(/^方块 \d+ px$/);
  await expect(page.getByRole('button', { name: '再来一次' })).toBeEnabled();
  await expect(page.locator('.viewer-msg')).toBeHidden();
  expect((await look(page, middle(page))).lit).toBeGreaterThan(0.9);
});

test('a save interrupted by a lost context gives the whole picture', async ({ page }) => {
  await page.goto('./');
  await open(page);
  const save = async (during?: () => Promise<void>) => {
    const coming = page.waitForEvent('download');
    await page.locator('.chip[data-k="save"]').click();
    await during?.();
    return readFileSync(await (await coming).path());
  };
  await page.locator('.dock .seg-btn[data-scale="8"]').click();
  await page.locator('.dock .primary').click();
  await expect(page.locator('.info .size')).toContainText('→ 2560×1696');
  await expect(page.locator('.viewer')).toHaveAttribute('data-diff', /\d/);
  const whole = await save();
  const again = await save(async () => {
    await expect(page.locator('.chip[data-k="save"]')).toContainText(/[1-9]\d?%/);
    await loseContext(page, 300);
  });
  expect(again.equals(whole)).toBe(true);
});

test('a width that suits one picture does not leave the next without a result', async ({
  page,
}) => {
  await page.goto('./');
  await open(page);
  await page.locator('.dock .seg-btn[data-scale="custom"]').click();
  await page.locator('.dock .size-w').fill('480');
  await page.keyboard.press('Enter');
  await expect(page.locator('.info .size')).toContainText('→ 480×318');
  await open(page, 'wide.png', await ramp(page, 600, 60));
  await expect(page.locator('.info .size')).toContainText('600×60 → 2400×240');
  await expect(page.locator('.dock .seg-btn[data-scale="4"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('a size chosen on the page is the one the picture comes back at', async ({ page }) => {
  await page.goto('./');
  await open(page);
  await page.keyboard.press('Escape');
  await page.locator('.demo .seg-btn[data-scale="2"]').click();
  await page.locator('.demo .go').click();
  await expect(page.locator('.info .size')).toContainText('→ 640×424');
  // The same size again is the same picture, not another guess.
  await expect(page.locator('.viewer')).toHaveAttribute('data-guess', '1');
  await page.keyboard.press('Escape');
  await page.locator('.demo .go').click();
  await expect(page.locator('.viewer')).toHaveAttribute('data-guess', '1');
});

test('an example that does not come is asked for again', async ({ page }) => {
  // (Refused in the page: a request the browser fails is an error on the console.)
  await page.addInitScript(() => {
    const real = window.fetch;
    const w = window as unknown as { asked: number; refused: number };
    w.asked = 0;
    w.refused = 1;
    window.fetch = (url, init) => {
      if (!String(url).includes('samples/')) return real(url, init);
      if (w.asked++ < w.refused) return Promise.resolve(new Response('', { status: 503 }));
      return real(url, init);
    };
  });
  await page.goto('./');
  await page.locator('.samples button').first().click();
  await expect(page.locator('.viewer')).toHaveAttribute('data-guess', '1');
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    (window as unknown as { refused: number }).refused = 99;
  });
  await page.locator('.samples button').first().click();
  await expect(page.locator('.demo-msg')).toHaveText('示例图下载失败，请检查网络后重试。');
});

test('a picture opened at once does not cost Figure 1 its result', async ({ page }) => {
  await page.goto('./');
  await open(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.cmp.ready')).toBeVisible();
});

test('zooming out stops at the whole picture, in its place', async ({ page }) => {
  await page.goto('./');
  await open(page);
  await page.locator('.chip[data-k="loupe"]').click();
  const stage = { x: 0, y: 60, width: page.viewportSize()?.width ?? 0, height: 550 };
  const home = (await look(page, stage)).box;
  const shown = await page.locator('.info .size').innerText();
  const turn = async (x: number, y: number, deltaY: number, n: number) => {
    await page.mouse.move(x, y);
    for (let i = 0; i < n; i++) await page.mouse.wheel(0, deltaY);
  };
  await turn(300, 150, -600, 3);
  await expect(page.locator('.info .size')).not.toHaveText(shown);
  await turn(1000, 500, 600, 6);
  await expect(page.locator('.info .size')).toHaveText(shown);
  await page.waitForTimeout(400);
  const back = (await look(page, stage)).box;
  for (const [i, v] of back.entries()) expect(Math.abs(v - home[i])).toBeLessThanOrEqual(1);

  // Or by the button, which is there only while there is something to go back to.
  const fit = page.getByRole('button', { name: '适应窗口' });
  await expect(fit).toBeHidden();
  await turn(300, 150, -600, 3);
  await fit.click();
  await expect(fit).toBeHidden();
  await expect(page.locator('.info .size')).toHaveText(shown);
});

test('a problem goes away by itself', async ({ page }) => {
  await page.goto('./');
  await open(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'notes.png',
    mimeType: 'image/png',
    buffer: Buffer.from('just some text, not a picture at all'),
  });
  const message = page.locator('.viewer-msg');
  await expect(message).toHaveText('这不是图片。');
  await expect(message).toBeHidden({ timeout: 9000 });
});

test('the loupe looks at the picture, whatever its shape', async ({ page }) => {
  await page.goto('./');
  for (const [w, h] of [
    [3000, 40],
    [24, 2400],
  ]) {
    await open(page, `strip-${w}.png`, await ramp(page, w, h));
    const spot = await page.locator('.spot').boundingBox();
    const lens = await page.locator('.lens').boundingBox();
    if (!spot || !lens) throw new Error('no loupe');
    const at = { x: lens.x + lens.width / 2 - 10, y: lens.y + lens.height / 2 - 10 };
    expect((await look(page, { ...at, width: 20, height: 20 })).lit).toBeGreaterThan(0.5);
    // And it leaves the picture to be seen.
    const x = spot.x + spot.width / 2;
    const y = spot.y + spot.height / 2;
    const inside =
      Math.hypot(x - lens.x - lens.width / 2, y - lens.y - lens.height / 2) < lens.width / 2;
    expect(inside).toBe(false);
  }
});

test('another picture opened before the encoder is there does not end up in the file', async ({
  page,
}) => {
  // The encoder is slow to come, as over a slow connection.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage as (this: Worker, ...a: unknown[]) => void;
    const go = new Promise<void>((resolve) => Object.assign(window, { letItCome: resolve }));
    Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) {
      if ((a[0] as { do?: string }).do === 'start') void go.then(() => post.apply(this, a));
      else post.apply(this, a);
    };
  });
  const files: string[] = [];
  page.on('download', (d) => files.push(d.suggestedFilename()));
  await page.goto('./');
  await open(page);
  await page.locator('.chip[data-k="save"]').click();
  await expect(page.locator('.chip[data-k="save"]')).toContainText('0%');
  await open(page, 'other.png', await ramp(page, 200, 60));
  await page.evaluate(() => (window as unknown as { letItCome: () => void }).letItCome());
  await expect(page.locator('.viewer-msg')).toHaveText('中途换了图，上一张没有保存。');
  await expect(page.locator('.chip[data-k="save"]')).toHaveText('下载 PNG');
  expect(files).toEqual([]);
});

test('saving moves nothing', async ({ page }) => {
  await page.goto('./');
  await open(page);
  const lefts = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.chip')].map((c) => c.getBoundingClientRect().x),
    );
  const before = await lefts();
  const seen: number[][] = [];
  const coming = page.waitForEvent('download');
  await page.locator('.chip[data-k="save"]').click();
  await expect(page.locator('.chip[data-k="save"]')).toContainText('%');
  seen.push(await lefts());
  await coming;
  expect(seen[0]).toEqual(before);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the loupe leaves most of the picture to be seen', async ({ page }) => {
    await page.goto('./');
    await open(page);
    const lens = await page.locator('.lens').boundingBox();
    if (!lens) throw new Error('no loupe');
    // The picture is 366 x 242 here.
    expect((Math.PI * (lens.width / 2) ** 2) / (366 * 242)).toBeLessThan(0.15);
  });
});
