import type { DeepTemplate } from '../../template.ts';

// A map of hills: a line for every step in height, every fifth one heavier.
export default {
  name: 'contour',
  unit: [13, 13],
  glsl: /* glsl */ `
float land(vec2 p) { return vnoise(p * 0.42) * 0.66 + vnoise(p * 1.1 + 17.0) * 0.28 + vnoise(p * 2.7 + 5.0) * 0.06; }
float T_contour(Ctx c) {
  vec2 p = c.r + c.salt;
  float h = land(p);
  vec2 g = vec2(land(p + vec2(0.03, 0.0)) - h, land(p + vec2(0.0, 0.03)) - h) / 0.03;
  float f = h * 22.0, near = floor(f + 0.5);
  float d = abs(f - near) / (length(g) * 22.0 + 0.4);
  float heavy = mod(near, 5.0) < 0.5 ? 0.05 : 0.018;
  hue = (h - 0.5) * 3.2;
  return 0.35 + (h - 0.5) * 0.9 - 1.15 * stroke(d, heavy, c.px);
}`,
} satisfies DeepTemplate;
