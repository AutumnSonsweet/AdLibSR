// The project page itself: who wrote it, what is (and is no longer) on it, the comparisons to drag,
// the demo box, and both languages.

import { expect, type Page } from '@playwright/test';
import { dropFile, SAMPLE, test } from './helpers.ts';

/** Where the line of a comparison is, as a fraction of its width. */
const split = (page: Page, figure: number) =>
  page.evaluate((i) => {
    const cmp = document.querySelectorAll('.cmp')[i];
    const line = cmp.querySelector('.line')?.getBoundingClientRect() as DOMRect;
    const box = cmp.getBoundingClientRect();
    return (line.x + line.width / 2 - box.x) / box.width;
  }, figure);

test('the author by name, two buttons, and none of the sections that were taken out', async ({
  page,
}) => {
  await page.goto('./');
  const author = page.locator('.authors a');
  await expect(author).toHaveText('Zidian Qiu');
  await expect(author).toHaveAttribute('href', 'https://qiuzidian.github.io/zh/');
  await expect(page.locator('.links a')).toHaveText(['在线演示', '代码']);
  for (const gone of ['论文', '纹理模板库', '定量对比', '局限性', '人类文明的下一步'])
    await expect(page.getByText(gone, { exact: true })).toHaveCount(0);
  await expect(page.getByText('AutumnSonsweet')).toHaveCount(0);
  await expect(page.locator('#templates, #compare, #limits, table')).toHaveCount(0);
  await expect(page.locator('h2')).toHaveText([
    /即兴超分/,
    '摘要',
    '方法',
    '定性对比',
    '在线演示',
    'BibTeX',
  ]);
  await expect(page.locator('pre')).toContainText('author = {Qiu, Zidian}');
});

test('six comparisons, each moved by the mouse and the keyboard', async ({ page }) => {
  await page.goto('./');
  const figures = page.locator('.results figure');
  await expect(figures).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    const figure = figures.nth(i);
    await figure.scrollIntoViewIfNeeded();
    // Every picture of it there, and the same size side by side.
    await expect
      .poll(() =>
        figure.evaluate((f) =>
          [...f.querySelectorAll('img')].every((img) => img.complete && img.naturalWidth > 0),
        ),
      )
      .toBe(true);
    const cmp = figure.locator('.cmp');
    const box = await cmp.boundingBox();
    if (!box) throw new Error('no comparison');
    const at = i + 1; // (the first .cmp on the page is Figure 1's)
    expect(await split(page, at)).toBeCloseTo(0.5, 2);
    // Pressed at a quarter, dragged to three quarters: the line is under the pointer.
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
    await page.mouse.down();
    expect(await split(page, at)).toBeCloseTo(0.25, 2);
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await split(page, at)).toBeCloseTo(0.75, 2);
    // The keyboard takes it from there, 5% a press.
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    expect(await split(page, at)).toBeCloseTo(0.65, 2);
    await page.keyboard.press('End');
    expect(await split(page, at)).toBeCloseTo(1, 2);
    await page.keyboard.press('Home');
    expect(await split(page, at)).toBeCloseTo(0, 2);
    await page.keyboard.press('ArrowRight');
    expect(await split(page, at)).toBeCloseTo(0.05, 2);
    // Nothing else moved meanwhile.
    expect(await cmp.boundingBox()).toEqual(box);
  }
});

test('the demo opens a dropped file and an example in the viewer', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.cmp.ready')).toBeVisible();
  await page.locator('#demo').scrollIntoViewIfNeeded();
  await dropFile(page, '.drop', SAMPLE, 'street.png', 'image/png');
  const viewer = page.locator('.viewer');
  await expect(viewer).toBeVisible();
  await expect(page.locator('.info .size')).toContainText('320×212 → 1280×848');
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();

  await page.locator('.samples button').nth(1).click();
  await expect(viewer).toBeVisible();
  await expect(viewer).toHaveAttribute('data-guess', '1');
  await expect(viewer).toHaveAttribute('data-mosaic', 'found');
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  // "Upscale" with a picture in the viewer goes back to it.
  await page.locator('.demo .go').click();
  await expect(viewer).toBeVisible();
});

test('every word changes with the language, and back', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.cmp.ready')).toBeVisible();
  /** Text, labels and alternative text of the page, element by element. */
  const words = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.page *')]
        .filter((el) => el.offsetParent !== null || el.tagName === 'INPUT')
        .map((el) =>
          [
            [...el.childNodes]
              .filter((n) => n.nodeType === Node.TEXT_NODE)
              .map((n) => n.textContent)
              .join('')
              .trim(),
            el.getAttribute('aria-label') ?? '',
            el.getAttribute('alt') ?? '',
          ].join('|'),
        ),
    );
  const zh = await words();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('h1')).toHaveText('AdLibSR');
  const en = await words();
  expect(en).toHaveLength(zh.length);
  // No Chinese is left but the way back.
  const chinese = en.filter((w) => /[\u4e00-\u9fff]/.test(w));
  expect(chinese).toEqual(['中文||']);
  await expect(page.locator('.authors a')).toHaveAttribute('href', 'https://qiuzidian.github.io/');
  await expect(page).toHaveTitle('AdLibSR');
  await page.getByRole('button', { name: '中文' }).click();
  await expect(page.locator('h1')).toHaveText('即兴超分 AdLibSR');
  expect(await words()).toEqual(zh);
});
