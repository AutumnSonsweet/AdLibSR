// Every word on the page, in Chinese and English. Problems and notes from reading a file are
// worded here too, one line each.

import type { Format, Note, Problem } from '../input/intake.ts';

export type Lang = 'zh' | 'en';

const zh = {
  pageTitle: '即兴超分',
  title: '即兴超分 AdLibSR',
  subtitle: 'Training-Free Real-Time Generative Super-Resolution',
  otherLang: 'English',
  navDemo: '在线演示',
  navCode: '代码',
  inputSize: '输入 {w}×{h}',
  bicubic: '双三次插值',
  ours: '即兴超分',
  oursScale: '即兴超分 {s}×',
  dragLine: '拖动竖线对比',
  name: '即兴超分',
  lead: '在浏览器里把低清照片实时放大成高清照片。',
  abstract: '摘要',
  abstractText:
    '尽管生成式超分辨率已经能为低分辨率图像补出逼真的纹理，这些方法依赖大型神经网络，离在普通设备上实时运行还很远。本文提出即兴超分（AdLibSR），一种无需训练的实时生成式超分方法。具体来说，我们按颜色和明暗把图像划分成区域。看得出人造结构的区域从以着色器代码编写的模板库中随机抽取纹理，合成裂纹、砖缝和类似文字的笔画，其余区域只合成颗粒和顺着纹理方向的细丝。我们还考虑了打了马赛克的区域，用同一张图未打码部分的相似小块重建。此外，我们用回投影约束输出，使结果缩回原尺寸后与输入一致（马赛克除外）。同一张输入再放大一次，会得到另一种同样与输入一致的结果。',
  method: '方法',
  methodInput: '低清输入',
  methodRegions: '区域，颜色表示抽到的模板',
  methodDetail: '合成的细节',
  methodOutput: '输出',
  methodText:
    '即兴超分的流程。看得出人造结构的区域从模板库中随机抽取一种纹理，其余区域只加颗粒和细丝；合成的细节叠加在沿边缘方向插值得到的底图上，再经回投影得到输出。',
  compare: '定性对比',
  compareText: '4 倍放大。左边是双三次插值，右边是即兴超分，拖动竖线比较。',
  demo: '在线演示',
  dropTitle: '将图像拖放到此处',
  dropOr: '- 或 -',
  dropClick: '点击上传',
  dropHint: '图片只在你的浏览器里处理。',
  dropActive: '松开就放大',
  outputSize: '输出尺寸',
  custom: '自定',
  upscale: '放大',
  again: '再来一次',
  samples: '示例',
  sampleStreet: '街景',
  sampleMosaic: '打了码的街景',
  layoutBefore: '页面版式参考 ',
  layoutAfter: '。',
  credits: '示例图：{names}，均为 {license}。',
  listSep: '、',
  // Viewer
  tagline: '实时生成式超分，支持去马赛克',
  openAnother: '换一张图',
  holdOriginal: '按住看原图',
  loupe: '放大镜',
  fit: '适应窗口',
  marquee: '框选马赛克',
  marqueeHint: '拖出一个框，圈住马赛克',
  blockSize: '方块 {n} px',
  blockLess: '方块小 1 像素',
  blockMore: '方块大 1 像素',
  undo: '撤销',
  download: '下载 PNG',
  saving: '保存中 {p}%',
  close: '关闭',
  sizeLine: '{w}×{h} → {W}×{H}，{state}',
  opening: '正在打开图片',
  working: '正在放大',
  marking: '正在去马赛克',
  zoomLabel: '画面 {z}',
  scaleField: '倍率',
  widthField: '宽',
  heightField: '高',
  maxScale: '这张图最大 {s}×',
  tooSmall: '比原图还小',
  invalidSize: '填一个数',
  loupeLess: '缩小放大镜',
  loupeMore: '加大放大镜',
  canvasLabel: '放大结果',
  // Problems
  pEmpty: '这个文件是空的。',
  pNotImage: '这不是图片。',
  pSvg: 'SVG 是矢量图，不用放大。',
  pPdf: 'PDF 不是图片，先导出成 PNG 或 JPEG。',
  pUnsupported: '打不开 {f} 格式。',
  pBadHeader: '{f} 文件头坏了，打不开。',
  pTruncated: '{f} 文件不完整，可能没下载完。',
  pNoPixels: '图片的宽或高是 0。',
  pTooLarge: '图片太大（{w}×{h}），打不开。最大 1 亿像素，边长不超过 32768。',
  pCannotDecode: '这个浏览器打不开 {f} 图片，先转成 JPEG 或 PNG。',
  pCmyk: '这是 CMYK 的 JPEG，浏览器打不开，先转成 RGB。',
  pDamaged: '{f} 图片损坏，打不开。',
  sampleFailed: '示例图下载失败，请检查网络后重试。',
  nExtension: '扩展名是 .{e}，内容是 {f}，按 {f} 打开。',
  nAnimated: '动图只取第一帧。',
  nTransparent: '透明的地方按白色处理。',
  nScaled: '原图 {w}×{h} 太大，先缩到 {W}×{H} 再放大。',
  noWebgl2: '这个浏览器用不了 WebGL2，放大不了。换新版的 Chrome、Edge、Firefox 或 Safari 试试。',
  noFloat: '这块显卡不支持浮点渲染，放大不了。',
  contextLost: '显卡重置了，正在恢复。',
  saveFailed: '保存失败，可能是内存不够。换小一点的尺寸试试。',
  saveDropped: '中途换了图，上一张没有保存。',
  renderFailed: '放大失败：{m}',
  marqueeNone: '框里没找到马赛克。',
  marqueeForce: '仍按马赛克处理',
};

