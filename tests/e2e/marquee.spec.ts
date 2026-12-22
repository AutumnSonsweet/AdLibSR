// The box drawn by hand around a mosaic: where there is none, nothing is redrawn.

import { expect, type Page } from '@playwright/test';
import { censored, SAMPLE, still, test } from './helpers.ts';

/** Open a picture in the viewer and wait for the result. */
async function open(page: Page, buffer: Buffer): Promise<void> {
  await page.goto('./');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'street.png', mimeType: 'image/png', buffer });
  await expect(page.getByRole('button', { name: '再来一次' })).toBeEnabled();
}

/** Drag a box on the stage, from and to offsets from the middle of the window. */
async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const { width, height } = page.viewportSize() as { width: number; height: number };
  await page.mouse.move(width / 2 + from[0], height / 2 + from[1]);
  await page.mouse.down();
  await page.mouse.move(width / 2 + to[0], height / 2 + to[1], { steps: 4 });
  await page.mouse.up();
}

/** The middle of the stage as it is drawn, once it has stopped changing. */
async function stage(page: Page): Promise<Buffer> {
  const { width, height } = page.viewportSize() as { width: number; height: number };
  // (The pointer is put where it lights nothing up.)
  await page.mouse.move(width / 2, height / 2);
  // (The button comes on before the last of the picture is on the screen.)
  return still(page, { x: width / 2 - 200, y: height / 2 - 150, width: 400, height: 300 });
}

test('a box on an ordinary part of the picture changes nothing', async ({ page }) => {
  await open(page, SAMPLE);
  const tool = page.getByRole('button', { name: '框选马赛克' });
  const message = page.locator('.viewer-msg');
  const before = await stage(page);

  await tool.click();
  for (const [from, to] of [
    [
      [-60, -60],
      [60, 60],
    ],
    [
      [-180, -120],
      [-40, 10],
    ],
    [
      [20, -130],
      [190, 140],
    ],
  ] as const) {
    await drag(page, [...from], [...to]);
    await expect(message).toHaveText('框里没找到马赛克。');
    await expect(page.locator('.block-panel .num')).toBeHidden();
    // The tool is still in hand.
    await expect(tool).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(tool).toHaveAttribute('aria-pressed', 'false');
  await expect(message).toBeHidden();
  expect((await stage(page)).equals(before)).toBe(true);
});

test('a box around a few squares redraws them', async ({ page }) => {
  await open(page, await censored(page, 2));
  const tool = page.getByRole('button', { name: '框选马赛克' });
  const before = await stage(page);
  await tool.click();
  // Wider than the squares: the picture around them is in the box too.
  await drag(page, [-80, -75], [80, 75]);
  await expect(page.locator('.block-panel .num')).toHaveText('方块 10 px');
  await expect(page.getByRole('button', { name: '再来一次' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(tool).toHaveAttribute('aria-pressed', 'false');
  const after = await stage(page);
  expect(after.equals(before)).toBe(false);
});

/** Where everything else on the screen is. */
const others = (page: Page): Promise<string> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.viewer *')]
      .filter((el) => el.offsetParent && !el.closest('.viewer-say, .block-panel, .marquee-layer'))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return `${el.className} ${r.x} ${r.y} ${r.width} ${r.height}`;
      })
      .join('\n'),
  );

test('a box can be redrawn all the same', async ({ page }) => {
  await open(page, SAMPLE);
  const tool = page.getByRole('button', { name: '框选马赛克' });
  const anyway = page.getByRole('button', { name: '仍按马赛克处理' });
  const size = page.locator('.block-panel .num');
  const message = page.locator('.viewer-msg');
  const before = await stage(page);
  await tool.click();
  await expect(anyway).toBeHidden();
  // (The loupe goes away on the next frame.)
  await expect(page.locator('.lens')).toBeHidden();
  const places = await others(page);

  await drag(page, [-60, -60], [60, 60]);
  await expect(message).toHaveText('框里没找到马赛克。');
  await expect(anyway).toBeVisible();
  expect(await others(page)).toBe(places);
  // Another box, and the button is about that one.
  await drag(page, [-150, -100], [-30, 20]);
  await expect(anyway).toBeVisible();
  // It is next in line on the keyboard.
  await page.keyboard.press('Tab');
  for (let i = 0; i < 30; i++) {
    if (await anyway.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await expect(size).toHaveText(/^方块 \d+ px$/);
  await expect(message).toBeHidden();
  await expect(anyway).toBeHidden();
  await expect(page.getByRole('button', { name: '再来一次' })).toBeEnabled();
  expect((await stage(page)).equals(before)).toBe(false);

  // A box elsewhere that is left alone does not take it back; undoing does.
  await drag(page, [60, 20], [180, 130]);
  await expect(anyway).toBeVisible();
  await expect(size).toBeVisible();
  await page.getByRole('button', { name: '撤销' }).click();
  await expect(anyway).toBeHidden();
  await expect(size).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(tool).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: '再来一次' })).toBeEnabled();
  expect((await stage(page)).equals(before)).toBe(true);

  // Another picture: nothing is asked about it.
  await tool.click();
  await drag(page, [-60, -60], [60, 60]);
  await expect(anyway).toBeVisible();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'again.png', mimeType: 'image/png', buffer: SAMPLE });
  await expect(anyway).toBeHidden();
});
