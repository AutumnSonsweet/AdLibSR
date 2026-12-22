import type { DeepTemplate } from '../../template.ts';

// Shelves of books: spines of every width and height, with bands and titles on them.
export default {
  name: 'books',
  unit: [15, 15],
  glsl: /* glsl */ `
float spineAt(float i, float row) { return i + 0.62 * (h21(vec2(i, row)) - 0.5); }
float T_books(Ctx c) {
  const float H = 2.0;
  float row = floor(c.a.y / H), y = c.a.y - row * H;      // y from the top of the shelf
  float x = c.a.x * 2.1, i = floor(x), seed = row * 13.7 + c.salt.x;
  if (x < spineAt(i, seed)) i -= 1.0; else if (x >= spineAt(i + 1.0, seed)) i += 1.0;
  float a = spineAt(i, seed), b = spineAt(i + 1.0, seed), t = (x - a) / (b - a);
  vec2 k = vec2(i, seed + 3.0);
  float top = 0.22 + 0.5 * h21(k), foot = H - 0.2;
  if (y > foot) { hue = 0.3; return y < foot + 0.035 ? 0.9 : 0.25; }            // the board
  if (y < top || h21(k + 8.0) < 0.05) return -0.95;                             // the dark behind
  float edge = min(t, 1.0 - t) * (b - a) / 2.1;
  float v = (h21(k + 1.0) - 0.5) * 1.1 + 0.15 + 0.45 * (sin(t * 3.14159) - 0.6);
  float u = (y - top) / (foot - top), band = 0.12 + 0.08 * h21(k + 2.0);
  float lift = v > 0.1 ? -0.7 : 0.8;                                            // the ink on this cover
  if (h21(k + 4.0) < 0.6) v += lift * stroke(min(abs(u - band), abs(u - 1.0 + band)), 0.012, c.px);
  // The title runs along the spine.
  float letter = step(0.3, h21(vec2(floor(y * 13.0), i + seed))) * step(abs(u - 0.5), 0.5 - band - 0.08);
  v += lift * letter * stroke(abs(t - 0.5) * (b - a), 0.17, c.px * 2.0) * step(0.16, fract(y * 13.0));
  hue = h21(k + 6.0) * 2.0 - 1.0;
  return mix(-0.95, v, smoothstep(0.0, 0.03, edge));
}`,
} satisfies DeepTemplate;