export type Key = keyof typeof zh;

const en: Record<Key, string> = {
  pageTitle: 'AdLibSR',
  title: 'AdLibSR',
  subtitle: 'Training-Free Real-Time Generative Super-Resolution',
  otherLang: '中文',
  navDemo: 'Demo',
  navCode: 'Code',
  inputSize: 'Input {w}×{h}',
  bicubic: 'Bicubic',
  ours: 'AdLibSR',
  oursScale: 'AdLibSR {s}×',
  dragLine: 'Drag the line to compare',
  name: 'AdLibSR',
  lead: ' turns low-resolution photos into high-resolution ones in real time, in the browser.',
  abstract: 'Abstract',
  abstractText:
    'Though generative super-resolution can now add realistic textures to low-resolution images, it relies on large neural networks and is still far from running in real time on ordinary devices. In this work, we present AdLibSR, a training-free, real-time generative super-resolution method. Specifically, the image is divided into regions by colour and brightness. Regions that show built or printed structure draw textures at random from a library of templates written as shader code, synthesizing cracks, brick joints and letter-like strokes, while the rest receive only grain and fibres along the local orientation. We also consider pixelated regions, which are rebuilt from similar patches in the unpixelated parts of the same image. In addition, we employ back-projection so that the output, scaled back down, agrees with the input outside the mosaics. Upscaling the same input again gives another result that agrees with the input just as well.',
  method: 'Method',
  methodInput: 'Low-resolution input',
  methodRegions: 'Regions, coloured by template',
  methodDetail: 'Synthesized detail',
  methodOutput: 'Output',
  methodText:
    'Overview of AdLibSR. Regions with built or printed structure draw a texture at random from the template library, and the rest receive grain and fibres; the synthesized detail is added to a base image interpolated along the edges, and back-projection gives the output.',
  compare: 'Qualitative Comparisons',
  compareText: '4× upscaling. Bicubic on the left, AdLibSR on the right; drag the line to compare.',
  demo: 'Demo',
  dropTitle: 'Drop Image Here',
  dropOr: '- or -',
  dropClick: 'Click to Upload',
  dropHint: 'Your image stays in your browser.',
  dropActive: 'Release to upscale',
  outputSize: 'Output size',
  custom: 'Custom',
  upscale: 'Upscale',
  again: 'Again',
  samples: 'Examples',
  sampleStreet: 'street',
  sampleMosaic: 'mosaicked street',
  layoutBefore: 'Page layout after ',
  layoutAfter: '.',
  credits: 'Sample images: {names}; all {license}.',
  listSep: ', ',
  tagline: 'Real-time generative super-resolution that also removes mosaics',
  openAnother: 'Open',
  holdOriginal: 'Original (hold)',
  loupe: 'Loupe',
  fit: 'Fit to window',
  marquee: 'Select mosaic',
  marqueeHint: 'Drag a box around the mosaic',
  blockSize: 'Block {n} px',
  blockLess: 'Block 1 pixel smaller',
  blockMore: 'Block 1 pixel larger',
  undo: 'Undo',
  download: 'Save PNG',
  saving: 'Saving {p}%',
  close: 'Close',
  sizeLine: '{w}×{h} → {W}×{H}, {state}',
  opening: 'Opening the image',
  working: 'upscaling',
  marking: 'Removing the mosaic',
  zoomLabel: 'view {z}',
  scaleField: 'Scale',
  widthField: 'W',
  heightField: 'H',
  maxScale: 'This image goes up to {s}×',
  tooSmall: 'Smaller than the input',
  invalidSize: 'Enter a number',
  loupeLess: 'Loupe zoom out',
  loupeMore: 'Loupe zoom in',
  canvasLabel: 'Upscaled result',
  pEmpty: 'The file is empty.',
  pNotImage: 'This is not an image.',
  pSvg: 'SVG is a vector format; it needs no upscaling.',
  pPdf: 'A PDF is not an image. Export it as PNG or JPEG first.',
  pUnsupported: 'Cannot open {f} files.',
  pBadHeader: 'The {f} header is broken.',
  pTruncated: 'The {f} file is incomplete; it may not have finished downloading.',
  pNoPixels: 'The image is 0 pixels wide or high.',
  pTooLarge: 'The image is too large ({w}×{h}). The limit is 100 megapixels, 32768 on a side.',
  pCannotDecode: 'This browser cannot open {f} images. Convert to JPEG or PNG first.',
  pCmyk: 'This is a CMYK JPEG, which browsers cannot open. Convert it to RGB first.',
  pDamaged: 'The {f} image is damaged.',
  sampleFailed: 'The example could not be downloaded. Check the connection and try again.',
  nExtension: 'The extension is .{e} but the content is {f}; opened as {f}.',
  nAnimated: 'Animated image: only the first frame is used.',
  nTransparent: 'Transparent areas are treated as white.',
  nScaled: 'The original {w}×{h} is too large; reduced to {W}×{H} before upscaling.',
  noWebgl2:
    'This browser has no WebGL2, so it cannot upscale. Try a recent Chrome, Edge, Firefox or Safari.',
  noFloat: 'This graphics card cannot render floating-point images, so it cannot upscale.',
  contextLost: 'The graphics card was reset. Recovering.',
  saveFailed: 'Saving failed, probably for lack of memory. Try a smaller size.',
  saveDropped: 'Another image was opened, so the last one was not saved.',
  renderFailed: 'Upscaling failed: {m}',
  marqueeNone: 'No mosaic found in the box.',
  marqueeForce: 'Treat as mosaic',
};

