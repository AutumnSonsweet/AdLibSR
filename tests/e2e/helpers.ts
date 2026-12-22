import { readFileSync } from 'node:fs';
import { test as base, expect, type Page } from '@playwright/test';

export const SAMPLE = readFileSync(new URL('../../public/samples/akihabara.png', import.meta.url));

/** A test that also fails on anything the page reports to the console as an error. */
export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    const errors: string[] = [];
    // In WebKit every screenshot adds a style sheet of Playwright's own, which the content policy
    // refuses. Only a test that takes one is let off that message.
    let shot = false;
    const screenshot = page.screenshot.bind(page);
    page.screenshot = (options) => {
      shot = browserName === 'webkit';
      return screenshot(options);
    };
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (shot && m.text().includes('apply a stylesheet')) return;
      if (m.type() === 'error') errors.push(m.text());
    });
    await use(page);
    expect(errors, 'errors on the console').toEqual([]);
  },
});

/** A part of the viewer as it is drawn, once there is nothing left to be made for it. */
export async function still(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
  await expect(page.locator('.viewer')).toHaveAttribute('data-settled', '');
  let shot = await page.screenshot({ clip });
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(300);
    const next = await page.screenshot({ clip });
    if (next.equals(shot)) return next;
    shot = next;
  }
  throw new Error('the picture keeps changing');
}

/** Drop a file onto `selector` the way a file manager does: dragenter, dragover, drop. */
export async function dropFile(
  page: Page,
  selector: string,
  bytes: Uint8Array,
  name: string,
  type: string,
): Promise<void> {
  const dt = await page.evaluateHandle(
    ({ data, name, type }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(data)], name, { type }));
      return dt;
    },
    { data: [...bytes], name, type },
  );
  for (const ev of ['dragenter', 'dragover', 'drop'])
    await page.dispatchEvent(selector, ev, { dataTransfer: dt });
}

/** Width and height from a PNG's header. */
export function pngSize(bytes: Uint8Array): [number, number] {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!sig.every((b, i) => bytes[i] === b)) throw new Error('not a PNG');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

/**
 * The sample with a mosaic in the middle, of so many squares by as many, 10 pixels wide: two by two
 * are too few to be found without being told. Made in the page, as a PNG.
 */
export async function censored(page: Page, squares = 3): Promise<Buffer> {
  const sample = { b64: SAMPLE.toString('base64'), squares };
  const url = await page.evaluate(async ({ b64, squares }) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bitmap.width;
    c.height = bitmap.height;
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.drawImage(bitmap, 0, 0);
    const block = 10;
    const [x0, y0] = [c.width, c.height].map((s) => Math.round((s - squares * block) / 2));
    for (let row = 0; row < squares; row++)
      for (let col = 0; col < squares; col++) {
        const [x, y] = [x0 + col * block, y0 + row * block];
        const { data } = ctx.getImageData(x, y, block, block);
        const mean = [0, 1, 2].map((k) => {
          let sum = 0;
          for (let i = k; i < data.length; i += 4) sum += data[i];
          return Math.round(sum / (block * block));
        });
        ctx.fillStyle = `rgb(${mean.join(' ')})`;
        ctx.fillRect(x, y, block, block);
      }
    return c.toDataURL('image/png');
  }, sample);
  return Buffer.from(url.split(',')[1], 'base64');
}
