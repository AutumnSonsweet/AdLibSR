import type { DeepTemplate } from '../../template.ts';

// Toy bricks from above: plates of two by four, with their studs.
export default {
  name: 'blocks',
  unit: [13, 13],
  glsl: /* glsl */ `
float T_blocks(Ctx c) {
  // Bricks of 4 by 2 studs in a running bond; some are two of 2 by 2.
  vec2 u = c.r * 1.5;
  float row = floor(u.y / 2.0), x = u.x + 2.0 * mod(row, 2.0) + floor(h11(row + c.salt.y) * 2.0), n = 4.0;
  float i = floor(x / 4.0);
  vec2 k = vec2(i, row) + c.salt;
  if (h21(k + 4.0) < 0.3) { n = 2.0; i = floor(x / 2.0); k = vec2(i, row + 0.5) + c.salt; }
  vec2 p = vec2(x - i * n, u.y - row * 2.0), e = min(p, vec2(n, 2.0) - p);
  hue = h21(k + 1.0) * 2.0 - 1.0;
  float v = (h21(k + 2.0) - 0.5) * 0.9;
  vec2 q = fract(p) - 0.5;
  float r = length(q);
  v += 0.4 * stroke(abs(r - 0.29), 0.035, c.px * 1.5) * (dot(q, vec2(-0.7, -0.7)) / max(r, 0.01)) * 2.0;   // the light on the rim of a stud
  v += r < 0.29 ? 0.16 : -0.28 * smoothstep(0.5, 0.29, length(q - 0.09));                        // its top, and its shadow
  return mix(v, -0.95, stroke(min(e.x, e.y), 0.04, c.px * 1.5));
}`,
} satisfies DeepTemplate;