const DICT: Record<Lang, Record<Key, string>> = { zh, en };

let current: Lang = 'zh';

export function setLang(lang: Lang): void {
  current = lang;
}

export function getLang(): Lang {
  return current;
}

/** The language asked for in the address, then the last one chosen, then the browser's. */
export function detectLang(
  search: string,
  stored: string | null,
  browser: readonly string[],
): Lang {
  const asked = new URLSearchParams(search).get('lang');
  if (asked === 'zh' || asked === 'en') return asked;
  if (stored === 'zh' || stored === 'en') return stored;
  return browser.some((l) => l.toLowerCase().startsWith('zh')) ? 'zh' : 'en';
}

export function t(key: Key, vars: Record<string, string | number> = {}): string {
  return DICT[current][key].replace(/\{(\w+)\}/g, (m, k: string) =>
    k in vars ? String(vars[k]) : m,
  );
}

const FORMAT_NAMES: Record<Format, string> = {
  png: 'PNG',
  jpeg: 'JPEG',
  gif: 'GIF',
  webp: 'WebP',
  bmp: 'BMP',
  tiff: 'TIFF',
  heic: 'HEIC',
  avif: 'AVIF',
  svg: 'SVG',
  pdf: 'PDF',
};

/** A magnification in percent, counted in 万 and 亿 (or K, M, B) once it runs long. */
export function formatPercent(x: number): string {
  const p = x * 100;
  if (p < 100_000) return `${Math.round(p)}%`;
  const short = new Intl.NumberFormat(current === 'zh' ? 'zh-CN' : 'en', {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  return `${short.format(p)}%`;
}

export function problemText(p: Problem): string {
  switch (p.code) {
    case 'empty':
      return t('pEmpty');
    case 'not-image':
      return t('pNotImage');
    case 'unsupported':
      if (p.format === 'svg') return t('pSvg');
      if (p.format === 'pdf') return t('pPdf');
      return t('pUnsupported', { f: FORMAT_NAMES[p.format] });
    case 'bad-header':
      return t('pBadHeader', { f: FORMAT_NAMES[p.format] });
    case 'truncated':
      return t('pTruncated', { f: FORMAT_NAMES[p.format] });
    case 'no-pixels':
      return t('pNoPixels');
    case 'too-large':
      return t('pTooLarge', { w: p.width, h: p.height });
    case 'cannot-decode':
      return t('pCannotDecode', { f: FORMAT_NAMES[p.format] });
    case 'cmyk':
      return t('pCmyk');
    case 'damaged':
      return t('pDamaged', { f: FORMAT_NAMES[p.format] });
  }
}

export function noteText(n: Note): string {
  switch (n.code) {
    case 'extension':
      return t('nExtension', { e: n.extension, f: FORMAT_NAMES[n.format] });
    case 'animated':
      return t('nAnimated');
    case 'transparent':
      return t('nTransparent');
    case 'scaled':
      return t('nScaled', { w: n.fromWidth, h: n.fromHeight, W: n.width, H: n.height });
  }
}
