// The pictures on the page and where they come from. scripts/figures.ts makes the files from this
// (`node scripts/figures.ts`) and the page lays them out from it, so every crop and box is written
// here and nowhere else.

/** A picture on Wikimedia Commons, and how the page's low-resolution input is made from it. */
export interface Source {
  /** Its title on Commons, without "File:". */
  file: string;
  author: string;
  license: 'CC0';
  /** Part of the picture used, as fractions of its width and height: x, y, w, h. */
  part?: readonly [number, number, number, number];
  /** Size of the input made from that part. */
  size: readonly [number, number];
  /** Laid on this colour first, for a picture with transparent parts. */
  ground?: string;
  /** Pixelated afterwards: a box of the input [x, y, w, h], in squares `block` pixels wide. */
  mosaic?: { box: readonly [number, number, number, number]; block: number };
}

/** Results are shown at this scale. */
export const SCALE = 4;

/** Figure 1: upscaled in the browser when the page opens, with three parts of it shown below. */
export const TEASER = {
  url: 'figures/street.webp',
  source: {
    file: 'Red taxi hong kong street (Unsplash).jpg',
    author: 'Redd Angelo',
    license: 'CC0',
    size: [384, 216],
  } satisfies Source,
  /** The parts shown below it, boxed on it, in pixels of the result [x, y, w, h]. */
  insets: [
    [240, 420, 240, 180],
    [440, 120, 240, 180],
    [1000, 120, 240, 180],
  ],
} as const;

/**
 * The method figure: one part of Figure 1's result [x, y, w, h], and its panels from left to right:
 * the input's own pixels (-1), then views of the upscaler (its `debug` option; 0 is the result).
 */
export const METHOD = {
  crop: [560, 0, 480, 360],
  steps: [
    ['input', -1],
    ['regions', 1],
    ['detail', 2],
    ['output', 0],
  ],
} as const;

/** A comparison: the input, and one crop of its bicubic and AdLibSR enlargements. */
export interface Comparison {
  /** Its files: public/figures/<name>-bicubic.webp, -ours.webp and -input.webp. */
  name: string;
  label: { zh: string; en: string };
  source: Source;
  /** The crop, in pixels of the enlargements [x, y, w, h]. */
  crop: readonly [number, number, number, number];
}

export const COMPARISONS: readonly Comparison[] = [
  {
    name: 'signs',
    label: { zh: '街景招牌', en: 'Shop signs' },
    source: {
      file: 'HK SW 上環 Sheung Wan 急庇利街 Cleverly Street shop signs January 2024 R12S 01.jpg',
      author: 'SWsky6C15DZTLia',
      license: 'CC0',
      part: [0, 0.425, 1, 0.45],
      size: [320, 192],
    },
    crop: [280, 100, 360, 270],
  },
  {
    name: 'listings',
    label: { zh: '文字', en: 'Text' },
    source: {
      file: 'HK WC Wan Chai Johnston Road shop real estate agent window display signs June 2024 R12S.jpg',
      author: 'PASMN Taofuyueem',
      license: 'CC0',
      part: [0.0625, 0.132, 0.6667, 0.6667],
      size: [320, 240],
    },
    crop: [560, 200, 360, 270],
  },
  {
    name: 'mosaic',
    label: { zh: '打了码的招牌', en: 'Pixelated sign' },
    source: {
      file: 'HK SW 上環 Sheung Wan 急庇利街 Cleverly Street shop signs January 2024 R12S 01.jpg',
      author: 'SWsky6C15DZTLia',
      license: 'CC0',
      part: [0.04, 0.1, 0.72, 0.405],
      size: [320, 240],
      mosaic: { box: [124, 62, 54, 48], block: 6 },
    },
    crop: [420, 213, 360, 270],
  },
  {
    name: 'cat',
    label: { zh: '动物毛发', en: 'Fur' },
    source: {
      file: 'Tabby cat-3337027.jpg',
      author: 'pasja1000',
      license: 'CC0',
      size: [360, 240],
    },
    crop: [620, 580, 480, 360],
  },
  {
    name: 'meadow',
    label: { zh: '自然风景', en: 'Landscape' },
    source: {
      file: 'Golden meadow in the mountains (Unsplash).jpg',
      author: 'Keghan Crossland',
      license: 'CC0',
      size: [360, 240],
    },
    crop: [900, 220, 480, 360],
  },
  {
    name: 'anime',
    label: { zh: '动漫平涂', en: 'Anime' },
    source: {
      file: 'Anime girl publicdomainq.png',
      author: 'oksmith',
      license: 'CC0',
      part: [0.013, 0.083, 0.955, 0.625],
      size: [256, 256],
      ground: '#c4e2f4',
    },
    crop: [200, 300, 360, 270],
  },
];

/** The examples of the demo, made small for their buttons as public/figures/<name>.webp. */
export const EXAMPLES = [
  { key: 'sampleStreet', url: 'samples/akihabara.png', name: 'akihabara.png', spot: [0.875, 0.71] },
  {
    key: 'sampleMosaic',
    url: 'samples/akihabara-mosaic.png',
    name: 'akihabara-mosaic.png',
    spot: [0.72, 0.24],
  },
] as const;

/** Where the examples come from (they were made before this list). */
export const EXAMPLES_SOURCE = {
  file: 'Shop signs flood in Akihabara (2016-05-21 05.19 by guillermo gavilla @Pixabay 1424672).jpg',
  author: 'guillermo gavilla',
  license: 'CC0',
} as const;

/** Everyone whose picture is on the page, once each, in the order they appear. */
export function credits(): { author: string; license: string }[] {
  const all = [TEASER.source, ...COMPARISONS.map((c) => c.source), EXAMPLES_SOURCE];
  const seen = new Map<string, string>();
  for (const s of all) if (!seen.has(s.author)) seen.set(s.author, s.license);
  return [...seen].map(([author, license]) => ({ author, license }));
}
