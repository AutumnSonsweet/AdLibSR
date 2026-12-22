// Fingers on the viewer: dragging, pinching, the loupe. Real touches need Chromium's debugging
// protocol, so this runs there only.

import { type CDPSession, expect, type Page } from '@playwright/test';
import { test } from './helpers.ts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2 });
test.skip(({ browserName }) => browserName !== 'chromium', 'needs the debugging protocol');

type Point = [x: number, y: number];

/** Move fingers along straight lines, a few events a finger, the way a hand does. */
async function swipe(cdp: CDPSession, from: Point[], to: Point[], steps = 12): Promise<void> {
  const at = (t: number) =>
    from.map(([x, y], id) => ({
      x: x + (to[id][0] - x) * t,
      y: y + (to[id][1] - y) * t,
      id,
    }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / steps) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const zoomShown = async (page: Page): Promise<number> =>
  Number(/(\d+)%/.exec(await page.locator('.info .size').innerText())?.[1]);

test('drag, pinch and the loupe under fingers', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.cmp.ready')).toBeVisible();
  await page.locator('.samples button').first().tap();
  await expect(page.locator('.viewer')).toHaveAttribute('data-diff', /\d/);
  const cdp = await page.context().newCDPSession(page);
  const loupe = page.locator('.chip[data-k="loupe"]');

  // The loupe's spot follows a finger, and the loupe with it; the view stays.
  const spot = page.locator('.spot');
  const before = await spot.boundingBox();
  if (!before) throw new Error('no loupe');
  const mid: Point = [before.x + before.width / 2, before.y + before.height / 2];
  await swipe(cdp, [mid], [[mid[0] - 60, mid[1] - 40]]);
  const after = await spot.boundingBox();
  expect((after?.x ?? 0) - before.x).toBeCloseTo(-60, 0);
  expect((after?.y ?? 0) - before.y).toBeCloseTo(-40, 0);
  const fitted = await zoomShown(page);
  await loupe.tap();

  // Two fingers spreading to three times their distance: three times the zoom.
  await swipe(
    cdp,
    [
      [170, 360],
      [220, 360],
    ],
    [
      [120, 360],
      [270, 360],
    ],
  );
  expect((await zoomShown(page)) / fitted).toBeCloseTo(3, 0);
  const zoomed = await zoomShown(page);

  // One finger drags the picture along: the same pixels, moved.
  await page.waitForTimeout(400);
  const stage = { x: 60, y: 260, width: 200, height: 120 };
  const was = await page.screenshot({ clip: stage });
  await swipe(cdp, [[200, 330]], [[240, 390]]);
  await page.waitForTimeout(400);
  expect((await page.screenshot({ clip: stage })).equals(was)).toBe(false);
  await swipe(cdp, [[240, 390]], [[200, 330]]);
  await page.waitForTimeout(400);
  expect((await page.screenshot({ clip: stage })).equals(was)).toBe(true);
  expect(await zoomShown(page)).toBe(zoomed);

  // And back down; the page behind has neither zoomed nor scrolled.
  await swipe(
    cdp,
    [
      [60, 360],
      [330, 360],
    ],
    [
      [180, 360],
      [210, 360],
    ],
  );
  expect(await zoomShown(page)).toBeLessThan(fitted * 1.5);
  expect(await page.evaluate(() => [visualViewport?.scale, scrollX])).toEqual([1, 0]);
});

test('a comparison lets a finger scroll past it, and moves its line sideways', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.cmp.ready')).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const cmp = page.locator('.results .cmp').first();
  await cmp.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy({ top: 100, behavior: 'instant' }));
  const box = await cmp.boundingBox();
  if (!box) throw new Error('no comparison');
  const line = () => cmp.evaluate((el) => getComputedStyle(el).getPropertyValue('--pos').trim());
  const mid: Point = [box.x + box.width * 0.7, box.y + box.height / 2];

  // Up the screen: the page scrolls and the line stays.
  const y0 = await page.evaluate(() => scrollY);
  await swipe(cdp, [mid], [[mid[0], mid[1] - 150]]);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y0 + 100);
  expect(await line()).toBe('50%');

  // Across it: the line follows and the page stays (once it has come to rest).
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const [was, now] = [last, await page.evaluate(() => scrollY)];
      last = now;
      return now === was;
    })
    .toBe(true);
  const after = await cmp.boundingBox();
  if (!after) throw new Error('no comparison');
  const y1 = await page.evaluate(() => scrollY);
  const from: Point = [after.x + after.width * 0.5, after.y + after.height / 2];
  await swipe(cdp, [from], [[after.x + after.width * 0.2, from[1]]]);
  expect(Number.parseFloat(await line())).toBeCloseTo(20, 0);
  expect(await page.evaluate(() => scrollY)).toBe(y1);
});
