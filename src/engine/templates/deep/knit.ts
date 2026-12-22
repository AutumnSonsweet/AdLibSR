import type { DeepTemplate } from '../../template.ts';

// Knitting: rows of stitches, with a pattern worked in a second colour.
export default {
  name: 'knit',
  unit: [9, 9],
  glsl: /* glsl */ `
float T_knit(Ctx c) {
  vec2 u = c.r * vec2(0.8, 1.15);
  float best = -1.0, stitch = 0.0;
  vec2 at = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    vec2 id = floor(u) + vec2(0.0, j), f = u - id - 0.5;
    float s = f.x < 0.0 ? -1.0 : 1.0;
    // Half a stitch: a fat leaf leaning outwards, its foot under the stitch below.
    vec2 q = rot(-0.5 * s) * vec2(f.x - 0.25 * s, f.y);
    float h = 1.0 - dot(q / vec2(0.24, 0.8), q / vec2(0.24, 0.8)) - 0.12 * float(j);
    if (h > best) { best = h; at = id; stitch = q.y * 9.0 + q.x * 14.0 * s; }
  }
  // Rows of zigzags and diamonds, as on a jumper.
  vec2 m = mod(at + floor(c.salt), vec2(8.0, 14.0));
  float w = abs(m.x - 4.0);
  bool on = m.y < 4.0 ? abs(m.y - 2.0) < 1.5 && mod(m.x + (m.y > 1.5 ? 2.0 : 0.0), 4.0) < 2.0
                      : abs(w + abs(m.y - 9.0) - 3.0) < 0.75 || w + abs(m.y - 9.0) < 0.75;
  hue = on ? 0.95 : -0.5;
  if (best < 0.0) return -0.85;
  return (on ? 0.55 : -0.25) + 0.55 * (sqrt(best) - 0.65) + 0.1 * sin(stitch * 2.0);
}`,
} satisfies DeepTemplate;
